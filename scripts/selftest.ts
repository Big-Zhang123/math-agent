// 本地自测：不调用 AI、不需要浏览器。用 esbuild 打包后在 Node 运行：
//   npx esbuild scripts/selftest.ts --bundle --platform=node --format=esm --outfile=.tmp/selftest.mjs && node .tmp/selftest.mjs
import { DEMO_MD, DEMO_MD_2, DEMO_MOTION_MD, DEMO_MOTION_OCR, DEMO_MOTION_PROBLEM, DEMO_NL_PROBLEM, DEMO_NL_MD_1, DEMO_NL_MD_2, DEMO_NL_MD_3, DEMO_NL_MD_4, DEMO_OCR, DEMO_OCR_NOT_MATH, DEMO_PROBLEM, PROVIDERS } from '../src/store';
import { buildDefinition, detectDefinition } from '../src/definition';
import { parseScript } from '../src/script/md';
import { verifyScript, runChecks, evalExpr } from '../src/script/verify';
import { sceneIdsFor, sceneFromSpec, angleDeg } from '../src/render/scene';
import { evalFormula, evalMotion, motionEnv, motionTrail, validateMotion } from '../src/render/motion';
import { angleBisectorPoint, lineThroughIntersection, clipRayToBox, angleBisectorDir, midpoint } from '../src/render/geometry';
import { allowedKnowledge, getGradeInfo, shiftDate } from '../src/time';
import { gate, analyzeText, buildProblem } from '../src/ai/pipeline';
import { solvePrompt } from '../src/ai/prompts';
import { classifyModel, buildModelReport, recommendModels } from '../src/ai/modelFit';
import { chat, preloadModel, ollamaRoot, listModels } from '../src/ai/client';
import { isDesktopOS } from '../src/platform';
import { relayoutFigureSpec, figureLayoutNotes, enrichFigureLayout, figureFormulaLines } from '../src/render/layout';
import { expandFigureEvidence, figIdsForStep, ghostFigIds, ghostCondIds, evidenceLabel, ghostEvidenceChips } from '../src/render/evidence';
import { buildDataPayload, parseDataPayload, supportsFileSystemAccess, mergeHistories, mergeCfgKeepLocal } from '../src/persist';
import { computePanelShifts, expandedPanelBoxes, boxesOverlap, makePanelOfPoint, nearestPanel } from '../src/render/panels';
import type { MotionSpec, ProviderDef } from '../src/contracts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, '..');
let pass = 0, fail = 0;
function check(name: string, cond: boolean, extra = '') {
  if (cond) { pass++; console.log(`  ok   ${name}`); }
  else { fail++; console.log(`  FAIL ${name} ${extra}`); }
}

console.log('\n[1] 知识范围 / 日期');
const today = '2026-12-20';
const allowed = allowedKnowledge(today, 2020);
const ids = new Set(allowed.map(k => k.id));
check('2026-12-20 已学 M_DOUBLE_BISECTOR', ids.has('M_DOUBLE_BISECTOR'));
check('2026-12-20 双中点已学', ids.has('M_DOUBLE_MIDPOINT'));
check('2026-12-20 余补角未开放', !ids.has('K_ANGLE_COMPLEMENT'));
check('2026-12-23 余补角开放', allowedKnowledge('2026-12-23', 2020).some(k => k.id === 'K_ANGLE_COMPLEMENT'));
check('2026-12-16 双角平分线未开放', !allowedKnowledge('2026-12-16', 2020).some(k => k.id === 'M_DOUBLE_BISECTOR'));
check('date shift enrollYear 2021', shiftDate('2026-12-31', 2021) === '2027-12-31', shiftDate('2026-12-31', 2021));
check('入学 2020 在 2026-12-20 是初一上', getGradeInfo(new Date('2026-12-20T12:00:00'), 2020).label === '初一上');
check('入学 2020 在 2027-03-01 是初一下', getGradeInfo(new Date('2027-03-01T12:00:00'), 2020).label === '初一下');
check('入学 2020 在 2027-12-20 是初二上', getGradeInfo(new Date('2027-12-20T12:00:00'), 2020).label === '初二上');

console.log('\n[2] 内置示例脚本解析 + 校验 + 复算');
const scene = sceneIdsFor(DEMO_OCR.figureSpec);
for (const [label, md] of [['DEMO_MD', DEMO_MD], ['DEMO_MD_2', DEMO_MD_2]] as const) {
  const script = parseScript(md);
  const v = verifyScript(script, DEMO_PROBLEM, { allowedIds: ids, sceneIds: scene, system: 'angle' });
  check(`${label} 解析无语法错误`, script.errors.length === 0, JSON.stringify(script.errors));
  check(`${label} 校验通过`, v.ok, v.issues.filter(i => i.level === 'error').map(i => i.msg).join(' | '));
  check(`${label} @check 全部通过（${v.checks.length}）`, v.checks.length > 0 && v.checks.every(c => c.ok), JSON.stringify(v.checks));
  check(`${label} 有 @ghost`, script.ghosts.length > 0);
  check(`${label} 步骤从 S1 递增`, script.steps.every((s, i) => s.sid === `S${i + 1}`), script.steps.map(s => s.sid).join(','));
  check(`${label} 每步保留 Markdown 原文（从 ### S# 开始，不串步）`, script.steps.every((s, i) => (s.raw ?? '').startsWith(`### S${i + 1}`) && !(s.raw ?? '').includes('\n### S')), script.steps.map(s => (s.raw ?? '').slice(0, 10)).join(' | '));
}
check('示例一原文里保留 @check 行（供工程模式查看）', parseScript(DEMO_MD).steps.some(s => (s.raw ?? '').includes('@check')));
check('示例二原文里保留 @fig 行（供工程模式查看）', parseScript(DEMO_MD_2).steps.some(s => (s.raw ?? '').includes('@fig')));

console.log('\n[3] 校验器负例');
const base = `# 解法 · 反例
@meta group=x ease=1 knowledge=K_ANGLE_ADD case=- answer="x"
## 思路
@ghost G1 "把整体拆开" arc OA>OB "整体"
## 步骤
### S1
∵ C1,K_ANGLE_ADD
@focus cond=C1
∴ ∠AOB = 90°。
@check K1 | let AOB=90; expect AOB=90
`;
const neg = (name: string, md: string, code: string, system: 'angle' | 'segment' | 'number' = 'angle') => {
  const s = parseScript(md);
  const v = verifyScript(s, DEMO_PROBLEM, { allowedIds: ids, sceneIds: scene, system });
  check(name, v.issues.some(i => i.level === 'error' && i.code === code), v.issues.map(i => `${i.code}:${i.msg}`).join(' | '));
};
check('正例基线通过', verifyScript(parseScript(base), DEMO_PROBLEM, { allowedIds: ids, sceneIds: scene, system: 'angle' }).ok);
neg('超纲知识出现在 @meta', base.replace('knowledge=K_ANGLE_ADD', 'knowledge=K_ANGLE_COMPLEMENT'), 'E_OUT_OF_SCOPE_KNOWLEDGE');
neg('超纲知识出现在 ∵', base.replace('∵ C1,K_ANGLE_ADD', '∵ C1,K_ANGLE_COMPLEMENT'), 'E_OUT_OF_SCOPE_KNOWLEDGE');
neg('不存在的条件', base.replace('∵ C1,K_ANGLE_ADD', '∵ C9,K_ANGLE_ADD'), 'E_REF_MISSING');
neg('@focus 漏掉 ∵ 的条件', base.replace('@focus cond=C1', '@focus cond=C2'), 'E_FOCUS_INCOMPLETE');
neg('结论数值但缺 @check', base.replace('@check K1 | let AOB=90; expect AOB=90', ''), 'E_CHECK_MISSING');
neg('@check 复算失败', base.replace('expect AOB=90', 'expect AOB=91'), 'E_CHECK_FAILED');
neg('禁词', base.replace('∴ ∠AOB = 90°。', '∴ 由三角形内角和 ∠AOB = 90°。'), 'E_FORBIDDEN_TERM');
neg('@ghost 旁白含真实数据', base.replace('把整体拆开', '∠AOB=90° 的两半'), 'E_GHOST_DATA');
neg('数理系统禁止 @fig', base + '@fig arc arc_AOB text="90°" marks=1 tone=derived\n', 'E_SYSTEM_FORBIDDEN_TOOL', 'number');
neg('@fig 目标不存在', base + '@fig pulse arc_NOPE\n', 'E_FIG_MISSING');
neg('tone=given 数值无题目依据', base + '@fig label anchor=arc_AOB text="77°" tone=given\n', 'E_GIVEN_UNTRACEABLE');
neg('步骤编号必须从 S1 开始', base.replace('### S1', '### S2'), 'E_SYNTAX');
neg('@ghost 放在步骤下报错', base.replace('### S1', '@ghost G2 "x" arc OA>OB\n### S1'), 'E_SYNTAX');
neg('引用不在本步之前的 S#', base.replace('@focus cond=C1', '@focus cond=C1,S1'), 'E_REF_ORDER');

// 数理系统：不能出现 fig= 证据
const numMd = `# 解法 · 数理
@meta group=x ease=1 knowledge=K_LINEAR_EQ case=- answer="x=2"
## 步骤
### S1 :conclude
∵ C1,K_LINEAR_EQ | 移项
@focus cond=C1
∴ $x = 2$。
@check K1 | let x=2; expect x=2
`;
const nv = verifyScript(parseScript(numMd), DEMO_PROBLEM, { allowedIds: ids, sceneIds: scene, system: 'number' });
check('数理系统纯文本步骤通过', nv.ok, nv.issues.map(i => i.msg).join(' | '));

console.log('\n[4] 表达式求值器');
check('四则+括号', evalExpr('(1+2)*3-4/2', {}) === 7);
check('幂与 abs', evalExpr('2^3 + abs(-1.5)', {}) === 9.5);
check('变量', evalExpr('a*b+c', { a: 2, b: 3, c: 1 }) === 7);
let threw = false; try { evalExpr('1/0', {}); } catch { threw = true; }
check('除以 0 抛错', threw);
let threw2 = false; try { evalExpr('x+1', {}); } catch { threw2 = true; }
check('未赋值变量抛错', threw2);

console.log('\n[5] 数学题准入闸门');
const lq = { hintLevel: 'none' as const, reasons: [], blurScore: 80, brightness: 200, longEdge: 1600 };
const gMath = gate(DEMO_OCR, lq, 0, DEMO_OCR.stem);
check('数学题 → pass', gMath.verdict === 'pass', JSON.stringify(gMath));
const gChin = gate(DEMO_OCR_NOT_MATH, lq, 0, DEMO_OCR_NOT_MATH.stem);
check('语文阅读理解 → reject/chinese', gChin.verdict === 'reject' && gChin.subject === 'chinese', JSON.stringify(gChin));
const gBlur = gate({ ...DEMO_OCR, imageQuality: { blur: 'blurry', legibility: 'unreadable', reasons: ['关键数字看不清'], missingParts: ['∠AOB 的度数'] } }, lq, 0, DEMO_OCR.stem);
check('数学但看不清 → retake（不是 reject）', gBlur.verdict === 'retake' && !!gBlur.retake, JSON.stringify(gBlur));
const gBoth = gate({ ...DEMO_OCR_NOT_MATH, imageQuality: { legibility: 'unreadable', reasons: ['糊'], missingParts: [] } }, lq, 0, '');
check('非数学 + 看不清 → 先 reject（非数学优先）', gBoth.verdict === 'reject', JSON.stringify(gBoth));
const gPart = gate({ ...DEMO_OCR, imageQuality: { legibility: 'partial', missingParts: ['题目最后要求的问题'] } }, lq, 0, DEMO_OCR.stem);
check('partial 且缺关键问题 → retake', gPart.verdict === 'retake', JSON.stringify(gPart));
const gSmallNoIssue = gate({ ...DEMO_OCR, imageQuality: { blur: 'clear', legibility: 'readable', reasons: [], missingParts: [] } }, { ...lq, hintLevel: 'soft', reasons: ['照片偏暗'] }, 0, DEMO_OCR.stem);
check('本地软提示不阻断 → pass', gSmallNoIssue.verdict === 'pass', JSON.stringify(gSmallNoIssue));
const gEmpty = gate({ stem: '', isMathProblem: true, subject: 'math', subjectConfidence: 0.9 }, lq, 0, '');
check('空内容 → reject', gEmpty.verdict === 'reject', JSON.stringify(gEmpty));

// 65 条闸门测试集（数学 25 / 非数学 30 / 边界 10）：规则 mock → 见 scripts/gate-set.ts
const gateSet = JSON.parse(readFileSync(resolve(root, 'src/data/gate-set.json'), 'utf8')) as Array<{ id: string; kind: 'math' | 'nonmath' | 'boundary'; label: string; stem: string; subject: string; isMathProblem: boolean; legibility?: string; expect: 'pass' | 'reject' | 'retake' }>;
let fp = 0, fn = 0, okCount = 0;
const misses: string[] = [];
for (const t of gateSet) {
  const ocr = {
    stem: t.stem, subject: t.subject as never, isMathProblem: t.isMathProblem, subjectConfidence: 0.9,
    subjectEvidence: [], imageQuality: { legibility: (t.legibility ?? 'readable') as never, missingParts: [] },
  };
  const g = gate(ocr, lq, 0, t.stem);
  const got = g.verdict === 'pass' ? 'pass' : g.verdict === 'retake' ? 'retake' : 'reject';
  const exp = t.expect === 'pass' ? 'pass' : t.expect === 'retake' ? 'retake' : 'reject';
  if (got === exp) okCount++;
  else {
    misses.push(`${t.id} [${t.kind}] expected ${exp} got ${got} :: ${t.label}`);
    if (exp === 'reject' && got !== 'retake') fp++; // 非数学被放行/误处理
    if (exp === 'pass' && got !== 'pass') fn++;      // 数学被误杀
  }
}
console.log(`  gate-set: ${okCount}/${gateSet.length} 一致；数学误杀 ${fn}；非数学误放行 ${fp}`);
if (misses.length) console.log('  misses:\n   ' + misses.join('\n   '));
check('gate-set 全部与预期一致', misses.length === 0);
check('数学误杀 ≤ 2%', fn <= Math.ceil(gateSet.filter(t => t.expect === 'pass').length * 0.02));
check('非数学误放行 = 0', fp === 0);

