import type { AppConfig, Condition, FigureSpec, GateResult, OCRResult, ParsedScript, Problem, ProviderDef, RetakeCode, Subject, SystemKind } from '../contracts';
import { SUBJECT_LABEL } from '../contracts';
import rules from '../data/gate-rules.json';
import { chat, preloadModel, type AiError, type ContentPart } from './client';
import { P1_OCR_PROMPT, REFEREE_PROMPT, SYSTEM_PROMPT, knowledgeBlock, repairPrompt, solvePrompt } from './prompts';
import { allowedKnowledge } from '../time';
import { KB } from '../data/kb';
import { parseScript } from '../script/md';
import { verifyScript, type VerifyResult } from '../script/verify';
import { detectDefinition } from '../definition';
import { sceneIdsFor } from '../render/scene';
import { enrichFigureLayout, figureLayoutNotes, relayoutFigureSpec } from '../render/layout';

export interface ProviderRuntime {
  provider: ProviderDef;
  apiKey: string;
  baseUrl: string;
  visionModel: string;
  reasoningModel: string;
}

export function runtimeFor(cfg: AppConfig, providers: ProviderDef[], providerId?: string): ProviderRuntime | null {
  const id = providerId ?? cfg.providerId;
  const provider = providers.find(p => p.id === id);
  if (!provider) return null;
  const apiKey = cfg.mode === 'byok' && id === cfg.providerId ? cfg.apiKey : (cfg.keys?.[id] ?? '');
  const baseUrl = (cfg.mode === 'byok' && id === cfg.providerId ? cfg.baseUrl : cfg.baseUrls?.[id]) || provider.baseUrl;
  const vm = (id === cfg.providerId ? cfg.visionModel : cfg.models?.[id]?.vision) || provider.models?.vision?.[0] || '';
  const rm = (id === cfg.providerId ? cfg.reasoningModel : cfg.models?.[id]?.reasoning) || provider.models?.reasoning?.[0] || '';
  return { provider, apiKey, baseUrl, visionModel: vm, reasoningModel: rm };
}

export function extractJson<T = unknown>(text: string): T | null {
  if (!text) return null;
  let t = text.trim();
  const fence = /```(?:json)?\s*([\s\S]*?)```/.exec(t);
  if (fence) t = fence[1].trim();
  try { return JSON.parse(t) as T; } catch { /* continue */ }
  const a = t.indexOf('{'); const b = t.lastIndexOf('}');
  if (a >= 0 && b > a) {
    try { return JSON.parse(t.slice(a, b + 1)) as T; } catch { /* ignore */ }
  }
  return null;
}

// ---------- 本地规则（L2） ----------
export interface LocalSignals {
  mathKinds: string[]; mathScore: number;
  nonMath: Record<string, { hits: string[]; score: number }>;
  nonMathScore: number; topNonMath?: string;
}
export function analyzeText(text: string): LocalSignals {
  const t = text ?? '';
  const mathKinds: string[] = []; let mathScore = 0;
  for (const s of rules.mathSignals) {
    if (new RegExp(s.pattern, 'i').test(t)) { mathKinds.push(s.id); mathScore += s.weight; }
  }
  const nonMath: Record<string, { hits: string[]; score: number }> = {};
  let nonMathScore = 0; let top: string | undefined;
  for (const [subject, pats] of Object.entries(rules.subjectSignals)) {
    const hits: string[] = [];
    for (const p of pats) {
      const m = new RegExp(p, 'i').exec(t);
      if (m) hits.push(m[0].slice(0, 12));
    }
    if (hits.length) {
      const score = hits.length * 2;
      nonMath[subject] = { hits, score };
      if (score > nonMathScore) { nonMathScore = score; top = subject; }
    }
  }
  return { mathKinds, mathScore, nonMath, nonMathScore, topNonMath: top };
}

