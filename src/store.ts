import type { AppConfig, OCRResult, Problem, SystemKind } from './contracts';
import providersJson from './data/providers.json';

export const PROVIDERS = providersJson.providers as unknown as import('./contracts').ProviderDef[];
export const FREE_QUOTA = providersJson.freeQuota;

const LS_CFG = 'mathagent.cfg.v1';
const LS_PROGRESS = 'mathagent.progress.v1';
const LS_USAGE = 'mathagent.usage.v1';
const LS_HISTORY = 'mathagent.history.v1';
const SS_KEYS = 'mathagent.sessionkeys.v1';

export const DEFAULT_CFG: AppConfig = {
  onboarded: false, mode: 'byok', providerId: 'seed', apiKey: '', baseUrl: '',
  visionModel: '', reasoningModel: '', sessionOnly: false, engineering: false, uiScale: 1,
  freePool: FREE_QUOTA.pool, keys: {}, baseUrls: {}, models: {},
};

export interface ProgressCfg { enrollYear: number; dateOverride: string; geometryAllLearned: boolean; }
export const DEFAULT_PROGRESS: ProgressCfg = { enrollYear: 2020, dateOverride: '', geometryAllLearned: false };

export interface UsageCfg { input: number; output: number; calls: number; byProvider: Record<string, { input: number; output: number; calls: number }>; }
export const DEFAULT_USAGE: UsageCfg = { input: 0, output: 0, calls: 0, byProvider: {} };

export interface HistoryItem {
  id: string; ts: number; stem: string; system: SystemKind; answer: string;
  problem: Problem; solutions: Array<{ name: string; group: string; ease: number; easeNote: string; caseName: string; answer: string; md: string }>;
}

function read<T>(key: string, fallback: T): T {
  try { const s = localStorage.getItem(key); return s ? { ...fallback, ...JSON.parse(s) } : fallback; } catch { return fallback; }
}

export function loadCfg(): AppConfig {
  const cfg = read<AppConfig>(LS_CFG, DEFAULT_CFG);
  cfg.freePool = cfg.freePool?.length ? cfg.freePool : FREE_QUOTA.pool;
  cfg.keys = cfg.keys ?? {}; cfg.baseUrls = cfg.baseUrls ?? {}; cfg.models = cfg.models ?? {};
  try {
    const sk = sessionStorage.getItem(SS_KEYS);
    if (sk) {
      const parsed = JSON.parse(sk) as { keys?: Record<string, string>; apiKey?: string };
      cfg.keys = { ...cfg.keys, ...(parsed.keys ?? {}) };
      if (parsed.apiKey) cfg.apiKey = parsed.apiKey;
    }
  } catch { /* ignore */ }
  return cfg;
}

export function saveCfg(cfg: AppConfig) {
  try {
    const toStore: AppConfig = { ...cfg };
    if (cfg.sessionOnly) {
      // 仅本次会话：Key 不进 localStorage，只放 sessionStorage
      sessionStorage.setItem(SS_KEYS, JSON.stringify({ keys: cfg.keys, apiKey: cfg.mode === 'byok' ? cfg.apiKey : '' }));
      toStore.apiKey = '';
      toStore.keys = {};
    } else {
      sessionStorage.removeItem(SS_KEYS);
    }
    localStorage.setItem(LS_CFG, JSON.stringify(toStore));
  } catch { /* quota */ }
}

export function loadProgress(): ProgressCfg { return read(LS_PROGRESS, DEFAULT_PROGRESS); }
export function saveProgress(p: ProgressCfg) { try { localStorage.setItem(LS_PROGRESS, JSON.stringify(p)); } catch { /* */ } }
export function loadUsage(): UsageCfg { return read(LS_USAGE, DEFAULT_USAGE); }
export function saveUsage(u: UsageCfg) { try { localStorage.setItem(LS_USAGE, JSON.stringify(u)); } catch { /* */ } }
export function bumpUsage(u: UsageCfg, providerId: string, input = 0, output = 0): UsageCfg {
  const b = u.byProvider[providerId] ?? { input: 0, output: 0, calls: 0 };
  const next: UsageCfg = {
    input: u.input + input, output: u.output + output, calls: u.calls + 1,
    byProvider: { ...u.byProvider, [providerId]: { input: b.input + input, output: b.output + output, calls: b.calls + 1 } },
  };
  saveUsage(next);
  return next;
}