console.log('\n[6] OCR → Problem 构建');
const prob = buildProblem(DEMO_OCR);
check('条件 5 条（4 已知 + 1 所求）', prob.conditions.length === 5, `${prob.conditions.length}`);
check('路由为角度系统', prob.system === 'angle', prob.system);
check('有图 → fromProblem', prob.hasFigure && prob.figureMode === 'fromProblem');
check('无图数理/方程自动路由数轴系统（新定义、数理尽量用数轴画图讲解）', buildProblem({ stem: '解方程 2x+1=7', isMathProblem: true, subject: 'math', conditions: [{ id: 'C1', text: '2x+1=7', kind: 'ask', quote: '', source: 'text' }] }).system === 'numberline');
const sysOf = (stem: string) => buildProblem({ stem, isMathProblem: true, subject: 'math', conditions: [{ id: 'C1', text: stem, kind: 'ask', quote: '', source: 'text' }] }).system;
check('数轴自动识别：有「刻度 / 正方向 / 原点 / 单位长度」任意一个 → 数轴系统', ['如图，数轴上点A表示的数是-2，求点B表示的数', '规定了原点、正方向和单位长度的直线叫数轴', '一条线段上有刻度，求点表示的数', '点A在原点右侧3个单位长度处', '画一条数轴并标出下列各数'].every(s => sysOf(s) === 'numberline'));
check('不是数轴：角度题 / 线段中点题仍分别走角度系统 / 线段系统', sysOf('如图，∠AOB=90°，OC在∠AOB内部，求∠BOC') === 'angle' && sysOf('点C是线段AB的中点，AB=6cm，求AC的长') === 'segment');
check('新定义数理题默认走数轴系统', sysOf('定义一种新运算：a△b=2a-b，求3△4的值') === 'numberline' && sysOf('求不等式2x-1>3的解集') === 'numberline');

console.log('\n[7] 拉取模型后的分类（支持 / 部分支持 / 不支持）');
const sampleModels = ['glm-4v-plus', 'qwen-vl-max', 'glm-4-plus', 'deepseek-chat', 'deepseek-reasoner', 'text-embedding-3', 'cogview-4', 'whisper-1', 'gpt-4o-mini-tts'];
const rep = buildModelReport(sampleModels);
check('识图+推理 2 个（glm-4v-plus / qwen-vl-max）', rep.both.length === 2 && rep.both.every(m => m.vision), JSON.stringify(rep.both.map(m => m.id)));
check('仅文字推理 3 个（glm-4-plus / deepseek-chat / deepseek-reasoner）', rep.text.length === 3 && rep.text.some(m => m.id === 'deepseek-reasoner'), JSON.stringify(rep.text.map(m => m.id)));
check('不支持 4 个（向量 / 画图 / 语音）', rep.unsupported.length === 4 && rep.unsupported.some(m => m.id === 'text-embedding-3') && rep.unsupported.some(m => m.id === 'cogview-4'), JSON.stringify(rep.unsupported.map(m => m.id)));
const rec = recommendModels(sampleModels);
check('自动推荐：识图选视觉模型，推理选通用文字模型', rec.vision === 'glm-4v-plus' && rec.reasoning === 'glm-4-plus', JSON.stringify(rec));
check('名称不含视觉标记的 deepseek-v3 归为纯文字', classifyModel('deepseek-v3').kind === 'text');
check('qwen-vl-ocr 仍算识图模型', classifyModel('qwen-vl-ocr').kind === 'both');
check('gpt-4o-realtime-preview（实时语音）归为不支持', classifyModel('gpt-4o-realtime-preview').kind === 'unsupported');
const onlyText = recommendModels(['deepseek-chat']);
check('只有文字模型时：识图为空、推理可用（页面会提示没有识图模型）', onlyText.vision === '' && onlyText.reasoning === 'deepseek-chat', JSON.stringify(onlyText));
const emptyRep = buildModelReport([]);
check('空列表分类全为 0（页面提示没拿到模型列表）', emptyRep.total === 0 && emptyRep.both.length === 0 && emptyRep.text.length === 0 && emptyRep.unsupported.length === 0);
const omniModels = ['mimo-v2.6-flash', 'mimo-v2.6-pro', 'kimi-k3', 'qwen4-max', 'doubao-seed-2-1-pro', 'MiniMax-M4', 'deepseek-v4.1-flash'];
check('全模态思考模型归为「识图 + 推理」：MiMo V2.6 / Kimi K3 / Qwen4 / Seed 2.x / MiniMax M4 / DeepSeek V4', omniModels.every(m => classifyModel(m).kind === 'both'), JSON.stringify(omniModels.map(m => [m, classifyModel(m).kind])));
check('MiMo 语音/合成模型仍归为不支持', ['mimo-v2.5-asr', 'mimo-v2.5-tts', 'mimo-v2.5-tts-voiceclone'].every(m => classifyModel(m).kind === 'unsupported'));

console.log('\n[8] 渲染几何精度与动态公式动画');
// 8.1 示例图：按 1000×760 画布算出的精确坐标，角平分线与比例必须严格相等
{
  const sc = sceneFromSpec(DEMO_OCR.figureSpec);
  const { O, A, B, C, M, N } = sc.pos;
  const aAOB = angleDeg(A, O, B), aAOC = angleDeg(A, O, C), aMOC = angleDeg(M, O, C), aCON = angleDeg(C, O, N), aNOB = angleDeg(N, O, B);
  check('示例图 ∠AOB 严格 = 90°', Math.abs(aAOB - 90) < 1e-3, aAOB.toFixed(4));
  check('OM 严格平分 ∠AOC（∠MOC = ½∠AOC）', Math.abs(aMOC - aAOC / 2) < 1e-3, `AOC=${aAOC.toFixed(3)} MOC=${aMOC.toFixed(3)}`);
  check('ON 严格平分 ∠BOC（∠CON = ∠NOB = ½∠BOC）', Math.abs(aCON - aNOB) < 1e-3 && Math.abs(aCON - (90 - aAOC) / 2) < 1e-3, `CON=${aCON.toFixed(3)} NOB=${aNOB.toFixed(3)}`);
  const bis = angleBisectorPoint({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }, 10);
  check('角平分线方向 = 两边单位方向之和（45° 方向精确）', Math.abs(bis.x - Math.sqrt(50)) < 1e-9 && Math.abs(bis.y - Math.sqrt(50)) < 1e-9, JSON.stringify(bis));
  const u1 = angleBisectorDir({ x: 0, y: 0 }, { x: 6, y: 0 }, { x: 0, y: 8 });
  check('角平分线不受边长比例影响（3-4-5 方向仍 45°）', Math.abs(Math.atan2(u1.y, u1.x) * 180 / Math.PI - 45) < 1e-9);
  const mid = midpoint({ x: 1, y: 2 }, { x: 5, y: 8 });
  check('中点坐标精确', mid.x === 3 && mid.y === 5);
  const hit = lineThroughIntersection({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 });
  check('两直线交点解析求解精确（(1,1)）', !!hit && Math.abs(hit.x - 1) < 1e-9 && Math.abs(hit.y - 1) < 1e-9, JSON.stringify(hit));
  const end = clipRayToBox({ x: 300, y: 600 }, { x: 880, y: 600 }, 1000, 760);
  check('射线解析裁剪到画布边界（y=600, x=990）', !!end && Math.abs(end.y - 600) < 1e-9 && Math.abs(end.x - 990) < 1e-9, JSON.stringify(end));
  // 8.1b 多图（图1 / 图2）：两个连通块各自裁剪射线，图1的射线不越进图2；图名重绘到各自下方
  const twoFigSpec = {
    points: [
      { id: 'O', x: 0.15, y: 0.75, source: 'printed' }, { id: 'A', x: 0.32, y: 0.25, source: 'printed' }, { id: 'C', x: 0.30, y: 0.55, source: 'printed' }, { id: 'B', x: 0.38, y: 0.75, source: 'printed' },
      { id: 'P', x: 0.58, y: 0.75, source: 'printed' }, { id: 'M', x: 0.66, y: 0.20, source: 'printed' }, { id: 'N', x: 0.90, y: 0.75, source: 'printed' },
    ],
    elements: [
      { type: 'ray' as const, from: 'O', through: 'A', source: 'printed' as const }, { type: 'ray' as const, from: 'O', through: 'C', source: 'printed' as const }, { type: 'ray' as const, from: 'O', through: 'B', source: 'printed' as const },
      { type: 'ray' as const, from: 'P', through: 'M', source: 'printed' as const }, { type: 'ray' as const, from: 'P', through: 'N', source: 'printed' as const },
    ],
    texts: [
      { text: '图1', x: 0.25, y: 0.93, source: 'printed' as const }, { text: '图2', x: 0.74, y: 0.93, source: 'printed' as const },
    ],
  };
  const twoSc = sceneFromSpec(twoFigSpec);
  check('多图识别：拆成两个独立图块（图1 左、图2 右）', !!twoSc.panels && twoSc.panels.length === 2 && twoSc.panels[0].caption === '图1' && twoSc.panels[1].caption === '图2', JSON.stringify(twoSc.panels?.map(p => p.caption)));
  check('旧图名文本不重复画（由面板标题统一绘制）', !twoSc.texts.some(t => t.text === '图1' || t.text === '图2'));
  const rayOC = twoSc.rays.find(r => r.id === 'ray_OC');
  const fig2MinX = Math.min(twoSc.pos.P.x, twoSc.pos.M.x, twoSc.pos.N.x);
  check('图1的射线 OC 只裁在图1连通块内，不会横穿进图2', !!rayOC && rayOC.b.x < fig2MinX && rayOC.b.x <= 380 + 96 + 1e-6, JSON.stringify({ end: rayOC?.b, fig2MinX }));
  check('单图题（示例）不会被误拆成多图', !sceneFromSpec(DEMO_OCR.figureSpec).panels);
}
// 8.2 动态公式：代入任意 t，点/线段/角状态都正确
{
  const envChecks = [
    ['cos/sin 用角度制', Math.abs(evalFormula('300 + 420*cos(60)', {}) - 510) < 1e-9],
    ['sin(30)=0.5', Math.abs(evalFormula('sin(30)', {}) - 0.5) < 1e-9],
    ['运算优先级 2+3*4^2=50', evalFormula('2+3*4^2', {}) === 50],
    ['幂右结合 2^3^2=512', evalFormula('2^3^2', {}) === 512],
    ['未知变量报错', (() => { try { evalFormula('q*t', { t: 1 }); return false; } catch { return true; } })()],
  ] as const;
  for (const [name, okv] of envChecks) check(`公式求值：${name}`, okv);
  const ms = parseScript(DEMO_MOTION_MD);
  check('动态示例解析无错误', ms.errors.length === 0, JSON.stringify(ms.errors));
  check('动态示例有 ## 运动：1 动点 + 1 线段 + 1 角，时间 0..12，参数 v=6', !!ms.motion && ms.motion.points.length === 1 && ms.motion.segments.length === 1 && ms.motion.angles.length === 1 && ms.motion.time.min === 0 && ms.motion.time.max === 12 && ms.motion.params.v === '6', JSON.stringify(ms.motion?.time));
  const mScene = sceneIdsFor(DEMO_MOTION_OCR.figureSpec);
  const mv = verifyScript(ms, DEMO_MOTION_PROBLEM, { allowedIds: ids, sceneIds: mScene, system: 'angle' });
  check('动态示例脚本校验通过', mv.ok, mv.issues.filter(i => i.level === 'error').map(i => i.msg).join(' | '));
  const basePos = sceneFromSpec(DEMO_MOTION_OCR.figureSpec).pos;
  const st8 = evalMotion(ms.motion!, 8, basePos);
  const cx = 300 + 420 * Math.cos(48 * Math.PI / 180), cy = 600 - 420 * Math.sin(48 * Math.PI / 180);
  const cp = st8.points.find(p => p.id === 'C');
  const sg = st8.segments.find(s => s.id === 'OC');
  const ag = st8.angles.find(a => a.id === 'AOC');
  check('代入 t=8：动点 C 坐标 = 公式值（300+420cos48°, 600−420sin48°）', !!cp && Math.abs(cp.x - cx) < 1e-6 && Math.abs(cp.y - cy) < 1e-6, JSON.stringify(cp));
  check('代入 t=8：线段 OC 端点 = O 与 C(t) 的精确位置', !!sg && Math.abs(sg.a.x - 300) < 1e-9 && Math.abs(sg.a.y - 600) < 1e-9 && Math.abs(sg.b.x - cx) < 1e-6 && Math.abs(sg.b.y - cy) < 1e-6);
  check('代入 t=8：∠AOC 自动算出 48.0° 并带标签', !!ag && Math.abs(ag.deg - 48) < 1e-6 && ag.text.includes('∠AOC = 48.0°'), ag?.text);
  const st5 = evalMotion(ms.motion!, 5, basePos), st12 = evalMotion(ms.motion!, 12, basePos);
  check('同一公式在 t=5 得 30°、t=12 得 72°（涵盖整个运动过程）', Math.abs(st5.angles[0].deg - 30) < 1e-6 && Math.abs(st12.angles[0].deg - 72) < 1e-6, `${st5.angles[0].deg.toFixed(2)} / ${st12.angles[0].deg.toFixed(2)}`);
  check('运动轨迹采样 25 点（用于画板自动取景）', motionTrail(ms.motion!, 24).length === 25);
  check('validateMotion 通过', validateMotion(ms.motion!, mScene).length === 0);
  // 负例：公式写错 / 数理系统禁止动态画板
  const badFormula = parseScript(DEMO_MOTION_MD.replace('y="600 - 420*sin(v*t)"', 'y="600 - 420*sin(v*t + q)"'));
  const bv = verifyScript(badFormula, DEMO_MOTION_PROBLEM, { allowedIds: ids, sceneIds: mScene, system: 'angle' });
  check('动态公式里有未知变量 → E_MOTION_BAD', bv.issues.some(i => i.level === 'error' && i.code === 'E_MOTION_BAD' && i.msg.includes('未知变量')), bv.issues.map(i => `${i.code}:${i.msg}`).join(' | ').slice(0, 120));
  const nv2 = verifyScript(ms, DEMO_MOTION_PROBLEM, { allowedIds: ids, sceneIds: mScene, system: 'number' });
  check('数理系统写 ## 运动 → E_SYSTEM_FORBIDDEN_TOOL', nv2.issues.some(i => i.level === 'error' && i.code === 'E_SYSTEM_FORBIDDEN_TOOL'));
  const noTime = parseScript(DEMO_MOTION_MD.replace('@time 0..12 step=0.05 unit=s\n', ''));
  const ntv = verifyScript(noTime, DEMO_MOTION_PROBLEM, { allowedIds: ids, sceneIds: mScene, system: 'angle' });
  check('有 @move 但缺 @time → E_SYNTAX / E_MOTION_BAD', !ntv.ok && ntv.issues.some(i => i.level === 'error'));
}