const RETAKE_TIPS_BASE = ['拿稳手机，别抖', '拍之前点一下屏幕，让题目对焦', '让光均匀，不要有影子', '正对题目，别斜着拍'];
const RETAKE_REASON: Record<RetakeCode, string> = {
  blurry: '照片有点糊，有几个字或条件认不出来。',
  dark: '照片太暗，看不清题目。',
  tooSmall: '题目拍得太小、字太糊了。',
  glare: '有反光挡住了题目的一部分。',
  tilted: '拍得太斜，文字和图形变形了。',
  incomplete: '没有拍全：缺少题目或小问的一部分。',
  figureDirty: '图被涂得比较满，印刷线条看不清。',
  figureBlurry: '题干还行，但图有点糊，看不清图上的点和线。',
  mixed: '这一页既有数学又有其他内容，看不清该讲哪一道。',
  unclear: '看不清楚，没法确定条件和问题。',
};

export function makeRetake(code: RetakeCode, count: number, reason?: string): GateResult['retake'] {
  const tips = [...RETAKE_TIPS_BASE];
  if (code === 'figureDirty' || code === 'figureBlurry' || code === 'blurry') tips.push('图形看不清时，可以只对图形单独再拍一张');
  if (code === 'incomplete') tips.push('把整道题（题干 + 小问 + 图）都拍进去');
  if (code === 'dark') tips.push('换个亮一点的地方，避开阴影');
  if (code === 'glare') tips.push('稍微换个角度，避开反光');
  return { code, reason: reason || RETAKE_REASON[code], tips, count };
}

const STRONG_NON_MATH = new Set(['阅读理解', '阅读下文', '阅读短文', '古诗', '文言文', '作文', '完形填空', '单词', '化学方程式', '电路', '朝代', '条约', '宪法']);

export interface LocalQuality { hintLevel: 'none' | 'soft'; reasons: string[]; blurScore: number; brightness: number; longEdge: number; }

