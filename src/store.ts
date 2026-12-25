import type { AppConfig, OCRResult, Problem, SystemKind } from './contracts';
import { HALF_SEGMENT_DEFINITION } from './definition';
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

// ==================== 动态示例（数轴系统）：数轴上的“半生线段” ====================
export const DEMO_NL_PROBLEM: Problem = {
  stem: '10. 对于数轴上的两条线段 AB，CD，给出如下定义：若线段 AB 与线段 CD 上分别存在一点 M，N，使得 MN = ½(AB+CD)，则称线段 MN 是线段 AB 与线段 CD 的一条“半生线段”。数轴上，点 A 表示的数为 -6，点 B 表示的数为 12。\n(1) 下列几组点连成的线段中，线段 OA 与线段 OB 的“半生线段”有______（填序号）：① M₁=-3，N₁=6；② M₂=-2，N₂=7；③ M₃=-4，N₃=7。\n(2) 点 P 从点 O 出发以每秒 1 个单位长度的速度向数轴的正方向运动，点 Q 从点 B 出发以每秒 2 个单位长度的速度向数轴的负方向运动，两点同时出发，相遇时停止运动。\n① 两点出发 t 秒后，线段 PQ 为线段 AP 与线段 BQ 的“半生线段”，请求出 t 的值；\n② 当点 P，Q 出发时，点 A 同时以每秒 m 个单位长度的速度向数轴的负方向运动，点 B 同时以每秒 m 个单位长度的速度向数轴的正方向运动（m 为正整数），已知点 R 为线段 AP 的中点，是否存在某个时刻 t（t 为正整数），使得线段 RQ 恰好为线段 AP 与线段 BQ 的“半生线段”？若存在，请求出所有满足题意的 m 的值；若不存在，请说明理由。',
  conditions: [
    { id: 'C1', text: '定义：若线段AB与线段CD上分别存在一点M，N，使得MN=½(AB+CD)，则称线段MN是线段AB与线段CD的一条“半生线段”', quote: '若线段AB与线段CD上分别存在一点M，N，使得MN=½（AB+CD），则称线段MN是线段AB与线段CD的一条“半生线段”', kind: 'given', source: 'text' },
    { id: 'C2', text: '数轴上点A表示的数为-6，点B表示的数为12', quote: '点A表示的数为-6，点B表示的数为12', kind: 'given', source: 'text' },
    { id: 'C3', text: '线段OA与线段OB的“半生线段”有______（填序号）', quote: '线段OA与线段OB的“半生线段”有______（填序号）', kind: 'ask', source: 'text' },
    { id: 'C4', text: '点P从点O出发以每秒1个单位长度的速度向数轴的正方向运动，点Q从点B出发以每秒2个单位长度的速度向数轴的负方向运动，两点同时出发，相遇时停止运动', quote: '点P从点O出发以每秒1个单位长度的速度向数轴的正方向运动，点Q从点B出发以每秒2个单位长度的速度向数轴的负方向运动，两点同时出发，相遇时停止运动', kind: 'given', source: 'text' },
    { id: 'C5', text: '出发t秒后线段PQ为线段AP与线段BQ的“半生线段”，求t的值', quote: '两点出发t秒后，线段PQ为线段AP与线段BQ的“半生线段”，请求出t的值', kind: 'ask', source: 'text' },
    { id: 'C6', text: '点A同时以每秒m个单位长度的速度向数轴的负方向运动，点B同时以每秒m个单位长度的速度向数轴的正方向运动（m为正整数）', quote: '点A同时以每秒m个单位长度的速度向数轴的负方向运动，点B同时以每秒m个单位长度的速度向数轴的正方向运动（m为正整数）', kind: 'given', source: 'text' },
    { id: 'C7', text: '点R为线段AP的中点', quote: '已知点R为线段AP的中点', kind: 'given', source: 'text' },
    { id: 'C8', text: '求是否存在正整数t使线段RQ恰好为线段AP与线段BQ的“半生线段”，并求所有m的值', quote: '是否存在某个时刻t（t为正整数），使得线段RQ恰好为线段AP与线段BQ的“半生线段”？若存在，请求出所有满足题意的m的值；若不存在，请说明理由', kind: 'ask', source: 'text' },
  ],
  subQuestions: [
    { id: 'Q1', label: '(1)', text: '下列几组点连成的线段中，线段OA与线段OB的“半生线段”有______（填序号）；', quote: '下列几组点连成的线段中，线段OA与线段OB的“半生线段”有______（填序号）', figureMode: 'deriveOwn', usesGivenFigure: false },
    { id: 'Q2-1', label: '(2)①', text: '两点出发t秒后，线段PQ为线段AP与线段BQ的“半生线段”，请求出t的值；', quote: '两点出发t秒后，线段PQ为线段AP与线段BQ的“半生线段”，请求出t的值', figureMode: 'deriveOwn', usesGivenFigure: false },
    { id: 'Q2-2', label: '(2)②', text: '是否存在某个正整数t，使得线段RQ恰好为线段AP与线段BQ的“半生线段”？若存在，求出所有满足题意的正整数m的值。', quote: '是否存在某个时刻t（t为正整数），使得线段RQ恰好为线段AP与线段BQ的“半生线段”？若存在，请求出所有满足题意的m的值；若不存在，请说明理由', figureMode: 'deriveOwn', usesGivenFigure: false },
  ],
  system: 'numberline', hasFigure: false, figureSpec: null, figureMode: 'deriveOwn',
  knowledge: ['K_NUMBER_LINE', 'K_SEG_LENGTH', 'K_SEG_SUM', 'K_SEG_MIDPOINT', 'K_ABS', 'K_SOLVE_EQ', 'K_APP_EQ'],
  definition: HALF_SEGMENT_DEFINITION,
};