console.log('\n[9] AI 响应解析与空内容诊断（mock fetch）');
{
  const fakeProv = { id: 'fake', displayName: 'Fake', protocol: 'openai' as const, baseUrl: 'https://example.test/v1' };
  const origFetch = globalThis.fetch;
  const origWarn = console.warn, origInfo = console.info;
  const mock = (body: unknown, status = 200) => async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const ask = () => chat({ provider: fakeProv, apiKey: 'x', model: 'fake-model', messages: [{ role: 'user', content: 'hi' }] });
  console.warn = () => {}; console.info = () => {};
  try {
    globalThis.fetch = mock({ choices: [{ message: { role: 'assistant', content: '你好' }, finish_reason: 'stop' }] }) as never;
    const r1 = await ask();
    check('正常响应：取 message.content', r1.ok && r1.text === '你好');
    globalThis.fetch = mock({ choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'stop' }] }) as never;
    const r2 = await ask();
    check('空 content：返回 EMPTY，提示含 finish_reason 与模型名', !r2.ok && r2.error?.code === 'EMPTY' && !!r2.error.hint.includes('finish_reason=stop') && r2.error.hint.includes('fake-model'), r2.error?.hint);
    globalThis.fetch = mock({ choices: [{ message: { role: 'assistant', content: '', reasoning_content: 'long thinking...' }, finish_reason: 'length' }] }) as never;
    const r3 = await ask();
    check('只有 reasoning_content 且 length：提示“思考模型/输出 token 已用完”', !r3.ok && r3.error?.code === 'EMPTY' && r3.error.hint.includes('思考过程') && r3.error.hint.includes('输出 token 已用完'), r3.error?.hint);
    globalThis.fetch = mock({ choices: [{ message: { role: 'assistant', content: '' }, finish_reason: 'content_filter' }] }) as never;
    const r4 = await ask();
    check('content_filter：提示安全审核拦截', !r4.ok && r4.error?.hint.includes('安全审核'), r4.error?.hint);
    globalThis.fetch = mock({ error: { message: 'model not found', code: 404 } }) as never;
    const r5 = await ask();
    check('HTTP 200 但响应体带 error：按厂商报错返回', !r5.ok && r5.error?.hint.includes('厂商报错') && r5.error.hint.includes('model not found'), r5.error?.hint);
    globalThis.fetch = mock({ choices: [{ text: 'legacy text' }] }) as never;
    const r6 = await ask();
    check('兼容旧格式 choices[0].text', r6.ok && r6.text === 'legacy text');
    globalThis.fetch = mock({ choices: [] }) as never;
    const r7 = await ask();
    check('没有 choices：提示核对模型与 Base URL', !r7.ok && r7.error?.hint.includes('没有 choices') && r7.error.hint.includes('Base URL'), r7.error?.hint);
    globalThis.fetch = (async () => new Response('<html>oops</html>', { status: 200, headers: { 'content-type': 'text/html' } })) as never;
    const r8 = await ask();
    check('非 JSON 响应：提示检查 Base URL，并带 HTTP 状态、Content-Type 与返回开头片段', !r8.ok && r8.error?.code === 'PARSE' && r8.error.hint.includes('Base URL') && r8.error.hint.includes('HTTP 200') && r8.error.hint.includes('text/html') && r8.error.hint.includes('<html>oops</html>'), r8.error?.hint);
    // 9.1a 响应体读取中途超时：必须报 TIMEOUT，不能误报成“不是合法 JSON”
    globalThis.fetch = (async () => ({
      ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => { throw new DOMException('The operation was aborted due to timeout', 'TimeoutError'); },
    })) as never;
    const r9a = await ask();
    check('读取响应体超时：报 TIMEOUT 而不是“不是合法 JSON”', !r9a.ok && r9a.error?.code === 'TIMEOUT' && r9a.error.hint.includes('超时'), JSON.stringify(r9a.error));
    // 9.1b 响应体读取中途连接断开：给网络中断提示
    globalThis.fetch = (async () => ({
      ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => { throw new TypeError('network error'); },
    })) as never;
    const r9b = await ask();
    check('读取响应体断网：报网络中断而不是“不是合法 JSON”', !r9b.ok && r9b.error?.hint.includes('读取厂商响应时网络中断'), JSON.stringify(r9b.error));
    // 9.1c 厂商无视 stream:false 返回 SSE：自动组装
    const sseBody = 'data: {"choices":[{"delta":{"reasoning_content":"想"}}]}\n\n' +
      'data: {"choices":[{"delta":{"content":"你"},"finish_reason":null}]}\n\n' +
      'data: {"choices":[{"delta":{"content":"好"},"finish_reason":"stop"}],"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\n' +
      'data: [DONE]\n\n';
    globalThis.fetch = (async () => new Response(sseBody, { status: 200, headers: { 'content-type': 'text/event-stream' } })) as never;
    const r9c = await ask();
    check('SSE 流式响应自动组装为完整文本', r9c.ok && r9c.text === '你好' && r9c.usage?.output === 2, JSON.stringify(r9c));
    // 9.1d SSE 里没有有效分片：仍按非 JSON 报错并带片段
    globalThis.fetch = (async () => new Response('data: not-json\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } })) as never;
    const r9d = await ask();
    check('无效 SSE 分片：报非 JSON 并附返回片段', !r9d.ok && r9d.error?.code === 'PARSE' && r9d.error.hint.includes('not-json'), r9d.error?.hint);
  } finally {
    globalThis.fetch = origFetch; console.warn = origWarn; console.info = origInfo;
  }
}

console.log('\n[10] 思考档位：各厂商预设配置 + low/default 请求体合并');
{
  const presets = PROVIDERS as unknown as ProviderDef[];
  const pref = (id: string) => presets.find(p => p.id === id)!;
  const origFetch = globalThis.fetch; const origWarn = console.warn; const origInfo = console.info;
  console.warn = () => {}; console.info = () => {};
  let lastBody: any = null;
  globalThis.fetch = (async (_u: string, init: any) => { lastBody = JSON.parse(init.body); return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }] }), { status: 200 }); }) as never;
  const call = async (id: string, model: string, thinking: 'low' | 'default' | undefined) => {
    lastBody = null;
    const r = await chat({ provider: pref(id), apiKey: 'x', model, messages: [{ role: 'user', content: 'hi' }], maxTokens: 128, temperature: 0.1, thinking });
    return { r, b: lastBody || {} };
  };
  try {
    const has = (b: any, k: string) => Object.prototype.hasOwnProperty.call(b, k);
    const seed = await call('seed', 'doubao-seed-2-1-pro', 'low');
    check('豆包 Seed low：thinking.type=enabled + reasoning_effort=low，且不传 temperature', seed.r.ok && seed.b.thinking?.type === 'enabled' && seed.b.reasoning_effort === 'low' && !has(seed.b, 'temperature'), JSON.stringify(seed.b).slice(0, 160));
    const seedDef = await call('seed', 'doubao-seed-2-1-pro', 'default');
    check('豆包 Seed default（识图/探测）：thinking.type=disabled（不思考），不传 temperature', seedDef.r.ok && seedDef.b.thinking?.type === 'disabled' && !has(seedDef.b, 'reasoning_effort') && !has(seedDef.b, 'temperature'), JSON.stringify(seedDef.b).slice(0, 160));
    const glm = await call('glm', 'glm-5.3', 'low');
    const deepseek = await call('deepseek', 'deepseek-flash', 'low');
    check('智谱 GLM / DeepSeek low：thinking enabled + reasoning_effort=low', glm.b.thinking?.type === 'enabled' && glm.b.reasoning_effort === 'low' && deepseek.b.thinking?.type === 'enabled' && deepseek.b.reasoning_effort === 'low');
    const qwen = await call('qwen', 'qwen4-max', 'low');
    const qwenDef = await call('qwen', 'qwen4-max', 'default');
    check('阿里千问 low：enable_thinking=true + thinking_budget=1024；default：enable_thinking=false（识图不思考）', qwen.b.enable_thinking === true && qwen.b.thinking_budget === 1024 && qwenDef.b.enable_thinking === false && !has(qwenDef.b, 'thinking_budget') && !has(qwenDef.b, 'temperature'));
    const deepDef = await call('deepseek', 'deepseek-flash', 'default');
    check('DeepSeek default：thinking.type=disabled（不思考）', deepDef.b.thinking?.type === 'disabled');
    const gem = await call('gemini', 'gemini-3-flash', 'low');
    check('Gemini low：reasoning_effort=low', gem.b.reasoning_effort === 'low');
    const k3 = await call('kimi', 'kimi-k3', 'low');
    const k26 = await call('kimi', 'kimi-k2.6', 'low');
    const k27 = await call('kimi', 'kimi-k2.7-code', 'low');
    const k3Def = await call('kimi', 'kimi-k3', 'default');
    const k26Def = await call('kimi', 'kimi-k2.6', 'default');
    check('Kimi 模型特例：K3 用 reasoning_effort=low（default 也是 low，无法关闭）；K2.6 用 thinking.enabled/disabled（不带 reasoning_effort）；K2.7-code 不传思考参数', k3.b.reasoning_effort === 'low' && !has(k3.b, 'thinking') && k26.b.thinking?.type === 'enabled' && !has(k26.b, 'reasoning_effort') && !has(k27.b, 'thinking') && !has(k27.b, 'reasoning_effort') && k3Def.b.reasoning_effort === 'low' && k26Def.b.thinking?.type === 'disabled', JSON.stringify({ k3: k3.b, k26: k26.b, k27: k27.b, k3Def: k3Def.b, k26Def: k26Def.b }).slice(0, 300));
    const mm = await call('minimax', 'MiniMax-M4', 'low');
    check('MiniMax low：thinking.type=adaptive + reasoning_effort=low；使用 max_completion_tokens', mm.b.thinking?.type === 'adaptive' && mm.b.reasoning_effort === 'low' && has(mm.b, 'max_completion_tokens') && !has(mm.b, 'max_tokens'));
    const mm3 = await call('minimax', 'MiniMax-M3', 'default');
    check('MiniMax-M3 default：thinking.type=disabled（可关闭思考）', mm3.b.thinking?.type === 'disabled');
    const mimo = await call('mimo', 'mimo-v2.6-pro', 'low');
    const mimoDef = await call('mimo', 'mimo-v2.6-flash', 'default');
    const hy = await call('hunyuan', 'hunyuan-hy3', 'low');
    check('小米 MiMo low：thinking.enabled + reasoning_effort=low；default：thinking.disabled（识图不思考，不再耗光输出）；用 max_completion_tokens', mimo.b.thinking?.type === 'enabled' && mimo.b.reasoning_effort === 'low' && has(mimo.b, 'max_completion_tokens') && !has(mimo.b, 'max_tokens') && mimoDef.b.thinking?.type === 'disabled' && mimoDef.b.max_completion_tokens === 128);
    check('腾讯混元 low：thinking.enabled + reasoning_effort=low；default：disabled', hy.b.thinking?.type === 'enabled' && hy.b.reasoning_effort === 'low' && (await call('hunyuan', 'hunyuan-hy3', 'default')).b.thinking?.type === 'disabled');
    check('思考模型的 solveMaxTokens 调大：DeepSeek=65536（max_tokens 含思考+回答）、MiMo=32768、OpenAI=16384；其他默认 8192', pref('deepseek').solveMaxTokens === 65536 && pref('mimo').solveMaxTokens === 32768 && pref('openai').solveMaxTokens === 16384 && pref('glm').solveMaxTokens === undefined, JSON.stringify({ deepseek: pref('deepseek').solveMaxTokens, mimo: pref('mimo').solveMaxTokens, openai: pref('openai').solveMaxTokens }));
    const grok = await call('xai', 'grok-4.7', 'low');
    const grok3 = await call('xai', 'grok-3', 'low');
    check('xAI Grok low：grok-4.7 用 reasoning_effort=low；grok-3 不传思考参数', grok.b.reasoning_effort === 'low' && !has(grok3.b, 'reasoning_effort') && !has(grok.b, 'temperature'));
    const oai = await call('openai', 'gpt-5.2', 'low');
    const oai4o = await call('openai', 'gpt-4o', 'low');
    check('OpenAI low：gpt-5.2 用 reasoning_effort=low；gpt-4o 不传思考参数；思考模型不传 temperature', oai.b.reasoning_effort === 'low' && !has(oai4o.b, 'reasoning_effort') && !has(oai.b, 'temperature') && !has(oai4o.b, 'temperature'));
    const claude = await call('anthropic', 'claude-sonnet-4-6', 'low');
    const claude45 = await call('anthropic', 'claude-sonnet-4-5-20250929', 'low');
    const claudeDef = await call('anthropic', 'claude-sonnet-4-6', 'default');
    check('Anthropic low：新模型 thinking.adaptive + output_config.effort=low；4.5 用 thinking.enabled + budget_tokens=1024；default 不传', claude.b.thinking?.type === 'adaptive' && claude.b.output_config?.effort === 'low' && !has(claude.b, 'temperature') && claude45.b.thinking?.type === 'enabled' && claude45.b.thinking?.budget_tokens === 1024 && !has(claudeDef.b, 'thinking') && !has(claudeDef.b, 'output_config'), JSON.stringify(claude.b).slice(0, 180));
    const custom = await call('custom', 'my-model', 'low');
    check('自定义厂商：不注入任何思考参数，保留 temperature', custom.r.ok && !has(custom.b, 'thinking') && !has(custom.b, 'reasoning_effort') && custom.b.temperature === 0.1);
  } finally {
    globalThis.fetch = origFetch; console.warn = origWarn; console.info = origInfo;
  }
}