export function gate(ocr: OCRResult, local: LocalQuality, retakeCount: number, rawText: string): GateResult {
  const text = [ocr.stem, ...(ocr.subQuestions ?? []).map(q => q.text)].filter(Boolean).join('\n') || rawText || '';
  const sig = analyzeText(text);
  const modelSubject: Subject = (ocr.subject ?? (ocr.isMathProblem ? 'math' : 'not_a_question')) as Subject;

  // L1：模型明确非数学 → 拒绝（但"能看出是数学题但看不清"由模型给 subject=math + unreadable）
  if (modelSubject !== 'math' || ocr.isMathProblem === false) {
    const subject: Subject = modelSubject === 'math' ? 'not_a_question' : modelSubject;
    return {
      verdict: 'reject', subject, confidence: ocr.subjectConfidence ?? 0.8, layer: 'L1',
      reason: ocr.subjectReason || `检测到这是${SUBJECT_LABEL[subject] ?? '非数学'}内容，不是数学题。本工具只讲解数学题。`,
      evidence: (ocr.subjectEvidence ?? []).slice(0, 4),
    };
  }
  // 不是题：空文本且模型说 not_a_question
  if (!text.trim()) {
    return { verdict: 'reject', subject: 'not_a_question', confidence: 0.9, layer: 'L2', reason: '没有识别到完整的题目内容。请把题目拍清楚再试。', evidence: [] };
  }
  // L2：本地强他科信号冲突 → 保守拒绝（宁可不放行）
  if (sig.topNonMath && sig.nonMathScore >= 4) {
    const strongHits = sig.nonMath[sig.topNonMath].hits.filter(h => [...STRONG_NON_MATH].some(s => h.includes(s) || s.includes(h)));
    if (strongHits.length >= 1 && sig.mathScore < 4) {
      const subject = sig.topNonMath as Subject;
      return {
        verdict: 'reject', subject, confidence: 0.75, layer: 'L2',
        reason: `检测到这是${SUBJECT_LABEL[subject] ?? '其他学科'}题，不是数学题。本工具只讲解数学题。`,
        evidence: sig.nonMath[sig.topNonMath].hits.slice(0, 4),
      };
    }
  }
  if (sig.topNonMath === 'mixed') { /* none */ }

  // 数学确认，接着看清晰度（先拒绝后重拍）
  const iq = ocr.imageQuality ?? {};
  const missing = iq.missingParts ?? [];
  const figLeg = ocr.figureLegibility ?? ocr.figureSpec?.figureLegibility ?? 'readable';
  const hasImportantMissing = missing.some(m => /条件|问题|小问|求|度|角|边|长度|图形?|∠|题/.test(m));
  if (iq.legibility === 'unreadable' || figLeg === 'unreadable') {
    const code: RetakeCode = figLeg === 'unreadable' && iq.legibility !== 'unreadable' ? 'figureBlurry' : 'blurry';
    const extra = (iq.reasons ?? []).join('；');
    return {
      verdict: 'retake', subject: 'math', confidence: ocr.subjectConfidence ?? 0.6, layer: 'L2',
      reason: extra || (figLeg === 'unreadable' ? '图被涂得比较满，印刷线条看不清。' : '照片有点糊，有几个条件认不出来。'),
      evidence: [], retake: makeRetake(code, retakeCount, code === 'blurry' ? (extra ? `照片看不清：${extra}。` : undefined) : undefined),
    };
  }
  if ((iq.legibility === 'partial' || figLeg === 'partial') && hasImportantMissing) {
    const code: RetakeCode = figLeg === 'partial' ? 'figureBlurry' : 'incomplete';
    return {
      verdict: 'retake', subject: 'math', confidence: ocr.subjectConfidence ?? 0.6, layer: 'L2',
      reason: `还差一点看不清：${missing.join('、')}。`,
      evidence: [], retake: makeRetake(code, retakeCount),
    };
  }
  // 数学但模型置信度很低且本地几乎没有数学信号 → 不确定，不放行
  if ((ocr.subjectConfidence ?? 1) < 0.55 && sig.mathKinds.length === 0) {
    return { verdict: 'unclear', subject: 'math', confidence: ocr.subjectConfidence ?? 0.3, layer: 'L2', reason: '能看出可能是数学题，但条件不完整或不清楚，没法确定。请裁剪到完整题目或重拍。', evidence: [] };
  }
  return {
    verdict: 'pass', subject: 'math', confidence: ocr.subjectConfidence ?? 0.9, layer: 'L2',
    reason: ocr.subjectReason || '数学题，可以开始。', evidence: (ocr.subjectEvidence ?? []).slice(0, 4),
  };
}

// ---------- 路由（本地兜底 + 模型确认） ----------
export function routeSystem(problem: Pick<Problem, 'stem' | 'conditions' | 'figureSpec'>): SystemKind {
  const t = [problem.stem, ...problem.conditions.map(c => c.text)].join(' ');
  const figText = JSON.stringify(problem.figureSpec ?? {});
  // 数轴判定：数轴三要素（原点 / 正方向 / 单位长度）以及刻度、箭头、用点表示数等，命中任意一个就归数轴系统
  const axisInText = /数轴|原点|正方向|单位长度|刻度|表示数|相反数|绝对值|向右为正|向左为负|点\s*[A-Z]\s*(?:表示|对应)|标出|数轴上/.test(t);
  const axisInFig = /数轴|原点|正方向|单位长度|刻度|箭头|numberline|number_line/i.test(figText);
  const strongAngle = /∠|角平分线|余角|补角|对顶角|°/.test(t);
  if ((axisInText || axisInFig) && !strongAngle) return 'numberline';
  const angle = (t.match(/∠|角平分线|余角|补角|度|°|动角|旋转|方位角|射线/g) ?? []).length;
  const seg = (t.match(/线段|中点|延长线|cm|厘米|动点|速度|路程/g) ?? []).length;
  if (angle > seg) return 'angle';
  if (seg > angle) return 'segment';
  if (/∠|角/.test(t)) return 'angle';
  if (/线段|中点/.test(t)) return 'segment';
  // 其余（新定义、数理、方程、绝对值、有理数、应用题…）尽量都用数轴画图讲解
  return 'numberline';
}