export const DEMO_NL_MD_1 = `# 解法一 · 第(1)问 按定义检验
@meta group=第(1)问 ease=1 easeNote="先算 ½(OA+OB)=9，再逐组检验 MN" knowledge=K_NUMBER_LINE,K_SEG_LENGTH,K_SEG_SUM case=第(1)问 answer="(1) ①②"
## 数轴
@axis min=-8 max=14 origin=0 step=2 unit=1
@point A at=-6 label="A"
@point O at=0 label="O"
@point B at=12 label="B"
@point M1 at=-3 label="M₁"
@point M2 at=-2 label="M₂"
@point M3 at=-4 label="M₃"
@point N3 at=7 label="N₃"
@seg O,A
@seg O,B
@seg M3,N3
## 步骤
### S1
∵ C1,C2 | 按定义：在 OA 上取一点 M、在 OB 上取一点 N，只要 MN = ½(OA+OB)，MN 就是 OA 与 OB 的一条半生线段
@focus cond=C1,C2
∴ 先算两条线段的长：OA = 0 − (−6) = 6，OB = 12 − 0 = 12。
@check K1 | let a=0-(-6); expect a=6
@check K2 | let b=12-0; expect b=12
### S2
∵ C1,S1 | 半生线段 MN 要满足 MN = ½(AB+CD)
@focus cond=C1
∴ 目标长度 ½(OA+OB) = ½×(6+12) = 9。
@check K3 | let a=6; b=12; c=(a+b)/2; expect c=9
### S3
∵ C1,C3,S2 | 逐组检验：点要在对应线段上，且两点距离等于 9
@focus cond=C1,C3
∴ ① M₁=−3 在 OA 上、N₁=6 在 OB 上，M₁N₁=6−(−3)=9，是；② M₂=−2 在 OA 上、N₂=7 在 OB 上，M₂N₂=7−(−2)=9，是；③ M₃=−4 在 OA 上、N₃=7 在 OB 上，M₃N₃=7−(−4)=11，不是。
@check K4 | let a=6-(-3); expect a=9
@check K5 | let b=7-(-2); expect b=9
@check K6 | let d=7-(-4); expect d=11
### S4 :conclude
∵ S3 | 只有 ①② 符合
∴ 线段 OA 与线段 OB 的“半生线段”有 ①②。
`;