console.log('\n[11] 本机 Ollama（桌面系统显示 / 自动连接 / 预载 GPU / 模型分类）');
{
  const presets = PROVIDERS as unknown as ProviderDef[];
  const ollama = presets.find(p => p.id === 'ollama')!;
  check('Ollama 预设：本机 11434 地址、noKey、仅桌面、预载 GPU、原生 /api/chat（num_ctx=32768、think=false）', !!ollama && ollama.baseUrl === 'http://127.0.0.1:11434/v1' && ollama.noKey === true && ollama.desktopOnly === true && ollama.autoPreload === true && ollama.keepAlive === '10m' && ollama.protocol === 'openai' && ollama.nativeApi === 'ollama' && ollama.ollamaContext === 32768 && ollama.ollamaThink === false, JSON.stringify(ollama));
  check('Ollama 不在免费额度随缘池里', !JSON.parse(readFileSync(resolve(root, 'src/data/providers.json'), 'utf8')).freeQuota.pool.includes('ollama'));
  check('Ollama 根地址解析：去掉 /v1 保留其他路径', ollamaRoot('http://127.0.0.1:11434/v1') === 'http://127.0.0.1:11434' && ollamaRoot('http://localhost:11434/') === 'http://localhost:11434' && ollamaRoot('http://host:11434/ollama/v1') === 'http://host:11434/ollama');
  // 平台判断：只有 Windows / Linux / macOS 显示
  check('桌面系统识别：Windows 显示 Ollama', isDesktopOS({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', platform: 'Win32', maxTouchPoints: 0 }) === true);
  check('桌面系统识别：macOS 显示 Ollama', isDesktopOS({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 0 }) === true);
  check('桌面系统识别：Linux 显示 Ollama', isDesktopOS({ userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', platform: 'Linux x86_64', maxTouchPoints: 0 }) === true);
  check('非桌面不显示：Android 手机 / iPhone / iPad / iPadOS 桌面 UA / ChromeOS', [
    { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36', platform: 'Linux armv8l', maxTouchPoints: 5 },
    { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', platform: 'iPhone', maxTouchPoints: 5 },
    { userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148', platform: 'iPad', maxTouchPoints: 5 },
    { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15', platform: 'MacIntel', maxTouchPoints: 5 },
    { userAgent: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36', platform: 'Linux x86_64', userAgentData: { platform: 'Chrome OS' }, maxTouchPoints: 0 },
  ].every(n => isDesktopOS(n) === false));
  // Ollama 模型分类
  const om = ['qwen3-vl:8b', 'llama3.2-vision:11b', 'gemma3:12b', 'llava:13b', 'minicpm-v', 'moondream', 'gemma4:latest', 'mistral-small3.2'];
  check('Ollama 视觉模型归为「识图 + 推理」', om.every(m => classifyModel(m).kind === 'both'), JSON.stringify(om.map(m => [m, classifyModel(m).kind])));
  check('Ollama 纯文字模型归为「仅文字推理」，向量模型归为不支持', classifyModel('qwen3:8b').kind === 'text' && classifyModel('deepseek-r1:14b').kind === 'text' && classifyModel('nomic-embed-text').kind === 'unsupported' && classifyModel('all-minilm').kind === 'unsupported' && classifyModel('llama3.2:3b').kind === 'text');
  const recO = recommendModels(['qwen3:8b', 'qwen3-vl:8b']);
  check('Ollama 自动推荐：识图选视觉模型 qwen3-vl:8b，推理选文字模型 qwen3:8b', recO.vision === 'qwen3-vl:8b' && recO.reasoning === 'qwen3:8b', JSON.stringify(recO));
  const recO2 = recommendModels(['gemma3:12b']);
  check('只有一个多模态模型时：识图与推理都用它', recO2.vision === 'gemma3:12b' && recO2.reasoning === 'gemma3:12b', JSON.stringify(recO2));
  // mock fetch：预载 / 列表 / 请求
  const origFetch = globalThis.fetch; const origWarn = console.warn; const origInfo = console.info;
  console.warn = () => {}; console.info = () => {};
  const calls: Array<{ url: string; init: any }> = [];
  try {
    globalThis.fetch = (async (url: string, init: any) => {
      calls.push({ url, init });
      if (url.endsWith('/api/generate')) return new Response(JSON.stringify({ model: 'qwen3-vl:8b', response: '', done: true, done_reason: 'load' }), { status: 200 });
      if (url.endsWith('/api/chat')) return new Response(JSON.stringify({ model: 'qwen3-vl:8b', message: { role: 'assistant', content: '正常', thinking: '' }, done: true, done_reason: 'stop', prompt_eval_count: 10, eval_count: 2 }), { status: 200 });
      if (url.endsWith('/models')) return new Response(JSON.stringify({ object: 'list', data: [{ id: 'qwen3-vl:8b' }, { id: 'qwen3:8b' }, { id: 'nomic-embed-text' }] }), { status: 200 });
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '正常' }, finish_reason: 'stop' }] }), { status: 200 });
    }) as never;
    const pre = await preloadModel({ provider: ollama, apiKey: 'ollama', model: 'qwen3-vl:8b' });
    const gen = calls.find(c => c.url === 'http://127.0.0.1:11434/api/generate');
    const genBody = gen ? JSON.parse(gen.init.body) : {};
    check('预载到 GPU：POST /api/generate {model, keep_alive:"10m", options:{num_ctx:32768}}，不带 prompt', pre.ok && !!gen && genBody.model === 'qwen3-vl:8b' && genBody.keep_alive === '10m' && genBody.options?.num_ctx === 32768 && !('prompt' in genBody), JSON.stringify(genBody));
    calls.length = 0;
    const lm = await listModels(ollama, '', 'http://127.0.0.1:11434/v1');
    check('自动连接本机：GET /v1/models 无需 Key，返回模型列表', lm.ok && lm.models.includes('qwen3-vl:8b') && calls[0]?.url === 'http://127.0.0.1:11434/v1/models' && !('Authorization' in (calls[0]?.init.headers ?? {})), JSON.stringify(lm.models));
    calls.length = 0;
    const cr = await chat({ provider: ollama, apiKey: '', model: 'qwen3-vl:8b', messages: [{ role: 'user', content: 'hi' }], maxTokens: 128 });
    const cb = JSON.parse(calls[0].init.body);
    check('Ollama 对话请求：走原生 /api/chat（num_ctx=32768、think=false、num_predict=128、temperature=0.2，不带 Authorization）', cr.ok && calls[0].url === 'http://127.0.0.1:11434/api/chat' && !('Authorization' in calls[0].init.headers) && cb.stream === false && cb.think === false && cb.options?.num_ctx === 32768 && cb.options?.num_predict === 128 && cb.options?.temperature === 0.2 && cb.messages?.[0]?.content === 'hi', JSON.stringify({ headers: calls[0].init.headers, body: cb }).slice(0, 300));
    calls.length = 0;
    const crImg = await chat({ provider: ollama, apiKey: '', model: 'qwen3-vl:8b', messages: [{ role: 'user', content: [{ type: 'text', text: '看图' }, { type: 'image', dataUrl: 'data:image/jpeg;base64,QUJD' }] }], maxTokens: 64 });
    const cbImg = JSON.parse(calls[0].init.body);
    check('Ollama 识图请求：图片转成 messages[].images base64（Ollama 原生格式）', crImg.ok && calls[0].url === 'http://127.0.0.1:11434/api/chat' && cbImg.messages?.[0]?.images?.[0] === 'QUJD' && cbImg.messages?.[0]?.content === '看图', JSON.stringify(cbImg).slice(0, 240));
    // 原生 /api/chat 返回格式（message.content / thinking / done_reason）能正确解析
    globalThis.fetch = (async (url: string, init: any) => { calls.push({ url, init }); return new Response(JSON.stringify({ model: 'qwen3-vl:8b', message: { role: 'assistant', content: '正常', thinking: '嗯' }, done: true, done_reason: 'stop', prompt_eval_count: 12, eval_count: 3 }), { status: 200 }); }) as never;
    const crNative = await chat({ provider: ollama, apiKey: '', model: 'qwen3-vl:8b', messages: [{ role: 'user', content: 'hi' }], maxTokens: 64 });
    check('解析 Ollama 原生响应：message.content → 文本，usage 取 prompt_eval_count/eval_count', crNative.ok && crNative.text === '正常' && crNative.usage?.input === 12 && crNative.usage?.output === 3, JSON.stringify(crNative));
    globalThis.fetch = (async (url: string, init: any) => {
      calls.push({ url, init });
      if (url.endsWith('/api/generate')) return new Response(JSON.stringify({ model: 'qwen3-vl:8b', response: '', done: true, done_reason: 'load' }), { status: 200 });
      if (url.endsWith('/models')) return new Response(JSON.stringify({ object: 'list', data: [{ id: 'qwen3-vl:8b' }, { id: 'qwen3:8b' }, { id: 'nomic-embed-text' }] }), { status: 200 });
      return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '正常' }, finish_reason: 'stop' }] }), { status: 200 });
    }) as never;
    // 连不上本机：给 Ollama 专用提示
    globalThis.fetch = (async () => { throw new TypeError('Failed to fetch'); }) as never;
    const cm = await listModels(ollama, '', 'http://127.0.0.1:11434/v1');
    check('连不上本机 Ollama：提示确认已启动、ollama pull、OLLAMA_ORIGINS=* 放行 file://（含 Windows/macOS/Linux 设置方式）与重新连接', !cm.ok && cm.error?.code === 'CORS' && cm.error.hint.includes('启动 Ollama') && cm.error.hint.includes('OLLAMA_ORIGINS=*') && cm.error.hint.includes('127.0.0.1:11434') && cm.error.hint.includes('SetEnvironmentVariable') && cm.error.hint.includes('launchctl setenv') && cm.error.hint.includes('重新连接本机'), cm.error?.hint);
  } finally {
    globalThis.fetch = origFetch; console.warn = origWarn; console.info = origInfo;
  }
}