// ---------- 管线调用 ----------
export interface OcrCallResult { ok: boolean; ocr?: OCRResult; error?: AiError; raw?: string; usage?: { input?: number; output?: number }; }

export async function recognize(rt: ProviderRuntime, imageDataUrl: string, cleanViewDataUrl: string | null, signal?: AbortSignal): Promise<OcrCallResult> {
  const model = rt.visionModel || rt.reasoningModel;
  if (!model) return { ok: false, error: { code: 'PARSE', message: 'no model', hint: '还没有可用的视觉模型：请到设置里拉取模型列表或手动填写模型名。' } };
  const parts: ContentPart[] = [
    { type: 'text', text: P1_OCR_PROMPT + (cleanViewDataUrl ? '\n\n第二张图是去噪后的"净化视图"，只用于辅助分辨印刷线与手写笔迹；看不清时以第一张原图为准。' : '\n\n（未附净化视图，请只依据原图判断。）') },
    { type: 'image', dataUrl: imageDataUrl },
  ];
  if (cleanViewDataUrl) parts.push({ type: 'image', dataUrl: cleanViewDataUrl });
  // 本机 Ollama：调用前先把模型预载进 GPU/显存（已驻留时立即返回）
  if (rt.provider.autoPreload) await preloadModel({ provider: rt.provider, apiKey: rt.apiKey, baseUrl: rt.baseUrl, model, signal });
  const r = await chat({
    provider: rt.provider, apiKey: rt.apiKey, baseUrl: rt.baseUrl, model,
    messages: [{ role: 'system', content: SYSTEM_PROMPT }, { role: 'user', content: parts }],
    maxTokens: 8192, temperature: 0.1, signal, timeoutMs: rt.provider.noKey ? 300000 : 120000, thinking: 'default',
  });
  if (!r.ok) return { ok: false, error: r.error, raw: r.text };
  const ocr = extractJson<OCRResult>(r.text);
  if (!ocr) {
    console.warn('[math-agent] OCR 返回不是合法 JSON', { model, length: r.text.length, snippet: r.text.slice(0, 400) });
    return { ok: false, error: { code: 'PARSE', message: 'OCR JSON 解析失败', hint: '模型返回的不是合法 JSON（可能输出被截断，或这个模型不是识图模型）。请重试或换一个支持图片的模型。' }, raw: r.text };
  }
  return { ok: true, ocr, raw: r.text, usage: r.usage };
}