export const DEMO_NL_MD_2 = `# 解法二 · 第(2)①问 列方程求 t
@meta group=第(2)①问 ease=1 easeNote="用 t 表示 P、Q，再按 PQ=½(AP+BQ) 列方程" knowledge=K_NUMBER_LINE,K_SEG_LENGTH,K_SEG_SUM,K_APP_EQ,K_SOLVE_EQ case=第(2)①问 answer="(2)① t=2"
## 数轴
@axis min=-8 max=14 origin=0 step=2 unit=1
@time 0..4 step=0.05 unit=s
@point A at=-6 label="A"
@point O at=0 label="O"
@point B at=12 label="B"
@point P at="t" label="P"
@point Q at="12 - 2*t" label="Q"
@seg A,P
@seg B,Q
@seg P,Q
## 思路
@ghost G1 "P 从 O 出发向右、Q 从 B 出发向左，同时出发相向而行。" cond=C4 t=1
@ghost G2 "运动到 t=2 时，P=2、Q=8：AP=8、BQ=4，而 PQ=6=½(8+4)，PQ 恰好是 AP 与 BQ 的“半生线段”。" cond=C4,C5 t=2
## 步骤
### S1
∵ C1,C4 | 按定义：在 AP 上取一点、在 BQ 上取一点，两点距离 = ½(AP+BQ)；这里 M 就是 P、N 就是 Q
@focus cond=C1,C4
@anim t=2
∴ PQ 是 AP 与 BQ 的半生线段，就是要满足 PQ = ½(AP+BQ)。t 秒后 P 表示的数为 t，Q 表示的数为 12−2t；相遇时 t=12−2t，得 t=4，所以 0≤t≤4。
@check K1 | let t=4; q=12-2*t; expect q=4
### S2
∵ C4,S1 | 数轴上右边的数减左边的数表示线段长
@focus cond=C4
@anim t=2
∴ AP = t−(−6) = t+6；BQ = 12−(12−2t) = 2t；PQ = (12−2t)−t = 12−3t。
@check K2 | let t=2; ap=t+6; expect ap=8
@check K3 | let t=2; bq=2*t; expect bq=4
@check K4 | let t=2; pq=12-3*t; expect pq=6
### S3
∵ C1,C5,S2 | 线段 PQ 是线段 AP 与 BQ 的半生线段：PQ=½(AP+BQ)
@focus cond=C1,C5
@anim t=2
∴ 12−3t = ½[(t+6)+2t]，即 24−6t = 3t+6，解得 9t=18，t=2。
@check K5 | let t=2; pq=12-3*t; rhs=((t+6)+2*t)/2; expect pq=rhs
### S4 :conclude
∵ S3 | t=2 在 0≤t≤4 内，符合
@anim t=2
∴ 当 t=2 秒时，线段 PQ 是线段 AP 与线段 BQ 的一条“半生线段”。
@check K6 | let t=2; pq=12-3*t; expect pq=6
`;