console.log('\n[12] 图例构型重绘（不直接粘贴照片估读坐标；按图例判定内部/外部并重新算准坐标）');
{
  const P = (id: string, x: number, y: number) => ({ id, x, y, label: id, source: 'printed' as const });
  const R = (from: string, through: string) => ({ type: 'ray' as const, from, through, source: 'printed' as const });
  // 12.1 OC 在 ∠AOB 内部：故意给粗糙/偏斜的坐标，仍按构型重绘成精确 90° 与 30°
  const roughIn = {
    points: [P('O', 0.3, 0.7), P('A', 0.82, 0.76), P('B', 0.34, 0.18), P('C', 0.58, 0.52)],
    elements: [R('O', 'A'), R('O', 'C'), R('O', 'B')],
    layout: { rayOrders: [{ at: 'O', rays: ['A', 'C', 'B'] }], angles: [{ at: ['A', 'O', 'B'] as [string, string, string], deg: 90 }, { at: ['A', 'O', 'C'] as [string, string, string], deg: 30 }] },
  };
  const reIn = relayoutFigureSpec(roughIn)!;
  const posIn: Record<string, { x: number; y: number }> = {};
  for (const p of reIn.points) posIn[p.id] = { x: p.x * 1000, y: p.y * 760 };
  const aAOB = angleDeg(posIn.A, posIn.O, posIn.B), aAOC = angleDeg(posIn.A, posIn.O, posIn.C), aCOB = angleDeg(posIn.C, posIn.O, posIn.B);
  check('OC 在 ∠AOB 内部：重绘后 ∠AOB=90°、∠AOC=30°、∠COB=60°（三者和一致）', Math.abs(aAOB - 90) < 0.5 && Math.abs(aAOC - 30) < 0.5 && Math.abs(aCOB - 60) < 0.5, JSON.stringify({ aAOB, aAOC, aCOB }));
  // C 在 ∠AOB 内部：C 的方向位于 A、B 之间（叉积同号）
  const cross = (p: { x: number; y: number }, q: { x: number; y: number }) => (p.x - posIn.O.x) * (q.y - posIn.O.y) - (p.y - posIn.O.y) * (q.x - posIn.O.x);
  const vA = { x: posIn.A.x - posIn.O.x, y: posIn.A.y - posIn.O.y }, vB = { x: posIn.B.x - posIn.O.x, y: posIn.B.y - posIn.O.y }, vC = { x: posIn.C.x - posIn.O.x, y: posIn.C.y - posIn.O.y };
  check('OC 在 ∠AOB 内部：C 的射线方向夹在 OA 与 OB 之间', Math.sign(cross(vA, vC)) === Math.sign(cross(vC, vB)) && Math.sign(cross(vA, vC)) === Math.sign(cross(vA, vB)), JSON.stringify({ c1: cross(vA, vC), c2: cross(vC, vB), c3: cross(vA, vB) }));
  // 12.2 角平分线：OM 平分 ∠AOC（M 未写进 rayOrders 也会自动插入到 A、C 之间）
  const withBis = { ...roughIn, points: [...roughIn.points, P('M', 0.5, 0.62)], elements: [...roughIn.elements, R('O', 'M')], layout: { rayOrders: [{ at: 'O', rays: ['A', 'C', 'B'] }], angles: [{ at: ['A', 'O', 'B'] as [string, string, string], deg: 90 }], bisectors: [{ at: 'O', ray: 'M', from: 'A', to: 'C' }] } };
  const reBis = relayoutFigureSpec(withBis)!;
  const posBis: Record<string, { x: number; y: number }> = {};
  for (const p of reBis.points) posBis[p.id] = { x: p.x * 1000, y: p.y * 760 };
  const aAOM = angleDeg(posBis.A, posBis.O, posBis.M), aMOC = angleDeg(posBis.M, posBis.O, posBis.C);
  check('角平分线：OM 平分 ∠AOC（∠AOM=∠MOC），且 M 在 A、C 之间', Math.abs(aAOM - aMOC) < 0.5 && aAOM > 1 && Math.abs(aAOM + aMOC - angleDeg(posBis.A, posBis.O, posBis.C)) < 0.5, JSON.stringify({ aAOM, aMOC }));
  // 12.3 OC 在 ∠AOB 外部：按图例顺序 ["A","B","C"] 重绘，∠AOB=90°、∠BOC=30° → ∠AOC=120°
  const roughOut = { points: [P('O', 0.3, 0.7), P('A', 0.82, 0.76), P('B', 0.34, 0.18), P('C', 0.2, 0.4)], elements: [R('O', 'A'), R('O', 'B'), R('O', 'C')], layout: { rayOrders: [{ at: 'O', rays: ['A', 'B', 'C'] }], angles: [{ at: ['A', 'O', 'B'] as [string, string, string], deg: 90 }, { at: ['B', 'O', 'C'] as [string, string, string], deg: 30 }] } };
  const reOut = relayoutFigureSpec(roughOut)!;
  const posOut: Record<string, { x: number; y: number }> = {};
  for (const p of reOut.points) posOut[p.id] = { x: p.x * 1000, y: p.y * 760 };
  const oAOB = angleDeg(posOut.A, posOut.O, posOut.B), oBOC = angleDeg(posOut.B, posOut.O, posOut.C), oAOC = angleDeg(posOut.A, posOut.O, posOut.C);
  check('OC 在 ∠AOB 外部（图例顺序 A→B→C）：重绘后 ∠AOB=90°、∠BOC=30°、∠AOC=120°', Math.abs(oAOB - 90) < 0.5 && Math.abs(oBOC - 30) < 0.5 && Math.abs(oAOC - 120) < 0.5, JSON.stringify({ oAOB, oBOC, oAOC }));
  check('同一组角度约束下，OC 在内部 vs 外部得到不同构型（∠AOC 30° vs 120°）', Math.abs(aAOC - 30) < 0.5 && Math.abs(oAOC - 120) < 0.5);
  // 12.4 角度比例：∠AOC : ∠COB = 1 : 2，∠AOB=90° → 30° / 60°
  const roughRatio = { points: [P('O', 0.3, 0.7), P('A', 0.82, 0.76), P('B', 0.34, 0.18), P('C', 0.58, 0.52)], elements: [R('O', 'A'), R('O', 'C'), R('O', 'B')], layout: { rayOrders: [{ at: 'O', rays: ['A', 'C', 'B'] }], angles: [{ at: ['A', 'O', 'B'] as [string, string, string], deg: 90 }], angleRatios: [{ parts: [['A', 'O', 'C'], ['C', 'O', 'B']] as Array<[string, string, string]>, ratio: [1, 2] as [number, number] }] } };
  const reRatio = relayoutFigureSpec(roughRatio)!;
  const posRatio: Record<string, { x: number; y: number }> = {};
  for (const p of reRatio.points) posRatio[p.id] = { x: p.x * 1000, y: p.y * 760 };
  check('角度比例 ∠AOC:∠COB=1:2 且 ∠AOB=90°：重绘后 30° 与 60°', Math.abs(angleDeg(posRatio.A, posRatio.O, posRatio.C) - 30) < 0.5 && Math.abs(angleDeg(posRatio.C, posRatio.O, posRatio.B) - 60) < 0.5, JSON.stringify({ AOC: angleDeg(posRatio.A, posRatio.O, posRatio.C), COB: angleDeg(posRatio.C, posRatio.O, posRatio.B) }));
  // 12.5 线段：A、M、B 共线且 M 是 AB 中点（粗糙坐标先修成共线等距）
  const segSpec = { points: [P('A', 0.2, 0.5), P('B', 0.8, 0.52), P('M', 0.62, 0.56)], elements: [{ type: 'segment' as const, from: 'A', to: 'B', source: 'printed' as const }, { type: 'segment' as const, from: 'A', to: 'M', source: 'printed' as const }], layout: { pointOrders: [['A', 'M', 'B']], midpoints: [{ point: 'M', of: ['A', 'B'] as [string, string] }], lengths: [{ a: 'A', b: 'M', len: 3 }, { a: 'M', b: 'B', len: 3 }] } };
  const reSeg = relayoutFigureSpec(segSpec)!;
  const ps: Record<string, { x: number; y: number }> = {};
  for (const p of reSeg.points) ps[p.id] = { x: p.x * 1000, y: p.y * 760 };
  const am = Math.hypot(ps.M.x - ps.A.x, ps.M.y - ps.A.y), mb = Math.hypot(ps.B.x - ps.M.x, ps.B.y - ps.M.y), ab = Math.hypot(ps.B.x - ps.A.x, ps.B.y - ps.A.y);
  const collinear = Math.abs(angleDeg(ps.A, ps.M, ps.B) - 180) < 0.5;
  check('线段构型：点按 A→M→B 共线，M 是 AB 中点（AM=MB=AB/2）', collinear && Math.abs(am - mb) < 0.5 && Math.abs(am + mb - ab) < 0.5 && ps.A.x < ps.M.x && ps.M.x < ps.B.x, JSON.stringify({ am, mb, ab, collinear }));
  // 12.6 没有 layout 的图：不改变原有坐标（不破坏旧行为）
  const plain = { points: [P('O', 0.3, 0.7), P('A', 0.8, 0.7)], elements: [R('O', 'A')] };
  const rePlain = relayoutFigureSpec(plain)!;
  check('没有 layout 的单射线图：坐标保持不变', Math.abs(rePlain.points[0].x - 0.3) < 1e-9 && Math.abs(rePlain.points[1].x - 0.8) < 1e-9);
  // 12.7 构型说明（给讲解模型看）
  const notesIn = figureLayoutNotes(reIn);
  check('构型说明：写出「OC 在 ∠AOB 内部」与已知角度', notesIn.some(s => s.includes('OA → OC → OB') && s.includes('OC 在 ∠AOB 内部')) && notesIn.some(s => s.includes('∠AOB = 90°')) && notesIn.some(s => s.includes('∠AOC = 30°')), JSON.stringify(notesIn));
  const notesOut = figureLayoutNotes(reOut);
  check('构型说明：OC 在外部时写出「OA → OB → OC」与「OB 在 ∠AOC 内部」', notesOut.some(s => s.includes('OA → OB → OC') && s.includes('OB 在 ∠AOC 内部')), JSON.stringify(notesOut));
  const notesSeg = figureLayoutNotes(reSeg);
  check('构型说明：线段点顺序、中点、长度', notesSeg.some(s => s.includes('A、M、B 依次在同一条直线上')) && notesSeg.some(s => s.includes('M 是线段 AB 的中点')) && notesSeg.some(s => s.includes('AM = 3')), JSON.stringify(notesSeg));
  // 12.8 buildProblem 时自动重绘图例（OCR 的粗糙 figureSpec 进 → 精确构型出）
  const ocrLay = { stem: '如图，∠AOB=90°，OC 在 ∠AOB 内部，∠AOC=30°，求 ∠COB。', conditions: [{ id: 'C1', text: '∠AOB=90°', kind: 'given' as const }, { id: 'C2', text: 'OC 在 ∠AOB 内部', kind: 'given' as const }, { id: 'C3', text: '求∠COB', kind: 'ask' as const }], subject: 'math' as const, isMathProblem: true, figureSpec: roughIn };
  const probLay = buildProblem(ocrLay);
  const pp: Record<string, { x: number; y: number }> = {};
  for (const p of probLay.figureSpec.points) pp[p.id] = { x: p.x * 1000, y: p.y * 760 };
  check('buildProblem 自动按图例构型重绘：problem.figureSpec 的 ∠AOB=90°、∠AOC=30°', Math.abs(angleDeg(pp.A, pp.O, pp.B) - 90) < 0.5 && Math.abs(angleDeg(pp.A, pp.O, pp.C) - 30) < 0.5 && probLay.system === 'angle');
  // 识图漏写射线端点（只给顶点 O + 三条射线 OA/OC/OB + 图例顺序）：按图例顺序补全 A/B/C，三条射线正常渲染
  const sparseSpec = { points: [P('O', 0.3, 0.7)], elements: [R('O', 'A'), R('O', 'C'), R('O', 'B')], texts: ['A', 'B', 'C'], layout: { rayOrders: [{ at: 'O', rays: ['A', 'C', 'B'] }] } };
  const sparseRe = relayoutFigureSpec(sparseSpec)!;
  const sparseScene = sceneFromSpec(sparseRe);
  check('识图漏写射线端点时按图例顺序补全：补齐 A/C/B 三个点，三条射线都能渲染，且 C 在 A、B 之间', sparseScene.points.length === 4 && sparseScene.rays.length === 3 && sparseScene.rays.every(r => r.b && isFinite(r.b.x)) && angleDeg(sparseScene.pos.A, sparseScene.pos.O, sparseScene.pos.C) < angleDeg(sparseScene.pos.A, sparseScene.pos.O, sparseScene.pos.B), JSON.stringify({ pts: sparseScene.points.map(p => p.name), rays: sparseScene.rays.map(r => r.id) }));
  // 多小问提示：要求全部小问都作答并写进 answer
  const spMulti = solvePrompt('angle', allowedKnowledge('2026-12-20', 2020), true, undefined, [{ label: '(1)', text: '第一问' }, { label: '(2)①', text: '第二问' }]);
  check('多小问：solvePrompt 列出所有小问并要求全部作答、answer 写全、不能只答第一问', spMulti.includes('必须全部作答') && spMulti.includes('(1) 第一问') && spMulti.includes('(2)① 第二问') && spMulti.includes('绝不能只答第一问') && spMulti.includes('@meta answer 要写全所有小问的答案'));
  // 图例顺序里有 C，但识图只列了 ray OA：按 rayOrders 补出 ray OC、ray OB
  const sparse2 = { points: [P('O', 0.3, 0.7)], elements: [R('O', 'A')], layout: { rayOrders: [{ at: 'O', rays: ['A', 'C', 'B'] }] } };
  const sc2 = sceneFromSpec(relayoutFigureSpec(sparse2));
  check('图例顺序补全缺失射线：只给了 ray_OA，重绘后 OA/OC/OB 三条射线都在', sc2.rays.length === 3 && ['ray_OA', 'ray_OC', 'ray_OB'].every(id => sc2.rays.some(r => r.id === id)), JSON.stringify(sc2.rays.map(r => r.id)));
  // @check 容忍逗号分隔的 let 子句（let AOB=90, AOC=30）
  const commaMd = `# 解法一 · 测试\n@meta group=测试 ease=1 answer="60°"\n## 步骤\n### S1 :conclude\n∵ C1\n@focus cond=C1\n∴ ∠BOC = 60°\n@check K1 | let AOB=90, AOC=30; expect AOB-AOC=60\n`;
  const commaChk = runChecks(parseScript(commaMd));
  check('@check 容忍 let AOB=90, AOC=30 逗号写法并复算通过', commaChk.length === 1 && commaChk[0].ok, JSON.stringify(commaChk));
  const expectDefMd = `# 解法一 · 测试\n@meta group=测试 ease=1 answer="60°"\n## 步骤\n### S1 :conclude\n∵ C1\n@focus cond=C1\n∴ ∠BOC = 60°\n@check K1 | let AOB=90; AOC=30; expect BOC=AOB-AOC\n`;
  const expectDefChk = runChecks(parseScript(expectDefMd));
  check('@check 容忍 expect BOC=AOB-AOC 写法（结论变量 = 算式）并复算通过', expectDefChk.length === 1 && expectDefChk[0].ok && expectDefChk[0].detail.includes('BOC=60'), JSON.stringify(expectDefChk));
  const expectBadMd = `# 解法一 · 测试\n@meta group=测试 ease=1 answer="60°"\n## 步骤\n### S1 :conclude\n∵ C1\n@focus cond=C1\n∴ ∠BOC = 60°\n@check K1 | let AOB=90; AOC=30; expect BOC=60\n`;
  const expectBadChk = runChecks(parseScript(expectBadMd));
  check('@check 的 expect 左边是未赋值变量且右边只是数字时仍报错（不会把 60 直接当成 BOC）', expectBadChk.length === 1 && !expectBadChk[0].ok, JSON.stringify(expectBadChk));
  const spOne = solvePrompt('angle', allowedKnowledge('2026-12-20', 2020), true, undefined, [{ label: '(1)', text: '唯一一问' }]);
  check('单小问：不出现多小问强制提示', !spOne.includes('必须全部作答'));
}