export function buildProblem(ocr: OCRResult): Problem {
  const conditions: Condition[] = (ocr.conditions ?? []).map((c, i) => ({
    id: c.id || `C${i + 1}`, text: c.text, quote: c.quote, kind: c.kind === 'ask' ? 'ask' : 'given', source: 'text',
  }));
  if (!conditions.some(c => c.kind === 'ask') && ocr.subQuestions?.length) {
    ocr.subQuestions.forEach((q, i) => conditions.push({ id: `C${conditions.length + 1}`, text: q.text, quote: q.quote, kind: 'ask', source: 'text' }));
  }
  // 图例重绘：不直接沿用识图模型从照片估读的坐标。
  // 先把题干/条件里明确写出的几何关系（∠AOB=90°、OC 在 ∠AOB 内部、OM 平分 ∠AOC、M 是 AB 中点、AB=6cm…）补进图例构型，
  // 再与图例里读出的构型一起用本地几何约束重新算准坐标（等价于「把图列成公式再渲染」）。
  const srcText = [ocr.stem ?? '', ...(ocr.conditions ?? []).map(c => c.text ?? '')].join('\n');
  const enriched = enrichFigureLayout(ocr.figureSpec ?? null, srcText);
  const figureSpec = relayoutFigureSpec(enriched);
  const hasFigure = !!figureSpec && (!!figureSpec.points?.length);
  const subQuestions = (ocr.subQuestions?.length ? ocr.subQuestions : [{ id: 'Q1', label: '', text: ocr.stem, quote: ocr.stem }]).map(q => ({
    ...q, figureMode: (hasFigure ? 'fromProblem' : 'deriveOwn') as 'fromProblem' | 'deriveOwn', usesGivenFigure: hasFigure,
  }));
  const problem: Problem = {
    stem: ocr.stem ?? '', conditions, subQuestions,
    system: 'number', hasFigure, figureSpec,
    figureMode: hasFigure ? 'fromProblem' : 'deriveOwn',
    knowledge: (ocr as OCRResult & { requiredKnowledge?: string[] }).requiredKnowledge ?? [],
    confidence: ocr.subjectConfidence,
  };
  problem.system = routeSystem(problem);
  // 新定义题：先识别「给出如下定义 / 将…称为…」并生成『读懂定义』页（图 + 文字翻译 + 最小例子）
  problem.definition = detectDefinition(problem);
  return problem;
}

export interface SolutionDraft { name: string; group: string; ease: number; easeNote: string; caseName: string; answer: string; md: string; }
export interface SolvedScript extends SolutionDraft { script: ParsedScript; verify: VerifyResult; sceneIds: Set<string>; }

export interface SolveCallResult { ok: boolean; system?: SystemKind; solutions?: SolvedScript[]; error?: AiError; errorsText?: string; raw?: string; usage?: { input?: number; output?: number }; }