export const DEMO_NL_MD_3 = `# 解法三 · 第(2)②问 m=4 时 t=2
@meta group=第(2)②问-m=4 ease=2 easeNote="用 t、m 表示各点，按绝对值分类讨论；m=4 时 t=2" knowledge=K_NUMBER_LINE,K_SEG_LENGTH,K_SEG_SUM,K_SEG_MIDPOINT,K_ABS,K_SOLVE_EQ,K_DIV_RULE case=第(2)②问 answer="(2)② 存在，m=4 或 16"
## 数轴
@axis min=-16 max=22 origin=0 step=2 unit=1
@time 0..2 step=0.04 unit=s
@param m=4
@point A at="-6 - m*t" label="A"
@point O at=0 label="O"
@point B at="12 + m*t" label="B"
@point P at="t" label="P"
@point Q at="12 - 2*t" label="Q"
@point R at="(-6 - m*t + t)/2" label="R"
@seg A,P
@seg B,Q
@seg R,Q
## 思路
@ghost G1 "按定义，P 在 AP 上、Q 在 BQ 上，只要 PQ=½(AP+BQ) 就是半生线段。现在 P、Q 相向而行，A 向左、B 向右以每秒 m 个单位运动，R 始终是 AP 的中点。" cond=C1,C4,C6,C7 t=1
@ghost G2 "取 m=4 运动到 t=2：A=−14、B=20、P=2、Q=8、R=−6。AP=16、BQ=12、RQ=14，而 ½(16+12)=14，所以 RQ 恰好是 AP 与 BQ 的“半生线段”。" cond=C6,C7,C8 t=2
@ghost G3 "由 (m+8)t=24 且 m 为正整数，得 m+8=12 或 24，即 m=4（t=2）或 m=16（t=1），注意分类讨论。" cond=C8 t=2
## 步骤
### S1
∵ C1,C4,C6 | 按定义：AP 上取一点、BQ 上取一点，两点距离 = ½(AP+BQ)；这里 M 就是 P、N 就是 Q
@focus cond=C1,C4,C6
@anim t=2
∴ 这里的半生线段就是 PQ = ½(AP+BQ)。t 秒后各点表示的数：P=t，Q=12−2t，A=−6−mt，B=12+mt；AP=t−(−6−mt)=6+(m+1)t，BQ=(12+mt)−(12−2t)=(m+2)t。
@check K1 | let m=4; t=2; ap=6+(m+1)*t; expect ap=16
@check K2 | let m=4; t=2; bq=(m+2)*t; expect bq=12
### S2
∵ C7,S1,K_SEG_MIDPOINT | R 是 AP 的中点
@focus cond=C7
@anim t=2
∴ R 表示的数为 [(-6−mt)+t]/2 = (-6+(1−m)t)/2；当 m=4、t=2 时，R=(−6−3×2)/2=−6。
@check K3 | let m=4; t=2; r=(-6+(1-m)*t)/2; expect r=-6
### S3
∵ S1,S2,K_ABS | 数轴上两点距离用绝对值表示
@anim t=2
∴ RQ = |(12−2t) − (-6+(1−m)t)/2| = |30+(m−5)t|/2。
@check K4 | let m=4; t=2; rq=(12-2*t)-(-6+(1-m)*t)/2; expect rq=14
### S4
∵ C1,C8,S1,S2,S3 | RQ 是 AP 与 BQ 的半生线段：RQ=½(AP+BQ)
@focus cond=C1,C8
@anim t=2
∴ |30+(m−5)t|/2 = [6+(2m+3)t]/2，即 |30+(m−5)t| = 6+(2m+3)t。
@check K5 | let m=4; t=2; lhs=30+(m-5)*t; rhs=6+(2*m+3)*t; expect lhs=rhs
### S5
∵ S4,K_ABS | 按绝对值内式子的正负分类讨论
@anim t=2
∴ ① 若 30+(m−5)t≥0，则 30+(m−5)t = 6+(2m+3)t，整理得 (m+8)t = 24，即 t=24/(m+8)；② 若 30+(m−5)t<0，则 −30−(m−5)t = 6+(2m+3)t，整理得 (3m−2)t = −36，左边为正、右边为负，无正整数解。
@check K6 | let m=4; t=24/(m+8); expect t=2
### S6
∵ S5,C6,K_DIV_RULE | m、t 都是正整数且 m+8>8，所以 m+8 是 24 的因数：m+8=12 或 24
@anim t=2
∴ 当 m=4 时 t=2（30+(4−5)×2=28≥0，符合）；当 m=16 时 t=1（30+(16−5)×1=41≥0，符合）。所以 m=4 或 m=16。
@check K7 | let m=4; t=24/(m+8); expect t=2
@check K8 | let m=16; t=24/(m+8); expect t=1
### S7 :conclude
∵ S6 | 存在满足条件的时刻
@anim t=2
∴ 存在，所有满足题意的 m 的值为 4 或 16。
@check K9 | let m=4; t=2; v=30+(m-5)*t; expect v=28
`;