console.log('\n[13] 图纸/题干证据联动：角与线段亮/暗两态、思路动画关联图纸与条件、图元公式');
{
  const P = (id: string, x: number, y: number) => ({ id, x, y, label: id, source: 'printed' as const });
  const R = (from: string, through: string) => ({ type: 'ray' as const, from, through, source: 'printed' as const });
  const roughIn = {
    points: [P('O', 0.3, 0.7), P('A', 0.82, 0.76), P('B', 0.34, 0.18), P('C', 0.58, 0.52), P('M', 0.5, 0.62)],
    elements: [R('O', 'A'), R('O', 'C'), R('O', 'B'), R('O', 'M'), { type: 'angleArc' as const, at: ['A', 'O', 'B'] as [string, string, string], source: 'printed' as const }, { type: 'angleArc' as const, at: ['A', 'O', 'C'] as [string, string, string], source: 'printed' as const }],
    marks: [{ kind: 'rightAngle' as const, refs: ['AOB'], source: 'printed' as const }, { kind: 'equalArc' as const, refs: ['arc_AOM'], source: 'printed' as const }],
  };
  // 13.1 解析 @ghost 的 fig= / cond= 证据关联字段
  const parsedGhost = parseScript(`# 解法一 · 测试\n@meta group=测试 ease=1 answer="45°"\n## 思路\n@ghost G1 "OC 把 ∠AOB 分成两个角。" fig=ray_OA,ray_OC,arc_AOB cond=C1,C2 arc OA>OC "∠AOC" ; split AOC:2\n## 步骤\n### S1\n∵ C1\n@focus cond=C1\n∴ ∠A=45°\n@check K1 | let a=45; expect a=45\n`);
  const g1 = parsedGhost.ghosts[0];
  check('@ghost 解析 fig= / cond=，且绘图 op 保持原样', !!g1 && g1.fig?.join(',') === 'ray_OA,ray_OC,arc_AOB' && g1.conds?.join(',') === 'C1,C2' && g1.ops.length === 2 && g1.ops[0].startsWith('arc OA>OC') && g1.ops[1].startsWith('split AOC:2'), JSON.stringify(g1));
  check('@ghost 证据字段不触发“未知操作”或“旁白含数字”校验', !parsedGhost.errors.some(e => /ghost/i.test(e.msg)) && parsedGhost.ghosts.length === 1);
  // 13.2 角 → 弧 + 两条边 + 顶点一起高亮；线段 → 端点 + 刻度
  const evArc = expandFigureEvidence(['arc_AOC'], roughIn);
  check('引用角 arc_AOC：高亮角弧本身 + 两条边 ray_OA/ray_OC + 顶点 O 与点 A、C', ['arc_AOC', 'ray_OA', 'ray_OC', 'pt_O', 'pt_A', 'pt_C'].every(id => evArc.has(id)), JSON.stringify([...evArc]));
  const evRight = expandFigureEvidence(['arc_AOB'], roughIn);
  check('引用 ∠AOB：连带高亮该角的直角记号 right_AOB', evRight.has('right_AOB') && evRight.has('arc_AOB') && evRight.has('ray_OA') && evRight.has('ray_OB'), JSON.stringify([...evRight]));
  const segSpec = { points: [P('A', 0.2, 0.5), P('B', 0.8, 0.5), P('M', 0.5, 0.5)], elements: [{ type: 'segment' as const, from: 'A', to: 'B', source: 'printed' as const }, { type: 'segment' as const, from: 'A', to: 'M', source: 'printed' as const }], marks: [{ kind: 'equalTick' as const, refs: ['seg_AM'], source: 'printed' as const }] };
  const evSeg = expandFigureEvidence(['seg_AM'], segSpec);
  check('引用线段 seg_AM：高亮线段本身 + 两端点 + 等长刻度', evSeg.has('seg_AM') && evSeg.has('pt_A') && evSeg.has('pt_M') && [...evSeg].some(x => x.includes('equalTick') || x.includes('tick')), JSON.stringify([...evSeg]));
  // 13.3 当前步骤证据 = @focus fig + ∵ 的 fig: + 本步 @fig 指令目标
  const stepEv = parseScript(`# 解法一 · 测试\n@meta group=测试 ease=1 answer="45°"\n## 步骤\n### S1\n∵ C1,fig:ray_OB | 由图可知\n@focus cond=C1 fig=arc_AOC\n∴ ∠AOC=30°\n### S2\n∵ S1 | 合并\n@focus cond=C1 fig=arc_AOB\n∴ ∠AOB=90°\n@fig arc arc_MON text="∠MON" ; pulse arc_MON\n@check K1 | let a=90; expect a=90\n`).steps;
  const step1Ids = figIdsForStep(stepEv[0], roughIn);
  check('步骤证据：@focus fig=arc_AOC + ∵ 的 fig:ray_OB 一起高亮（角的两边/顶点 + 射线）', ['arc_AOC', 'ray_OA', 'ray_OC', 'ray_OB', 'pt_A', 'pt_C', 'pt_O'].every(id => step1Ids.includes(id)), JSON.stringify(step1Ids));
  const step2Ids = figIdsForStep(stepEv[1], roughIn);
  check('步骤证据：@fig arc arc_MON 的目标也纳入高亮', step2Ids.includes('arc_MON'), JSON.stringify(step2Ids));
  // 13.4 思路动画关联图纸元素（显式 fig= 与自动推断）与题干条件
  const demoG = parseScript(DEMO_MD).ghosts[0];
  const demoGhostFig = ghostFigIds(demoG, DEMO_PROBLEM.figureSpec);
  check('思路卡 G1（显式 fig=）：高亮 ray_OA/OC/OB 与 arc_AOB 的边和顶点', ['ray_OA', 'ray_OC', 'ray_OB', 'arc_AOB', 'pt_A', 'pt_O', 'pt_B'].every(id => demoGhostFig.includes(id)), JSON.stringify(demoGhostFig));
  const demoGhostConds = ghostCondIds(demoG, DEMO_PROBLEM);
  check('思路卡 G1（显式 cond=C1,C2）：关联条件 C1、C2', demoGhostConds.has('C1') && demoGhostConds.has('C2') && demoGhostConds.size === 2, JSON.stringify([...demoGhostConds]));
  const autoGhost = { id: 'G9', caption: 'OM 把 ∠AOC 分成相等的两个角。', ops: ['arc OA>OC "∠AOC"', 'split AOC:2'], line: 1 };
  const autoFig = ghostFigIds(autoGhost, DEMO_PROBLEM.figureSpec);
  check('思路卡（未写 fig=）：从 arc OA>OC 与 split AOC:2 自动推断出角 AOC、OA、OC', ['arc_AOC', 'ray_OA', 'ray_OC'].every(id => autoFig.includes(id)), JSON.stringify(autoFig));
  const autoConds = ghostCondIds(autoGhost, DEMO_PROBLEM);
  check('思路卡（未写 cond=）：按角名 ∠AOC 与关键词“平分”匹配到条件 C3（OM 平分 ∠AOC）', autoConds.has('C3'), JSON.stringify([...autoConds]));
  check('证据标签：arc_AOC → ∠AOC、seg_AB → AB、ray_OA → OA', evidenceLabel('arc_AOC') === '∠AOC' && evidenceLabel('seg_AB') === 'AB' && evidenceLabel('ray_OA') === 'OA');
  // 13.5 从题目文字补图例构型 → 按公式重绘（题干写了 OC 在内部、∠AOB=90°、∠AOC=30°、OM 平分 ∠AOC）
  const text = '如图，∠AOB=90°，射线OC在∠AOB的内部，∠AOC=30°，OM平分∠AOC，求∠BOM的度数。';
  const enriched = enrichFigureLayout(roughIn, text)!;
  const reText = relayoutFigureSpec(enriched)!;
  const posT: Record<string, { x: number; y: number }> = {};
  for (const p of reText.points) posT[p.id] = { x: p.x * 1000, y: p.y * 760 };
  const tAOB = angleDeg(posT.A, posT.O, posT.B), tAOC = angleDeg(posT.A, posT.O, posT.C), tAOM = angleDeg(posT.A, posT.O, posT.M), tMOC = angleDeg(posT.M, posT.O, posT.C);
  check('文字条件自动补构型并重绘：∠AOB=90°、∠AOC=30°、OC 在内、OM 平分 ∠AOC（∠AOM=∠MOC）', Math.abs(tAOB - 90) < 0.5 && Math.abs(tAOC - 30) < 0.5 && Math.abs(tAOM - 15) < 0.5 && Math.abs(tMOC - 15) < 0.5, JSON.stringify({ tAOB, tAOC, tAOM, tMOC }));
  check('构型里自动补上 rayOrders（OC 在内部 → A,C,…）与 bisectors、rightAngles', !!enriched.layout?.rayOrders?.some(r => r.at === 'O' && r.rays[0] === 'A' && r.rays[1] === 'C') && !!enriched.layout?.bisectors?.some(b => b.ray === 'M' && b.at === 'O') && !!enriched.layout?.rightAngles?.some(r => r.join('') === 'AOB'), JSON.stringify(enriched.layout).slice(0, 240));
  // 13.6 线段文字条件：M 是 AB 中点、AB=6cm
  const segPlain = { points: [P('A', 0.2, 0.5), P('B', 0.8, 0.52), P('M', 0.65, 0.56)], elements: [{ type: 'segment' as const, from: 'A', to: 'B', source: 'printed' as const }, { type: 'segment' as const, from: 'A', to: 'M', source: 'printed' as const }] };
  const segRe = relayoutFigureSpec(enrichFigureLayout(segPlain, '点M是AB的中点，AB=6cm，求AM的长。'))!;
  const psT: Record<string, { x: number; y: number }> = {};
  for (const p of segRe.points) psT[p.id] = { x: p.x * 1000, y: p.y * 760 };
  const amT = Math.hypot(psT.M.x - psT.A.x, psT.M.y - psT.A.y), mbT = Math.hypot(psT.B.x - psT.M.x, psT.B.y - psT.M.y);
  check('线段文字条件自动补构型并重绘：A、M、B 共线且 AM=MB', Math.abs(angleDeg(psT.A, psT.M, psT.B) - 180) < 0.5 && Math.abs(amT - mbT) < 0.5 && psT.A.x < psT.M.x && psT.M.x < psT.B.x, JSON.stringify({ amT, mbT }));
  // 13.7 图元公式清单（工程模式可见）
  const formulas = figureFormulaLines(reText);
  check('图元公式：列出顶点射线方向角、相邻夹角、已知角公式与平分线公式', formulas.some(s => s.includes('顶点 O') && s.includes('θ(OA) = 0°') && s.includes('θ(OM) = 15°') && s.includes('θ(OC) = 30°') && s.includes('θ(OB) = 90°')) && formulas.some(s => s.includes('相邻射线夹角') && s.includes('∠AOM = 15°') && s.includes('∠MOC = 15°') && s.includes('∠COB = 60°') && s.includes('∠AOB = 90°')) && formulas.some(s => s.includes('已知角公式') && s.includes('∠AOC = 30°')) && formulas.some(s => s.includes('平分线公式：θ(OM)')), JSON.stringify(formulas).slice(0, 360));
  const segFormulas = figureFormulaLines(segRe);
  check('图元公式：线段列出两端点与长度公式', segFormulas.some(s => s.includes('线段 AB') && s.includes('|AB| = √(')) && segFormulas.some(s => s.includes('已知长度公式：|AB| = 6')), JSON.stringify(segFormulas).slice(0, 240));
  // 13.8 校验器：@ghost 的 fig=/cond= 必须存在
  const badGhostMd = `# 解法一 · 测试\n@meta group=测试 ease=1 answer="45°"\n## 思路\n@ghost G1 "旁白" fig=arc_ZZZ cond=C9 arc OA>OC "∠AOC"\n## 步骤\n### S1\n∵ C1\n@focus cond=C1\n∴ ∠A=45°\n@check K1 | let a=45; expect a=45\n`;
  const badGhost = parseScript(badGhostMd);
  const badV = verifyScript(badGhost, DEMO_PROBLEM, { allowedIds: new Set(allowedKnowledge('2026-12-20', 2020).map(e => e.id)), sceneIds: sceneIdsFor(DEMO_PROBLEM.figureSpec), system: 'angle' });
  check('校验器：@ghost 的 fig=/cond= 引用不存在的图元/条件会报错', badV.issues.some(i => i.code === 'E_GHOST_FIG') && badV.issues.some(i => i.code === 'E_GHOST_COND'), JSON.stringify(badV.issues.map(i => i.code)));
}

console.log('\n[14] 动态多图例防重叠：把运动轨迹（含转到平角）算进占地并拉开图例间距');
{
  const P = (id: string, x: number, y: number) => ({ id, x, y, label: id, source: 'printed' as const });
  const R = (from: string, through: string) => ({ type: 'ray' as const, from, through, source: 'printed' as const });
  // 图1 在左（O/A/B），图2 在右（P/M/N）；动点 C 绕 P 以半径 380 旋转 0..180°（会转到平角，扫到图1 的位置）
  const two = {
    points: [P('O', 0.10, 0.72), P('A', 0.30, 0.72), P('B', 0.16, 0.50), P('P', 0.62, 0.72), P('M', 0.70, 0.25), P('N', 0.92, 0.72)],
    elements: [R('O', 'A'), R('O', 'B'), R('P', 'M'), R('P', 'N')],
    texts: ['图1', '图2'],
  };
  const twoScene = sceneFromSpec(two);
  check('双图例场景：scene.panels 拆成 图1（左）/ 图2（右）', twoScene.panels?.length === 2 && twoScene.panels[0].caption === '图1' && twoScene.panels[1].caption === '图2', JSON.stringify(twoScene.panels?.map(p => p.caption)));
  const motion: MotionSpec = {
    time: { min: 0, max: 1, step: 0.02, unit: 's', line: 1 }, params: {},
    points: [{ id: 'C', x: '620 + 380*cos(180*t)', y: '547 - 380*sin(180*t)', label: 'C', line: 1 }],
    segments: [{ id: 'PC', from: 'P', to: 'C', line: 1 }],
    angles: [{ id: 'NPC', at: 'P', from: 'N', to: 'C', line: 1 }],
  };
  const trail = motionTrail(motion, 72);
  const trailMinX = Math.min(...trail.map(p => p.x)), trailMaxX = Math.max(...trail.map(p => p.x));
  check('运动轨迹采样覆盖整段旋转：从右侧 N 方向转到左侧（平角）', trailMinX < 250 && trailMaxX > 990, JSON.stringify({ trailMinX, trailMaxX, n: trail.length }));
  const { boxes, movingIndex } = expandedPanelBoxes(twoScene.panels!, trail, motion);
  check('运动归属判定：动点 C 绕 P 旋转 → 归属图2（P/M/N 所在图例），且图2占地包含运动轨迹', movingIndex === 1 && boxes[1].x0 <= trailMinX - 100 && boxes[1].x1 >= trailMaxX + 100, JSON.stringify({ movingIndex, b1: boxes[1], trailMinX }));
  const layout = computePanelShifts(twoScene.panels, trail, motion);
  check('原始位置下运动轨迹会压到图1（检测到冲突）', layout.moved && layout.dx[0] === 0 && layout.dx[1] > 200, JSON.stringify({ dx: layout.dx, movingIndex: layout.movingIndex }));
  const movedBoxes = boxes.map((b, i) => ({ x0: b.x0 + layout.dx[i], y0: b.y0 + layout.dy[i], x1: b.x1 + layout.dx[i], y1: b.y1 + layout.dy[i] }));
  check('拉开后图1 与图2 的占地范围（含运动轨迹）互不重叠，且留出明显间距', !boxesOverlap(movedBoxes[0], movedBoxes[1], 0) && movedBoxes[1].x0 - movedBoxes[0].x1 >= 30, JSON.stringify({ b0: movedBoxes[0], b1: movedBoxes[1], gap: movedBoxes[1].x0 - movedBoxes[0].x1 }));
  const sampleAt = (t: number) => { const env = motionEnv(motion, t); return { x: evalFormula(motion.points[0].x, env) + layout.dx[layout.movingIndex], y: evalFormula(motion.points[0].y, env) + layout.dy[layout.movingIndex] }; };
  const straight = sampleAt(1); // t=1 → 180°，平角位置：C 转到 P 左侧
  check('转到平角（t=1）时动点 C 平移后仍在图2 自己的占地范围内，没有进入图1 区域', straight.x >= movedBoxes[1].x0 && straight.x <= movedBoxes[1].x1 && !(straight.x >= movedBoxes[0].x0 && straight.x <= movedBoxes[0].x1), JSON.stringify({ straight, b0: movedBoxes[0], b1: movedBoxes[1] }));
  // 非动态双图：不移动，保持原布局
  const staticLayout = computePanelShifts(twoScene.panels, [], null);
  check('非动态题（没有 motion）：图例间距保持原样，不移动', !staticLayout.moved && staticLayout.dx.every(x => x === 0) && staticLayout.dy.every(y => y === 0));
  // 动态但只有一个图例：无需避让
  const onePanelSpec = { points: [P('O', 0.3, 0.72), P('A', 0.8, 0.72), P('B', 0.3, 0.25)], elements: [R('O', 'A'), R('O', 'B')] };
  const oneScene = sceneFromSpec(onePanelSpec);
  const oneLayout = computePanelShifts(oneScene.panels, trail, motion);
  check('单图例动态题：不触发多图避让，不平移', !oneLayout.moved && oneLayout.dx.length === 0);
  // 工具函数
  const ofPoint = makePanelOfPoint(twoScene.panels);
  check('点归属图例：P 在图2、O 在图1；nearestPanel 能把图外标签归到最近的图例', ofPoint('P') === 1 && ofPoint('O') === 0 && nearestPanel(twoScene.panels, 950, 700) === 1 && nearestPanel(twoScene.panels, 60, 400) === 0);
  // 图名随平移后的图例移动：平移量足够让「图2」的图名也离开图1 占地
  check('图例平移量一致作用于图内点/射线/弧与运动层（同一 dx/dy）', layout.dx[1] === layout.dx[layout.movingIndex] && layout.dy.every(y => y === 0));
}