export async function solveProblem(rt: ProviderRuntime, problem: Problem, today: string, enrollYear: number, signal?: AbortSignal): Promise<SolveCallResult> {
  const model = rt.reasoningModel || rt.visionModel;
  if (!model) return { ok: false, error: { code: 'PARSE', message: 'no model', hint: '还没有可用的推理模型：请到设置里拉取模型列表或手动填写模型名。' } };
  const allowed = allowedKnowledge(today, enrollYear);
  const allowedIds = new Set(allowed.map(e => e.id));
  const sceneIds = sceneIdsFor(problem.figureSpec);
  // 思考模型（如 MiMo）的输出上限同时限制「思考 + 回答」，8192 常被思考耗光导致没有最终回答；厂商可用 solveMaxTokens 调大
  const solveMaxTokens = rt.provider.solveMaxTokens ?? 8192;
  // 本机 Ollama：调用前先把模型预载进 GPU/显存（已驻留时立即返回）
  if (rt.provider.autoPreload) await preloadModel({ provider: rt.provider, apiKey: rt.apiKey, baseUrl: rt.baseUrl, model, signal });
  const layoutNotes = figureLayoutNotes(problem.figureSpec);
  const userContent = `【题目】\n${problem.stem}\n\n【条件列表】\n${problem.conditions.map(c => `${c.id}（${c.kind}）：${c.text}`).join('\n')}\n\n【子问题】\n${problem.subQuestions.map(q => `${q.label} ${q.text}`).join('\n')}\n\n【图形】${problem.hasFigure ? `\n有原图（figureMode=fromProblem）。可用元素 id：${[...sceneIds].join(', ')}\n${layoutNotes.length ? `【图例构型（由图例判定；坐标已按此构型由本地程序重新算准，不要按照片估读误差另选构型；需要分类讨论时以图例构型为准）】\n${layoutNotes.map(s => `- ${s}`).join('\n')}\n` : ''}figureSpec: ${JSON.stringify(problem.figureSpec)}` : '无原图（figureMode=deriveOwn）。可用元素 id 由你按约定命名：点 pt_A…、线段 seg_AB、射线 ray_OA、角弧 arc_AOB、标签 label_…（数理系统不需要）'}`;

  const r = await chat({
    provider: rt.provider, apiKey: rt.apiKey, baseUrl: rt.baseUrl, model,
    messages: [
      { role: 'system', content: SYSTEM_PROMPT + '\n\n' + knowledgeBlock(allowed) },
      { role: 'user', content: userContent + '\n\n' + solvePrompt(problem.system, allowed, problem.hasFigure, undefined, problem.subQuestions, !!problem.definition) },
    ],
    maxTokens: solveMaxTokens, temperature: 0.3, signal, timeoutMs: 300000, thinking: 'low',
  });
  if (!r.ok) return { ok: false, error: r.error };
  const data = extractJson<{ system?: SystemKind; solutions?: SolutionDraft[] }>(r.text);
  if (!data || !Array.isArray(data.solutions) || !data.solutions.length) {
    const snip = r.text.replace(/\s+/g, ' ').trim().slice(0, 160) || '(空)';
    console.warn('[math-agent] 讲解返回不是约定 JSON', { model, length: r.text.length, head: r.text.slice(0, 400), tail: r.text.slice(-300) });
    return { ok: false, error: { code: 'PARSE', message: 'no solutions json', hint: `模型返回的不是约定的 JSON（共 ${r.text.length} 字，开头：${snip}）。可能是输出过长被截断，或模型没有按格式输出；请重试，或换一个更强的推理模型/厂商。` }, raw: r.text };
  }
  const system = problem.system;
  const out: SolvedScript[] = [];
  const allErrors: string[] = [];

  for (const draft of data.solutions.slice(0, 4)) {
    let md = draft.md ?? '';
    let script = parseScript(md);
    let verify = verifyScript(script, problem, { allowedIds, sceneIds, system });
    let rounds = 0;
    while (!verify.ok && rounds < 2 && !signal?.aborted) {
      rounds++;
      const errs = verify.issues.filter(i => i.level === 'error').map(i => ({ line: i.line, msg: `${i.code}: ${i.msg}` }));
      const rep = await chat({
        provider: rt.provider, apiKey: rt.apiKey, baseUrl: rt.baseUrl, model,
        messages: [
          { role: 'system', content: SYSTEM_PROMPT + '\n\n' + knowledgeBlock(allowed) },
          { role: 'user', content: `原题：\n${userContent}\n\n原脚本：\n${md}` },
          { role: 'assistant', content: md },
          { role: 'user', content: repairPrompt(errs) + '\n\n只输出修正后的 MathScript-MD 脚本。' },
        ],
        maxTokens: solveMaxTokens, temperature: 0.1, signal, timeoutMs: 300000, thinking: 'low',
      });
      if (!rep.ok) break;
      md = stripFence(rep.text);
      script = parseScript(md);
      verify = verifyScript(script, problem, { allowedIds, sceneIds, system });
    }
    if (!verify.ok) {
      allErrors.push(`${draft.name}: ${verify.issues.filter(i => i.level === 'error').slice(0, 3).map(i => i.msg).join('；')}`);
    }
    out.push({ ...draft, md, script, verify, sceneIds });
  }
  // 至少一个解法通过校验才展示；失败的标出
  const anyOk = out.some(s => s.verify.ok);
  if (!anyOk) return { ok: false, system, solutions: out, errorsText: allErrors.join('\n'), error: { code: 'PARSE', message: 'all scripts failed verification', hint: `生成的脚本没有通过本地校验（已自动修复 2 轮）：\n${allErrors.join('\n')}\n请重试，或换一个更强的模型/厂商。` }, usage: r.usage };
  return { ok: true, system, solutions: out, usage: r.usage, raw: r.text };
}

export function stripFence(text: string): string {
  const t = text.trim();
  const m = /^```(?:markdown|md)?\s*\n([\s\S]*?)```\s*$/.exec(t);
  return m ? m[1].trim() : t;
}

export { REFEREE_PROMPT, KB };