export const DEMO_NL_MD_4 = `# 解法四 · 第(2)②问 m=16 时 t=1
@meta group=第(2)②问-m=16 ease=2 easeNote="同一个方程 (m+8)t=24 的另一组正整数解：m=16 时 t=1" knowledge=K_NUMBER_LINE,K_SEG_LENGTH,K_SEG_SUM,K_SEG_MIDPOINT,K_ABS,K_SOLVE_EQ,K_DIV_RULE case=第(2)②问 answer="(2)② 存在，m=4 或 16"
## 数轴
@axis min=-25 max=30 origin=0 step=5 unit=1
@time 0..1 step=0.02 unit=s
@param m=16
@point A at="-6 - m*t" label="A"
@point O at=0 label="O"
@point B at="12 + m*t" label="B"
@point P at="t" label="P"
@point Q at="12 - 2*t" label="Q"
@point R at="(-6 - m*t + t)/2" label="R"
@seg A,P
@seg B,Q
@seg R,Q
## 思路
@ghost G1 "换成 m=16：A 向左、B 向右的速度更快，但 R 仍是 AP 的中点。" cond=C6,C7 t=0.5
@ghost G2 "运动到 t=1：A=−22、B=28、P=1、Q=10、R=−10.5。AP=23、BQ=18、RQ=20.5，而 ½(23+18)=20.5，所以 RQ 恰好是 AP 与 BQ 的“半生线段”。" cond=C6,C7,C8 t=1
## 步骤
### S1
∵ C1,C4,C6 | 按定义：AP 上取一点、BQ 上取一点，两点距离 = ½(AP+BQ)；这里 M 就是 P、N 就是 Q
@focus cond=C1,C4,C6
@anim t=1
∴ 这里的半生线段就是 PQ = ½(AP+BQ)。t 秒后 P=t，Q=12−2t，A=−6−mt，B=12+mt；AP=6+(m+1)t，BQ=(m+2)t。
@check K1 | let m=16; t=1; ap=6+(m+1)*t; expect ap=23
@check K2 | let m=16; t=1; bq=(m+2)*t; expect bq=18
### S2
∵ C7,S1,K_SEG_MIDPOINT | R 是 AP 的中点
@focus cond=C7
@anim t=1
∴ R = (-6+(1−m)t)/2；当 m=16、t=1 时，R=(−6−15)/2=−10.5。
@check K3 | let m=16; t=1; r=(-6+(1-m)*t)/2; expect r=-10.5
### S3
∵ S1,S2,K_ABS | RQ = |(12−2t) − (-6+(1−m)t)/2| = |30+(m−5)t|/2
@anim t=1
∴ 当 m=16、t=1 时，RQ=|30+11|/2=20.5。
@check K4 | let m=16; t=1; rq=(12-2*t)-(-6+(1-m)*t)/2; expect rq=20.5
### S4
∵ C1,C8,S1,S2,S3 | RQ 是 AP 与 BQ 的半生线段：RQ=½(AP+BQ)
@focus cond=C1,C8
@anim t=1
∴ |30+(m−5)t| = 6+(2m+3)t，30+(m−5)t≥0 时得 (m+8)t=24；m=16 时 t=1 符合。
@check K5 | let m=16; t=1; lhs=30+(m-5)*t; rhs=6+(2*m+3)*t; expect lhs=rhs
### S5 :conclude
∵ S4,K_DIV_RULE | 由 (m+8)t=24 得 m+8=12 或 24，即 m=4（t=2）或 m=16（t=1）
@anim t=1
∴ 存在，所有满足题意的 m 的值为 4 或 16。
@check K6 | let m=16; t=1; a=30+(m-5)*t; expect a=41
`;