console.log('\n[15] 依据翻译成角/线段名（不暴露引擎 id）+ 本机数据文件读写数据');
{
  const P = (id: string, x: number, y: number) => ({ id, x, y, label: id, source: 'printed' as const });
  const segSpec = { points: [P('A', 0.2, 0.5), P('B', 0.8, 0.5), P('M', 0.5, 0.5)], elements: [{ type: 'segment' as const, from: 'A', to: 'B', source: 'printed' as const }, { type: 'segment' as const, from: 'A', to: 'M', source: 'printed' as const }, { type: 'segment' as const, from: 'M', to: 'B', source: 'printed' as const }] };
  const g1 = parseScript(DEMO_MD).ghosts[0];
  const chips1 = ghostEvidenceChips(g1, DEMO_PROBLEM.figureSpec);
  check('思路卡依据：角度题翻译成角名（∠AOB/∠AOC/∠COB），不出现 label_/pt_ 等引擎 id 或散点字母', chips1.includes('∠AOB') && chips1.includes('∠AOC') && chips1.includes('∠COB') && chips1.every(t => t.startsWith('∠')) && !chips1.some(t => /label_|pt_|^[A-Z]$/.test(t)), JSON.stringify(chips1));
  const g2 = parseScript(DEMO_MD).ghosts[1];
  const chips2 = ghostEvidenceChips(g2, DEMO_PROBLEM.figureSpec);
  check('思路卡依据（角平分线）：只列出 ∠AOC、∠BOC，不列射线/点/标签', chips2.includes('∠AOC') && chips2.includes('∠BOC') && chips2.every(t => t.startsWith('∠')), JSON.stringify(chips2));
  const segGhost = { id: 'G1', caption: 'AM 与 MB 一样长，合起来是 AB。', ops: ['brace A>B "整段"'], fig: ['seg_AM', 'seg_MB', 'pt_M', 'label_5', 'label_6', 'ray_PM'], line: 1 };
  const chips3 = ghostEvidenceChips(segGhost, segSpec as any);
  check('思路卡依据（线段题）：翻译成线段名 AM、MB、AB，不出现点名/引擎 id', chips3.includes('AM') && chips3.includes('MB') && chips3.includes('AB') && !chips3.some(t => /label_|pt_|^[A-Z]$|ray_/.test(t)), JSON.stringify(chips3));
  const rayOnly = { id: 'G2', caption: '看这两条射线。', ops: [], fig: ['ray_OA', 'ray_OC'], line: 1 };
  check('只给两条共顶点的射线时，翻译成它们夹出的角 ∠AOC', ghostEvidenceChips(rayOnly, DEMO_PROBLEM.figureSpec).join(',') === '∠AOC');
  // 数据文件 payload
  const cfg = { onboarded: true, mode: 'byok' as const, providerId: 'deepseek', apiKey: 'sk-test-secret', baseUrl: 'https://api.deepseek.com/v1', visionModel: 'deepseek-vl', reasoningModel: 'deepseek-chat', sessionOnly: false, freePool: ['seed'], keys: { deepseek: 'sk-test-secret' }, baseUrls: {}, models: {} };
  const hist = [{ id: 'h1', ts: 1, stem: '测试题', system: 'angle' as const, answer: '45°', problem: DEMO_PROBLEM, solutions: [] }];
  const payload = buildDataPayload(cfg, hist);
  check('数据文件内容：包含已填好的 Key、Base URL、模型与历史记录', payload.app === 'math-agent' && payload.cfg.apiKey === 'sk-test-secret' && payload.cfg.reasoningModel === 'deepseek-chat' && payload.cfg.keys?.deepseek === 'sk-test-secret' && payload.history.length === 1 && payload.history[0].stem === '测试题' && typeof payload.savedAt === 'string');
  const roundTrip = parseDataPayload(JSON.stringify(payload));
  check('数据文件解析：往返一致（Key / 模型 / 历史都能读回）', !!roundTrip && roundTrip.cfg.apiKey === 'sk-test-secret' && roundTrip.cfg.baseUrl === 'https://api.deepseek.com/v1' && roundTrip.history.length === 1 && roundTrip.history[0].id === 'h1');
  const sess = buildDataPayload({ ...cfg, sessionOnly: true }, hist);
  check('勾了「仅本次会话保存 Key」：写进数据文件的配置不包含 Key', !('apiKey' in sess.cfg) && Object.keys(sess.cfg.keys ?? {}).length === 0 && sess.cfg.sessionOnly === true);
  check('历史记录只保留最近 50 条', buildDataPayload(cfg, Array.from({ length: 70 }, (_, i) => ({ ...hist[0], id: `h${i}` }))).history.length === 50);
  check('非数据文件 / 坏 JSON 不会被误导入', parseDataPayload('not json') === null && parseDataPayload('[]') === null && parseDataPayload('{"foo":1}') === null && parseDataPayload('{"cfg":{}}') !== null);
  check('兼容没有 app 标记的宽松备份（只有 cfg / history）', !!parseDataPayload(JSON.stringify({ cfg: { apiKey: 'sk-x' }, history: [] })));
  check('Node 环境没有 File System Access API：自动退回本地存档 + 导出/导入备份', supportsFileSystemAccess() === false);
  // 打开数据文件 / 导入备份：本机已有历史记录与 Key 要保留（合并而不是覆盖）
  const hA = { ...hist[0], id: 'local-new', ts: 300, stem: '本机新题' };
  const hB = { ...hist[0], id: 'file-old', ts: 100, stem: '文件里的旧题' };
  const mergedH = mergeHistories([hA, hist[0]], [hB, hist[0]]);
  check('历史记录合并：本机与文件各自独有的题都保留、同 id 去重、按时间从新到旧排序', mergedH.length === 3 && mergedH[0].id === 'local-new' && mergedH[1].id === 'file-old' && mergedH[2].id === 'h1' && new Set(mergedH.map(h => h.id)).size === 3, JSON.stringify(mergedH.map(h => h.id)));
  check('历史记录合并：超过 50 条时只保留最新 50 条', mergeHistories(Array.from({ length: 40 }, (_, i) => ({ ...hist[0], id: `L${i}`, ts: 1000 + i })), Array.from({ length: 40 }, (_, i) => ({ ...hist[0], id: `F${i}`, ts: 2000 + i }))).length === 50);
  check('历史记录合并：文件/备份里没有历史时，本机历史原样保留', mergeHistories([hA, hist[0]], []).length === 2 && mergeHistories([], [hB]).length === 1);
  const localCfg = { ...cfg, apiKey: 'sk-local', keys: { deepseek: 'sk-local', glm: 'sk-glm-local' }, baseUrls: { glm: 'http://local-glm' }, models: { glm: { vision: 'glm-4v', reasoning: 'glm-4' } } };
  const fileCfg = { onboarded: true, mode: 'byok' as const, providerId: 'glm', apiKey: '', keys: { glm: 'sk-glm-file' }, models: { glm: { vision: 'glm-4v-plus', reasoning: 'glm-4-plus' } } };
  const mc = mergeCfgKeepLocal(localCfg, fileCfg);
  check('配置合并：文件里的当前厂商/模型生效，当前厂商 Key 自动补上，本机独有的 Key（deepseek）与各厂商模型不丢', mc.providerId === 'glm' && mc.keys.glm === 'sk-glm-file' && mc.keys.deepseek === 'sk-local' && mc.apiKey === 'sk-glm-file' && mc.models.glm.vision === 'glm-4v-plus', JSON.stringify({ providerId: mc.providerId, keys: mc.keys, apiKey: mc.apiKey }));
}

console.log('\n[16] 逐图重绘计划（多图例「基线点 + 公共顶点射线」按构型精确重排，不沿用估读坐标）');
{
  const planSpec = {
    // 故意给一堆乱七八糟的旧坐标/旧元素：有 figures 时应该完全忽略它们
    points: [{ id: 'X', x: 0.9, y: 0.1, label: 'X', source: 'printed' as const }, { id: 'Y', x: 0.1, y: 0.9, label: 'Y', source: 'printed' as const }],
    elements: [{ type: 'ray' as const, from: 'X', through: 'Y', source: 'printed' as const }],
    layout: {
      angles: [{ at: ['A', 'O', 'N'] as [string, string, string], deg: 90 }, { at: ['A', 'O', 'B'] as [string, string, string], deg: 30 }],
      rightAngles: [['A', 'O', 'N'] as [string, string, string]],
      bisectors: [{ at: 'P', ray: 'S', from: 'R', to: 'T' }],
      figures: [
        { caption: '图1', points: ['P', 'R', 'S', 'T'], vertex: 'P', baseline: ['P'], baselineKind: 'line' as const, rays: ['T', 'S', 'R'] },
        { caption: '图2', points: ['M', 'O', 'N', 'A', 'B'], vertex: 'O', baseline: ['M', 'O', 'N'], baselineKind: 'segment' as const, rays: ['B', 'A'] },
        { caption: '备用图', points: ['M', 'O', 'N'], baseline: ['M', 'O', 'N'], baselineKind: 'segment' as const, rays: [] },
      ],
    },
  };
  const re = relayoutFigureSpec(planSpec as any)!;
  const sc = sceneFromSpec(re);
  check('逐图重绘：忽略旧坐标与旧元素，只保留计划里的三张图（旧点 X/Y 不再出现）', !sc.pos.X && !sc.pos.Y && sc.points.some(p => p.name === 'P') && sc.points.some(p => p.name === 'A'), JSON.stringify(sc.points.map(p => p.name)));
  check('三张图的图名都在：图1 / 图2 / 备用图，且分属三个独立图块', sc.panels?.length === 3 && ['图1', '图2', '备用图'].every(c => sc.panels!.some(p => p.caption === c)), JSON.stringify(sc.panels?.map(p => p.caption)));
  const P_ = sc.pos.P, R_ = sc.pos.R, S_ = sc.pos.S, T_ = sc.pos.T;
  const rayIds = new Set(sc.rays.map(r => r.id));
  check('图1：从 P 出发画了 PR、PS、PT 三条射线，三条都在基线上方（y 小于 P），右到左顺序 T/S/R', ['ray_PT', 'ray_PS', 'ray_PR'].every(id => rayIds.has(id)) && R_.y < P_.y && S_.y < P_.y && T_.y < P_.y && T_.x > S_.x && S_.x > R_.x, JSON.stringify({ P: P_, R: R_, S: S_, T: T_ }));
  check('图1：基线是一条穿过 P 的水平直线（有 line 元素），PS 平分 ∠RPT（∠RPS=∠SPT）', sc.rays.some(r => r.type === 'line') && Math.abs(angleDeg(R_, P_, S_) - angleDeg(S_, P_, T_)) < 0.5 && angleDeg(R_, P_, T_) > 100, JSON.stringify({ RPS: angleDeg(R_, P_, S_), SPT: angleDeg(S_, P_, T_) }));
  const M_ = sc.pos.M, O_ = sc.pos.O, N_ = sc.pos.N, A_ = sc.pos.A, B_ = sc.pos.B;
  check('图2：M、O、N 在同一水平线上且 M 在左、N 在右；O 是射线顶点', Math.abs(M_.y - O_.y) < 1e-6 && Math.abs(O_.y - N_.y) < 1e-6 && M_.x < O_.x && O_.x < N_.x, JSON.stringify({ M: M_, O: O_, N: N_ }));
  check('图2：∠AON=90°、∠AOB=30°，OA 竖直向上、OB 在 OA 右侧（约 60°），自动带上直角记号', Math.abs(angleDeg(A_, O_, N_) - 90) < 0.5 && Math.abs(angleDeg(A_, O_, B_) - 30) < 0.5 && Math.abs(A_.x - O_.x) < 0.5 && A_.y < O_.y && B_.x > O_.x && B_.y < O_.y, JSON.stringify({ AON: angleDeg(A_, O_, N_), AOB: angleDeg(A_, O_, B_), A: A_, B: B_ }));
  check('图2：只画了图上有的射线 OB、OA（不画文字里提到的动射线 OC/OD）', sc.rays.filter(r => r.type === 'ray' && (r.from === 'O')).map(r => r.id).sort().join(',') === 'ray_OA,ray_OB');
  const dup = sc.points.filter(p => p.label === 'M' || p.label === 'O' || p.label === 'N');
  check('备用图与图2重名点（M/O/N）：用唯一内部 id 区分，标签仍显示 M/O/N；备用图只有一条基线段、没有射线', dup.length === 6 && ['M_2', 'O_2', 'N_2'].every(id => !!sc.pos[id]) && sc.rays.filter(r => r.type === 'ray' && (r.from === 'O_2')).length === 0 && sc.rays.some(r => r.type === 'segment' && r.from === 'M_2' && r.to === 'N_2'), JSON.stringify({ dup: sc.points.filter(p => ['M', 'O', 'N'].includes(p.label || '')).map(p => p.name) }));
  // 三张图在水平方向互不重叠
  const panels = sc.panels!;
  check('三张图各占独立槽位、水平方向互不重叠（图块间距 ≥ 20）', panels.length === 3 && panels[0].x1 + 20 <= panels[1].x0 && panels[1].x1 + 20 <= panels[2].x0, JSON.stringify(panels.map(p => [Math.round(p.x0), Math.round(p.x1)])));
  const labels = re.texts!.filter(t => typeof t !== 'string').map(t => (t as any).text);
  check('字母标签与图名重新摆放：R/S/T/A/B/图1/图2/备用图 都有', ['R', 'S', 'T', 'A', 'B', '图1', '图2', '备用图'].every(x => labels.includes(x)), JSON.stringify(labels));
}