export function loadHistory(): HistoryItem[] {
  try { const s = localStorage.getItem(LS_HISTORY); return s ? JSON.parse(s) : []; } catch { return []; }
}
export function pushHistory(item: HistoryItem): HistoryItem[] {
  const list = [item, ...loadHistory().filter(h => h.id !== item.id)].slice(0, 50);
  try { localStorage.setItem(LS_HISTORY, JSON.stringify(list)); } catch { /* quota */ }
  return list;
}
export function saveHistory(list: HistoryItem[]) { try { localStorage.setItem(LS_HISTORY, JSON.stringify(list.slice(0, 50))); } catch { /* quota */ } }
export function clearHistory() { try { localStorage.removeItem(LS_HISTORY); } catch { /* */ } }

export function todayStr(p: ProgressCfg): string {
  if (p.dateOverride && /^\d{4}-\d{2}-\d{2}$/.test(p.dateOverride)) return p.dateOverride;
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---------------- 示例（不调用 AI 也能看播放效果） ----------------
export const DEMO_OCR: OCRResult = {
  stem: '如图所示，已知 ∠AOB = 90°，OC 在 ∠AOB 的内部，OM 平分 ∠AOC，ON 平分 ∠BOC，求 ∠MON 的度数。',
  conditions: [
    { id: 'C1', text: '∠AOB = 90°', quote: '∠AOB = 90°', kind: 'given', source: 'text' },
    { id: 'C2', text: 'OC 在 ∠AOB 的内部', quote: 'OC 在 ∠AOB 的内部', kind: 'given', source: 'text' },
    { id: 'C3', text: 'OM 平分 ∠AOC', quote: 'OM 平分 ∠AOC', kind: 'given', source: 'text' },
    { id: 'C4', text: 'ON 平分 ∠BOC', quote: 'ON 平分 ∠BOC', kind: 'given', source: 'text' },
    { id: 'C5', text: '求 ∠MON 的度数', quote: '求 ∠MON 的度数', kind: 'ask', source: 'text' },
  ],
  subQuestions: [{ id: 'Q1', label: '', text: '求∠MON的度数', quote: '求∠MON的度数' }],
  hasFigureInPhoto: true, figureMention: '如图所示',
  figureSpec: {
    canvas: { width: 640, height: 480 },
    points: [
      // 精确几何坐标：O=(300,600)，OA 沿 0°、OB 沿 90°、OC 沿 52°、OM 平分 ∠AOC（26°）、ON 平分 ∠BOC（71°）
      // （按画布 1000×760 的比例换算回 0..1，保证屏幕上的角与平分线比例精确）
      { id: 'O', x: 0.30, y: 600 / 760, label: 'O', source: 'printed', confidence: 0.98 },
      { id: 'A', x: 0.88, y: 600 / 760, label: 'A', source: 'printed', confidence: 0.98 },
      { id: 'B', x: 0.30, y: 100 / 760, label: 'B', source: 'printed', confidence: 0.98 },
      { id: 'C', x: (300 + 480 * Math.cos(52 * Math.PI / 180)) / 1000, y: (600 - 480 * Math.sin(52 * Math.PI / 180)) / 760, label: 'C', source: 'printed', confidence: 0.96 },
      { id: 'M', x: (300 + 470 * Math.cos(26 * Math.PI / 180)) / 1000, y: (600 - 470 * Math.sin(26 * Math.PI / 180)) / 760, label: 'M', source: 'printed', confidence: 0.94 },
      { id: 'N', x: (300 + 450 * Math.cos(71 * Math.PI / 180)) / 1000, y: (600 - 450 * Math.sin(71 * Math.PI / 180)) / 760, label: 'N', source: 'printed', confidence: 0.94 },
    ],
    elements: [
      { type: 'ray', from: 'O', through: 'A', source: 'printed', confidence: 0.98 },
      { type: 'ray', from: 'O', through: 'B', source: 'printed', confidence: 0.98 },
      { type: 'ray', from: 'O', through: 'C', source: 'printed', confidence: 0.97 },
      { type: 'ray', from: 'O', through: 'M', source: 'printed', confidence: 0.95 },
      { type: 'ray', from: 'O', through: 'N', source: 'printed', confidence: 0.95 },
      { type: 'angleArc', at: ['A', 'O', 'C'], marks: 1, source: 'printed', confidence: 0.9 },
      { type: 'angleArc', at: ['C', 'O', 'B'], marks: 1, source: 'printed', confidence: 0.9 },
    ],
    marks: [{ kind: 'rightAngle', refs: ['AOB'], source: 'printed', confidence: 0.96 }],
    texts: ['A', 'B', 'C', 'M', 'N', 'O'],
    ignoredInk: [
      { kind: 'circle', description: '蓝笔圈出的 ∠BOC（手写涂画）', possiblyCondition: false },
      { kind: 'handwrittenText', description: '图右侧随手写的草稿数字（手写涂画）', possiblyCondition: false },
    ],
    figureLegibility: 'readable',
  },
  imageQuality: { blur: 'clear', legibility: 'readable', reasons: [], missingParts: [] },
  figureLegibility: 'readable',
  subject: 'math', isMathProblem: true, subjectConfidence: 0.98,
  subjectEvidence: ['∠', '角平分线', '求度数'], subjectReason: '几何角度计算题，要求用数学知识求角度。',
  uncertainties: [],
};

// 动态演示（动角）：射线 OC 从 OA 出发以每秒 6° 绕 O 逆时针旋转；所有动着的东西在 ## 运动 里用公式表示
export const DEMO_MOTION_OCR: OCRResult = {
  stem: '如图，∠AOB = 90°，射线 OC 从 OA 出发，绕点 O 按逆时针方向以每秒 6° 的速度旋转（0 ≤ t ≤ 12）。当 t = 8 时，求 ∠AOC 的度数。',
  conditions: [
    { id: 'C1', text: '∠AOB = 90°', quote: '∠AOB = 90°', kind: 'given', source: 'text' },
    { id: 'C2', text: '射线 OC 从 OA 出发，绕点 O 按逆时针方向以每秒 6° 的速度旋转', quote: '射线 OC 从 OA 出发，绕点 O 按逆时针方向以每秒 6° 的速度旋转', kind: 'given', source: 'text' },
    { id: 'C3', text: '当 t = 8 时，求 ∠AOC 的度数', quote: '当 t = 8 时，求 ∠AOC 的度数', kind: 'ask', source: 'text' },
  ],
  subQuestions: [{ id: 'Q1', label: '', text: '当 t = 8 时，求 ∠AOC 的度数', quote: '当 t = 8 时，求 ∠AOC 的度数' }],
  hasFigureInPhoto: true, figureMention: '如图',
  figureSpec: {
    canvas: { width: 1000, height: 760 },
    points: [
      { id: 'O', x: 0.30, y: 600 / 760, label: 'O', source: 'printed', confidence: 0.98 },
      { id: 'A', x: 0.86, y: 600 / 760, label: 'A', source: 'printed', confidence: 0.98 },
      { id: 'B', x: 0.30, y: 100 / 760, label: 'B', source: 'printed', confidence: 0.98 },
    ],
    elements: [
      { type: 'ray', from: 'O', through: 'A', source: 'printed', confidence: 0.98 },
      { type: 'ray', from: 'O', through: 'B', source: 'printed', confidence: 0.98 },
    ],
    marks: [{ kind: 'rightAngle', refs: ['AOB'], source: 'printed', confidence: 0.96 }],
    texts: ['A', 'B', 'O'],
    ignoredInk: [],
    figureLegibility: 'readable',
  },
  imageQuality: { blur: 'clear', legibility: 'readable', reasons: [], missingParts: [] },
  figureLegibility: 'readable',
  subject: 'math', isMathProblem: true, subjectConfidence: 0.98,
  subjectEvidence: ['∠', '旋转', '每秒 6°'], subjectReason: '角度与旋转的动态问题，要求用已学知识求角的度数。',
  uncertainties: [],
};

export const DEMO_MOTION_MD = `# 解法一 · 动角公式
@meta group=动角公式 ease=1 easeNote="用 t 表示 ∠AOC，再代入 t = 8" knowledge=K_ANGLE,K_ANGLE_ADD,K_ALGEBRA_EXPR case=- answer="∠AOC=48°"

## 思路
@ghost G1 "OC 从 OA 出发，每秒转过的角度一样；要求的是它转 t 秒后与 OA 的夹角。" fig=ray_OA,ray_OB,ray_OC,arc_AOC cond=C2 t=8 arc OA>OC "∠AOC" ; move A->C "t 秒"

## 运动
@time 0..12 step=0.05 unit=s
@param v=6
@move point C x="300 + 420*cos(v*t)" y="600 - 420*sin(v*t)" label="C"
@move segment OC from="O" to="C"
@move angle AOC at="O" from="A" to="C"

## 步骤
### S1 :recall
∵ C2 | 转过的角度 = 每秒转过的度数 × 时间
@focus cond=C2
@anim t=8
∴ 设运动时间为 $t$ 秒，则 $∠AOC = 6t°$（$0 ≤ t ≤ 12$）。
@check K1 | let v=6; t=8; expect v*t=48

### S2 :conclude
∵ S1 | 把 t = 8 代入公式
@focus cond=C3
@anim t=8
∴ $∠AOC = 6 × 8 = 48°$。当 $t = 8$ 时，$∠AOC$ 的度数是 $48°$。
@check K2 | let v=6; t=8; expect v*t=48
`;

export const DEMO_MOTION_PROBLEM: Problem = {
  stem: DEMO_MOTION_OCR.stem,
  conditions: DEMO_MOTION_OCR.conditions!.map(c => ({ ...c, kind: c.kind as 'given' | 'ask' })),
  subQuestions: [{ id: 'Q1', label: '', text: '当 t = 8 时，求 ∠AOC 的度数', quote: '当 t = 8 时，求 ∠AOC 的度数', figureMode: 'fromProblem', usesGivenFigure: true }],
  system: 'angle', hasFigure: true, figureSpec: DEMO_MOTION_OCR.figureSpec,
  figureMode: 'fromProblem', knowledge: ['K_ANGLE', 'K_ANGLE_ADD', 'K_ALGEBRA_EXPR'],
};

export const DEMO_MD = `# 解法一 · 整体法
@meta group=整体法 ease=1 easeNote="不设未知数，把 ∠MOC 与 ∠CON 合起来看" knowledge=K_ANGLE_BISECTOR,K_ANGLE_ADD,M_DOUBLE_BISECTOR case=- answer="∠MON=45°"

## 思路
@ghost G1 "∠AOC 和 ∠BOC 拼成 ∠AOB，要求的是 ∠MON。" fig=ray_OA,ray_OC,ray_OB,arc_AOB cond=C1,C2 arc OA>OC "∠AOC" ; arc OC>OB "∠BOC" ; arc OA>OB "∠AOB"
@ghost G2 "OM 把 ∠AOC 分成相等的两个角，ON 把 ∠BOC 分成相等的两个角。" fig=ray_OM,ray_ON,arc_AOC,arc_BOC cond=C3,C4 split AOC:2 ; split BOC:2
@ghost G3 "∠MON 正好是 ∠MOC 与 ∠CON 的和。" fig=ray_OM,ray_ON,arc_MON cond=C3,C4 arc OM>ON "∠MON"

## 步骤
### S1 :recall
∵ C1,C2
@focus cond=C1,C2 fig=ray_OA,ray_OB,ray_OC,right_AOB
∴ 已知 ∠AOB = $90°$，射线 OC 在 ∠AOB 的内部，把 ∠AOB 分成 ∠AOC 和 ∠BOC 两部分，所以 $∠AOC + ∠BOC = ∠AOB = 90°$。
@check K0 | let AOB=90; expect AOB=90

### S2
∵ C3 | 角平分线的定义
@focus cond=C3 fig=ray_OM,arc_AOC
∴ 因为 OM 平分 ∠AOC，所以 $∠MOC = \\frac{1}{2}∠AOC$。

### S3
∵ C4 | 角平分线的定义
@focus cond=C4 fig=ray_ON,arc_BOC
∴ 因为 ON 平分 ∠BOC，所以 $∠CON = \\frac{1}{2}∠BOC$。

### S4
∵ S2,S3,K_ANGLE_ADD | 把 ∠MOC 与 ∠CON 加起来
@focus cond=C3,C4 fig=ray_OM,ray_ON,arc_MON
∴ $∠MON = ∠MOC + ∠CON = \\frac{1}{2}∠AOC + \\frac{1}{2}∠BOC = \\frac{1}{2}(∠AOC + ∠BOC)$。
@fig arc arc_MON text="∠MON" marks=1 tone=derived

### S5 :conclude
∵ S1,S4 | 代入 ∠AOB = 90°
@focus cond=C1 fig=arc_MON
∴ $∠MON = \\frac{1}{2} × 90° = 45°$。所以 ∠MON 的度数是 45°。
@check K1 | let AOB=90; AOC=34; BOC=AOB-AOC; MOC=AOC/2; CON=BOC/2; MON=MOC+CON; expect MON=AOB/2
@fig label anchor=arc_MON text="45°" tone=derived ; pulse arc_MON
`;

export const DEMO_MD_2 = `# 解法二 · 设元法
@meta group=设元法 ease=2 easeNote="设 ∠AOC = x，把 ∠MOC 与 ∠CON 都用 x 表示" knowledge=K_ANGLE_BISECTOR,K_ANGLE_ADD,K_LINEAR_EQ case=- answer="∠MON=45°"

## 思路
@ghost G1 "把 ∠AOC 记作 x，∠BOC 用含 x 的式子表示。" fig=ray_OA,ray_OC,ray_OB,arc_AOC,arc_BOC cond=C1,C2 arc OA>OC "∠AOC" ; arc OC>OB "∠BOC"
@ghost G2 "OM、ON 分别把 ∠AOC、∠BOC 分成相等的两个角。" fig=ray_OM,ray_ON,arc_AOC,arc_BOC cond=C3,C4 split AOC:2 ; split BOC:2

## 步骤
### S1
∵ C1,C2,K_ANGLE_ADD | 设 ∠AOC = x
@focus cond=C1,C2 fig=ray_OA,ray_OB,ray_OC,arc_AOC
∴ 设 $∠AOC = x$，则 $∠BOC = 90° - x$。

### S2
∵ C3,C4,K_ANGLE_BISECTOR | 角平分线定义
@focus cond=C3,C4 fig=ray_OM,ray_ON,arc_MOC,arc_CON
∴ $∠MOC = \\frac{1}{2}x$，$∠CON = \\frac{1}{2}(90° - x)$。
@fig arc arc_MOC text="½x" marks=1 tone=derived ; arc arc_CON text="½(90°−x)" marks=1 tone=derived

### S3 :conclude
∵ S1,S2,K_ANGLE_ADD | 合并
@focus cond=C1 fig=arc_MON
∴ $∠MON = \\frac{1}{2}x + \\frac{1}{2}(90° - x) = 45°$。x 正好抵消，答案与 OC 的位置无关。
@check K2 | let AOB=90; x=37; MOC=x/2; CON=(AOB-x)/2; MON=MOC+CON; expect MON=AOB/2
@fig label anchor=arc_MON text="45°" tone=derived
`;

export const DEMO_PROBLEM: Problem = {
  stem: DEMO_OCR.stem,
  conditions: DEMO_OCR.conditions!.map(c => ({ ...c, kind: c.kind as 'given' | 'ask' })),
  subQuestions: [{ id: 'Q1', label: '', text: '求∠MON的度数', quote: '求∠MON的度数', figureMode: 'fromProblem', usesGivenFigure: true }],
  system: 'angle', hasFigure: true, figureSpec: DEMO_OCR.figureSpec,
  figureMode: 'fromProblem', knowledge: ['K_ANGLE_BISECTOR', 'K_ANGLE_ADD', 'M_DOUBLE_BISECTOR'],
};

export const DEMO_OCR_NOT_MATH: OCRResult = {
  stem: '阅读下面的短文，回答问题。秋天的雨，是一把钥匙…… 1. 作者把秋雨比作了什么？ 2. 短文表达了作者怎样的思想感情？',
  conditions: [], subQuestions: [{ id: 'Q1', label: '1.', text: '作者把秋雨比作了什么？' }],
  subject: 'chinese', isMathProblem: false, subjectConfidence: 0.97,
  subjectEvidence: ['阅读理解', '作者', '比喻', '思想感情'],
  subjectReason: '检测到这是语文阅读理解题，不是数学题。本工具只讲解数学题。',
  imageQuality: { blur: 'clear', legibility: 'readable', reasons: [], missingParts: [] },
};