console.log('\n[17] 数轴系统（三要素/公式点/距离）与翻页实时动画（@anim / @ghost t=）');
{
  const nlMd = `# 解法一 · 数轴动点
@meta group=数轴 ease=1 answer="3"
## 数轴
@axis min=-5 max=5 origin=0 step=1 unit=1
@time 0..4 step=0.05 unit=s
@param v=2
@point A at=-3 label="A"
@point B at=2 label="B"
@point P at="-3 + v*t" label="P"
@seg A,P
## 步骤
### S1 :conclude
∵ C1 | 点 P 从 A 出发以每秒 2 个单位向右运动
@focus cond=C1
@anim t=3
∴ 当 t = 3 时，点 P 表示的数是 -3 + 2×3 = 3。
@check K1 | let a=-3; v=2; t=3; expect a+v*t=3
`;
  const nlScript = parseScript(nlMd);
  const nl = nlScript.numberLine;
  check('解析 ## 数轴：@axis（原点/正方向/单位长度）、@time、@param、@point 静态与动点公式、@seg', !!nl && nl.axis.min === -5 && nl.axis.max === 5 && nl.axis.origin === 0 && nl.axis.step === 1 && nl.axis.unit === 1 && nl.time?.max === 4 && nl.params.v === '2' && nl.points.length === 3 && nl.points.find(p => p.id === 'P')?.at === '-3 + v*t' && nl.segments.length === 1 && nl.segments[0].from === 'A' && nl.segments[0].to === 'P', JSON.stringify(nl).slice(0, 300));
  check('解析 @anim t=3：记在该步的 animT', nlScript.steps[0].animT === 3 && nlScript.meta.answer === '3');
  const nlV = verifyScript(nlScript, { ...DEMO_PROBLEM, system: 'numberline', figureSpec: null, hasFigure: false }, { allowedIds: new Set(allowedKnowledge('2026-12-20', 2020).map(e => e.id)), sceneIds: new Set(), system: 'numberline' });
  check('数轴系统校验通过：点公式可代入求值、@seg 引用存在、@anim 在时间范围内', nlV.ok, nlV.issues.map(i => i.msg).join(' | '));
  check('数轴动点公式求值：t=0→-3，t=1→-1，t=3→3（实时渲染用的就是同一公式）', [-3, -1, 3].every((exp, i) => { const t = [0, 1, 3][i]; const env = motionEnv({ time: nl!.time!, params: nl!.params, points: [], segments: [], angles: [] }, t); return Math.abs(evalFormula('-3 + v*t', env) - exp) < 1e-9; }));
  const badNl = parseScript(nlMd.replace('@point P at="-3 + v*t" label="P"', '@point P at="-3 + q*t" label="P"'));
  const badNlV = verifyScript(badNl, { ...DEMO_PROBLEM, system: 'numberline', figureSpec: null, hasFigure: false }, { allowedIds: new Set(allowedKnowledge('2026-12-20', 2020).map(e => e.id)), sceneIds: new Set(), system: 'numberline' });
  check('数轴公式写错（未知变量 q）→ E_NL_BAD 校验失败', badNlV.issues.some(i => i.code === 'E_NL_BAD'), JSON.stringify(badNlV.issues.map(i => i.code)));
  const badAnim = parseScript(nlMd.replace('@anim t=3', '@anim t=9'));
  const badAnimV = verifyScript(badAnim, { ...DEMO_PROBLEM, system: 'numberline', figureSpec: null, hasFigure: false }, { allowedIds: new Set(allowedKnowledge('2026-12-20', 2020).map(e => e.id)), sceneIds: new Set(), system: 'numberline' });
  check('@anim t=9 超出 @time 0..4 → E_ANIM_BAD 校验失败', badAnimV.issues.some(i => i.code === 'E_ANIM_BAD'), JSON.stringify(badAnimV.issues.map(i => i.code)));
  const nlFig = parseScript(nlMd.replace('@check K1 | let a=-3; v=2; t=3; expect a+v*t=3', '@fig arc arc_AOB text="∠AOB"\n@check K1 | let a=-3; v=2; t=3; expect a+v*t=3'));
  const nlFigV = verifyScript(nlFig, { ...DEMO_PROBLEM, system: 'numberline', figureSpec: null, hasFigure: false }, { allowedIds: new Set(allowedKnowledge('2026-12-20', 2020).map(e => e.id)), sceneIds: new Set(), system: 'numberline' });
  check('数轴系统禁止角度线段那套 @fig → E_SYSTEM_FORBIDDEN_TOOL', nlFigV.issues.some(i => i.code === 'E_SYSTEM_FORBIDDEN_TOOL'), JSON.stringify(nlFigV.issues.map(i => i.code)));
  // 动态题思路卡时刻 t= 与步骤 @anim t=
  const motionScript = parseScript(DEMO_MOTION_MD);
  check('动态示例：@ghost G1 带 t=8，步骤带 @anim t=8', motionScript.ghosts[0]?.t === 8 && motionScript.steps[0]?.animT === 8 && motionScript.steps[1]?.animT === 8, JSON.stringify({ gt: motionScript.ghosts[0]?.t, a1: motionScript.steps[0]?.animT, a2: motionScript.steps[1]?.animT }));
  const animOut = parseScript(DEMO_MOTION_MD.replace('@anim t=8', '@anim t=99'));
  const animOutV = verifyScript(animOut, DEMO_MOTION_PROBLEM, { allowedIds: new Set(allowedKnowledge('2026-12-20', 2020).map(e => e.id)), sceneIds: sceneIdsFor(DEMO_MOTION_PROBLEM.figureSpec), system: 'angle' });
  check('动态示例 @anim t=99 超出 0..12 → E_ANIM_BAD', animOutV.issues.some(i => i.code === 'E_ANIM_BAD') && motionScript.ghosts[0]?.t === 8);
  const split3 = parseScript(DEMO_MOTION_MD.replace('arc OA>OC "∠AOC" ; move A->C "t 秒"', 'arc OA>OC "∠AOC" ; split AOB:3'));
  check('思路动画支持 split AOB:3（三条等分虚线）', split3.ghosts[0]?.ops.some(o => o.startsWith('split AOB:3')));
  // 动态示例（数轴系统）：数轴上的“半生线段”4 个解法
  const nlIds = new Set(allowedKnowledge('2026-12-22', 2020).map(e => e.id));
  const demoSols = [DEMO_NL_MD_1, DEMO_NL_MD_2, DEMO_NL_MD_3, DEMO_NL_MD_4].map(md => parseScript(md));
  const demoSolVerify = demoSols.map(sc => verifyScript(sc, DEMO_NL_PROBLEM, { allowedIds: nlIds, sceneIds: new Set(), system: 'numberline' }));
  check('动态示例（数轴半生线段）：问题路由为数轴系统，4 个解法（第(1)问 / (2)① / (2)② m=4 / m=16）全部通过本地校验', DEMO_NL_PROBLEM.system === 'numberline' && demoSolVerify.every(v => v.ok), demoSolVerify.map((v, i) => `S${i + 1}:` + v.issues.filter(x => x.level === 'error').map(x => x.msg).join(';')).join(' | '));
  const sc2 = demoSols[1], sc3 = demoSols[2], sc4 = demoSols[3];
  check('动态示例 (2)①：数轴上 A=-6/O=0/B=12/P=t/Q=12-2t，时间 0..4，思路卡 t=1、2，步骤带 @anim t=2', sc2.numberLine?.axis.min === -8 && sc2.numberLine?.axis.max === 14 && sc2.numberLine?.time?.max === 4 && sc2.ghosts.map(g => g.t).join(',') === '1,2' && sc2.steps.every(s => s.animT === 2), JSON.stringify({ gt: sc2.ghosts.map(g => g.t), anim: sc2.steps.map(s => s.animT) }));
  const evalAt = (sc: ParsedScript, t: number) => {
    const nl = sc.numberLine!; const env = motionEnv({ time: nl.time!, params: nl.params, points: [], segments: [], angles: [] }, t);
    return Object.fromEntries(nl.points.map(p => [p.id, Math.round(evalFormula(p.at, env) * 100) / 100]));
  };
  const v2 = evalAt(sc2, 2), v3 = evalAt(sc3, 2), v4 = evalAt(sc4, 1);
  check('动态示例动画数值：t=2 时 P=2、Q=8（PQ=6，½(AP+BQ)=½(8+4)=6）', v2.P === 2 && v2.Q === 8 && v2.A === -6 && v2.B === 12, JSON.stringify(v2));
  check('动态示例 (2)② m=4、t=2：A=-14、B=20、P=2、Q=8、R=-6（AP=16、BQ=12、RQ=14=½(16+12)）', v3.A === -14 && v3.B === 20 && v3.P === 2 && v3.Q === 8 && v3.R === -6, JSON.stringify(v3));
  check('动态示例 (2)② m=16、t=1：A=-22、B=28、P=1、Q=10、R=-10.5（AP=23、BQ=18、RQ=20.5=½(23+18)）', v4.A === -22 && v4.B === 28 && v4.P === 1 && v4.Q === 10 && v4.R === -10.5, JSON.stringify(v4));
  check('动态示例 (2)② 两解法的思路卡都带关键时刻 t（m=4: 1,2,2；m=16: 0.5,1）', sc3.ghosts.map(g => g.t).join(',') === '1,2,2' && sc4.ghosts.map(g => g.t).join(',') === '0.5,1' && sc3.steps.every(s => s.animT === 2) && sc4.steps.every(s => s.animT === 1));
  // 新定义题：题首先展示『读懂定义』（图 + 文字把新公式讲清楚），再看懂做小问
  const spDef = solvePrompt('numberline', allowedKnowledge('2026-12-22', 2020), false, undefined, [{ label: '(1)', text: '第(1)问' }], true);
  check('动态示例自带『读懂定义』：名称“半生线段”、公式 MN = ½(AB + CD)、3 条拆解 + 关键词 + 最小例子（AB=6、CD=12 → 9）', DEMO_NL_PROBLEM.definition?.term === '半生线段' && DEMO_NL_PROBLEM.definition?.formula === 'MN = ½(AB + CD)' && DEMO_NL_PROBLEM.definition?.lines.length === 3 && (DEMO_NL_PROBLEM.definition?.keywords?.length ?? 0) >= 2 && !!DEMO_NL_PROBLEM.definition?.example?.includes('9'), JSON.stringify(DEMO_NL_PROBLEM.definition).slice(0, 300));
  const detHalf = detectDefinition({ stem: '', conditions: [{ id: 'C1', text: '定义：若线段AB与线段CD上分别存在一点M，N，使得MN=½(AB+CD)，则称线段MN是线段AB与线段CD的一条“半生线段”', kind: 'given' }] });
  check('自动识别新定义（半生线段）：提取名称、公式 MN = ½(AB+CD)、½(和) 型拆解、最小例子', detHalf?.term === '半生线段' && detHalf?.kind === 'half-sum' && detHalf?.lhs === 'MN' && detHalf?.seg1 === 'AB' && detHalf?.seg2 === 'CD' && detHalf?.condId === 'C1' && !!detHalf?.lines.some(l => l.includes('½(AB+CD)')) && !!detHalf?.example?.includes('AB=6、CD=12'), JSON.stringify(detHalf).slice(0, 320));
  const detAngle = detectDefinition({ stem: '给出如下定义：若射线 OM 在 ∠AOB 内部，且 ∠AOM=½∠AOB，则称射线 OM 是 ∠AOB 的“半角线”。', conditions: [] });
  check('自动识别新定义（半角型）：∠AOM=½∠AOB → kind=half-angle、名称“半角线”', detAngle?.term === '半角线' && detAngle?.kind === 'half-angle' && detAngle?.lhs === '∠AOM' && detAngle?.seg1 === '∠AOB', JSON.stringify(detAngle).slice(0, 300));
  const detGen = buildDefinition('定义：若 PA=2PB，则称点 P 为线段 AB 的“双倍点”。', { condId: 'C1' });
  check('自动识别一般等量关系定义：PA=2PB → kind=generic，文字拆解里写出公式两边', detGen.kind === 'generic' && detGen.formula === 'PA = 2PB' && detGen.term === '双倍点' && !!detGen.lines.some(l => l.includes('PA') && l.includes('2PB')), JSON.stringify(detGen).slice(0, 300));
  check('不含新定义的普通题（解方程）不生成读懂定义页', detectDefinition({ stem: '解方程 2x+1=5', conditions: [] }) === null);
  const detFromStem = detectDefinition({ stem: '对于数轴上的两条线段 AB，CD，给出如下定义：若线段 AB 与线段 CD 上分别存在一点 M，N，使得 MN=½(AB+CD)，则称线段 MN 是线段 AB 与线段 CD 的一条“半生线段”。\n(1) …', conditions: [] });
  check('定义只出现在题干（条件里漏掉）时也能从题干句子里识别', detFromStem?.term === '半生线段' && detFromStem?.kind === 'half-sum' && detFromStem?.seg1 === 'AB' && detFromStem?.seg2 === 'CD');
  check('新定义题 prompt：要求每个小问 S1 先把定义公式翻译成本问的关系，且禁止“没有思路/无法求解”', spDef.includes('新定义题 · 必读') && spDef.includes('第一个步骤（S1）') && spDef.includes('没有思路') && spDef.includes('读懂定义'));
  const spPlain = solvePrompt('angle', allowedKnowledge('2026-12-22', 2020), true, undefined, [{ label: '(1)', text: '唯一一问' }]);
  check('普通题 prompt 不带新定义段，也禁止“没有思路”等放弃性文字', !spPlain.includes('新定义题 · 必读') && spPlain.includes('没有思路'));
  const giveUpV = verifyScript(parseScript(DEMO_NL_MD_2.replace('∴ 当 t=2 秒时', '∴ 没有思路，当 t=2 秒时')), DEMO_NL_PROBLEM, { allowedIds: nlIds, sceneIds: new Set(), system: 'numberline' });
  check('解法里出现“没有思路”→ E_GIVE_UP 校验失败（触发自动修复）', giveUpV.issues.some(i => i.code === 'E_GIVE_UP'), JSON.stringify(giveUpV.issues.map(i => i.code)));
  check('动态示例每个小问的第一步都先重述定义公式（4 个解法首步均含 ½ 与“半生线段”）', demoSols.every(sc => { const t = [...sc.steps[0].reasons.map(r => r.text), ...sc.steps[0].conclusions.map(c => c.text)].join(' '); return /½/.test(t) && /半生线段/.test(t); }), demoSols.map(sc => sc.steps[0].reasons[0]?.text).join(' | '));
}

console.log(`\n结果：${pass} 通过，${fail} 失败`);
if (fail) process.exit(1);
