// 契约类型（对应方案 §6 / 附录 E、G、I）
export type SystemKind = 'angle' | 'segment' | 'numberline' | 'number';
export type InkSource = 'printed' | 'handwritten' | 'uncertain';

export interface FigurePoint {
  id: string; x: number; y: number; label?: string;
  source?: InkSource; confidence?: number;
  /** 仅作为辅助定位点（如无限直线经过的第二点），不画点、不标字母 */
  hidden?: boolean;
}
export interface FigureElement {
  type: 'ray' | 'line' | 'segment' | 'angleArc';
  from?: string; through?: string; to?: string; at?: [string, string, string];
  dashed?: boolean; marks?: number; value?: string;
  source?: InkSource; confidence?: number;
}
export interface FigureMark {
  kind: 'rightAngle' | 'equalArc' | 'equalTick' | 'midpoint' | 'trisect' | 'parallelArrow';
  refs: string[]; source?: InkSource; confidence?: number;
}
export interface FigureText { text: string; x: number; y: number; kind?: 'name' | 'value' | 'given'; source?: InkSource; confidence?: number; }
export interface IgnoredInk {
  id?: string; kind?: string; bbox?: [number, number, number, number];
  description: string; possiblyCondition?: boolean;
}
/** 单张图的「重绘计划」：基线上的点 + 公共顶点出发的若干射线（不需要照片坐标，本地按构型精确重排） */
export interface FigurePanelPlan {
  /** 图名，如 "图1" / "图2" / "备用图" */
  caption?: string;
  /** 这张图里所有的字母点（含顶点、基线点、射线端点） */
  points?: string[];
  /** 射线公共顶点（如 P、O） */
  vertex?: string;
  /** 基线上的所有点，按图例从左到右（如 ["M","O","N"]；直线只过顶点 P 时写 ["P"]） */
  baseline?: string[];
  /** 基线画成无限直线（line）还是线段（segment）；只有顶点一个点时默认 line，多个点默认 segment */
  baselineKind?: 'line' | 'segment';
  /** 从顶点出发的印刷射线经过点，按图例从右到左（逆时针，从基线上方右侧开始）顺序列出，不含顶点 */
  rays?: string[];
}
/** 图例构型：从题目图例里读出的「位置关系/构型」（不含坐标精度），用于本地重新绘制精确图形与判定分类讨论 */
export interface FigureAngleRatio { parts: Array<[string, string, string]>; ratio: [number, number]; }
export interface FigureLayout {
  /** 给讲解模型看的位置关系说明，如「OC 在 ∠AOB 内部」 */
  notes?: string[];
  /** 顶点处射线逆时针顺序（决定在内部/外部）：at=顶点，rays=射线经过的点名（不含顶点） */
  rayOrders?: Array<{ at: string; rays: string[] }>;
  /** 已知精确角度：at=[A,O,B]，deg=度数（图例上标了度数或题干直接给出时填写） */
  angles?: Array<{ at: [string, string, string]; deg?: number }>;
  /** 角度比例（如 ∠AOC = 2∠BOC → parts=[[A,O,C],[C,O,B]], ratio=[2,1]；相等则 [1,1]） */
  angleRatios?: FigureAngleRatio[];
  /** 角平分线：at=顶点，ray 平分 ∠(from)(at)(to) */
  bisectors?: Array<{ at: string; ray: string; from: string; to: string }>;
  /** 直角记号：at=[A,O,B]（可省略，relayout 会同时按直角处理） */
  rightAngles?: Array<[string, string, string]>;
  /** 共线点的顺序（如 ["A","M","B"] 表示 A、M、B 依次在一条直线上） */
  pointOrders?: string[][];
  /** 线段中点：point 是 of=[A,B] 的中点 */
  midpoints?: Array<{ point: string; of: [string, string] }>;
  /** 已知线段长度（单位与题干一致，只用于确定比例）：a、b 为端点，len 为长度；ratio 可与另一条线段成比例 */
  lengths?: Array<{ a: string; b: string; len?: number; ratio?: number }>;
  /** 线段长度比例（如 AB:BC = 2:1 → parts=[["A","B"],["B","C"]], ratio=[2,1]） */
  lengthRatios?: Array<{ parts: Array<[string, string]>; ratio: [number, number] }>;
  /** 多图 / 射线与基线构型的逐图重绘计划（优先于估读坐标；没有时仍按上面的约束重排） */
  figures?: FigurePanelPlan[];
}

export interface FigureSpec {
  canvas?: { width: number; height: number };
  points: FigurePoint[];
  elements?: FigureElement[];
  marks?: FigureMark[];
  texts?: Array<string | FigureText>;
  ignoredInk?: IgnoredInk[];
  figureLegibility?: 'readable' | 'partial' | 'unreadable';
  /** 图例构型（由识图模型从图例读出）；有它时 buildProblem 会按构型 + 已知条件重新计算坐标（不直接沿用照片估读的坐标） */
  layout?: FigureLayout;
  template?: { id: string; params: Record<string, unknown> };
}

export interface Condition {
  id: string; text: string; quote?: string;
  kind: 'given' | 'ask' | 'derived';
  source: string; // text | figure | figure-confirmed
}
export interface SubQuestion {
  id: string; label: string; text: string; quote?: string;
  figureMode?: 'fromProblem' | 'deriveOwn'; usesGivenFigure?: boolean;
}
export interface ImageQuality {
  blur?: 'clear' | 'slight' | 'blurry';
  legibility?: 'readable' | 'partial' | 'unreadable';
  reasons?: string[];
  missingParts?: string[];
}
export type Subject = 'math' | 'chinese' | 'english' | 'physics' | 'chemistry' | 'biology'
  | 'history' | 'geography' | 'politics' | 'other' | 'not_a_question' | 'mixed';

export interface OCRResult {
  stem: string;
  subQuestions?: SubQuestion[];
  conditions?: Condition[];
  hasFigureInPhoto?: boolean;
  figureMention?: string;
  figureSpec?: FigureSpec | null;
  figureTexts?: string[];
  ignoredInk?: IgnoredInk[];
  uncertainties?: string[];
  imageQuality?: ImageQuality;
  figureLegibility?: 'readable' | 'partial' | 'unreadable';
  subject?: Subject;
  isMathProblem?: boolean;
  subjectConfidence?: number;
  subjectEvidence?: string[];
  subjectReason?: string;
}

export type RetakeCode = 'blurry' | 'dark' | 'tooSmall' | 'glare' | 'tilted' | 'incomplete'
  | 'figureDirty' | 'figureBlurry' | 'mixed' | 'unclear';

export interface GateResult {
  verdict: 'pass' | 'reject' | 'unclear' | 'retake';
  subject: Subject;
  confidence: number;
  reason: string;
  evidence: string[];
  layer: 'L1' | 'L2' | 'L3' | 'L4';
  needsTextReferee?: boolean;
  retake?: { code: RetakeCode; reason: string; tips: string[]; count: number };
}

/** 新定义题（“给出如下定义 / 将…称作…”）：题首必须先用图 + 文字把新公式讲清楚，再开始小问 */
export interface ProblemDefinition {
  term: string;
  sentence: string;
  /** 定义里的新公式（已整理成可读写法，如 MN = ½(AB + CD)） */
  formula: string;
  /** 定义原句对应的条件 id（如 C1），讲定义时在题干里高亮 */
  condId?: string;
  kind?: 'half-sum' | 'half-angle' | 'generic';
  /** 公式里的对象：等号左边、两条线段/两个角 */
  lhs?: string;
  seg1?: string;
  seg2?: string;
  /** 文字拆解：逐句把新公式翻译成人话 */
  lines: string[];
  /** 容易读错的关键词 */
  keywords?: string[];
  /** 最小例子 */
  example?: string;
}

export interface Problem {
  stem: string;
  conditions: Condition[];
  subQuestions: SubQuestion[];
  system: SystemKind;
  subtype?: string;
  hasFigure: boolean;
  figureSpec?: FigureSpec | null;
  figureMode: 'fromProblem' | 'deriveOwn';
  usedFigure?: boolean;
  knowledge?: string[];
  confidence?: number;
  /** 题面含新定义时，程序自动提取（或示例自带）的『读懂定义』内容；讲到题首先展示 */
  definition?: ProblemDefinition | null;
}

// ---- MathScript-MD AST ----
export interface GhostCard {
  id: string; caption: string; ops: string[]; line: number;
  /** 这张思路卡关联的图上元素（ray_XX / seg_XX / arc_XYZ / pt_X），播放时高亮 */
  fig?: string[];
  /** 这张思路卡关联的题目条件（C#）或前步（S#），播放时高亮题干/前步 */
  conds?: string[];
  /** 动态题：这张思路卡对应的时刻 t（进入这张卡时动画实时运动到该时刻，不可拖进度条） */
  t?: number;
}
export interface FigureOp { op: string; args: Record<string, string>; raw: string; line: number; }
export interface CheckDecl { id: string; lets: string[]; expect: string; raw: string; line: number; }
export interface Step {
  sid: string;
  kind?: 'conclude' | 'recall';
  reasons: Array<{ refs: string[]; text: string; line: number }>;
  conclusions: Array<{ text: string; line: number }>;
  focus?: { conds: string[]; steps: string[]; fig: string[]; line: number };
  figOps: FigureOp[];
  checks: CheckDecl[];
  notes: string[];
  /** 该步骤在 MathScript-MD 里的原文（从 ### S# 到本步最后一个非空行为止），仅工程模式展示 */
  raw?: string;
  /** 动态题：本步对应的时刻 t（@anim t=…；或由步骤文字里的 t=… 推断），进入本步时动画运动到该时刻 */
  animT?: number;
  line: number;
}
export interface ScriptMeta {
  title: string;
  group: string; ease: number; easeNote: string; knowledge: string[];
  caseName: string; answer: string;
}
export interface ParsedScript {
  meta: ScriptMeta;
  ghosts: GhostCard[];
  steps: Step[];
  errors: Array<{ line: number; msg: string }>;
  /** `## 运动` 块：动态点/线段/角的公式（坐标单位与画布 viewBox 一致：x∈[0,1000], y∈[0,760]） */
  motion?: MotionSpec;
  /** `## 数轴` 块：数轴系统（原点、正方向、单位长度）的轴、点、动点公式、线段 */
  numberLine?: NumberLineSpec;
}

/** 数轴系统（数轴三要素：原点、正方向、单位长度；直线向两端无限延伸） */
export interface NumberLineAxis {
  min: number; max: number; origin: number; step: number; unit: number; line: number;
}
export interface NumberLinePointDef { id: string; at: string; label?: string; line: number; }
export interface NumberLineSegDef { id: string; from: string; to: string; line: number; }
export interface NumberLineSpec {
  axis: NumberLineAxis;
  time?: MotionTime;
  params: Record<string, string>;
  points: NumberLinePointDef[];
  segments: NumberLineSegDef[];
}

// ---- 动态几何（## 运动）：把随时间变化的点、线段、角写成公式，再按公式做动画 ----
export interface MotionTime { min: number; max: number; step: number; unit: string; line: number; }
export interface MotionPointDef { id: string; x: string; y: string; label: string; line: number; }
export interface MotionSegmentDef { id: string; from: string; to: string; line: number; }
export interface MotionAngleDef { id: string; at: string; from: string; to: string; label?: string; line: number; }
export interface MotionSpec {
  time: MotionTime;
  /** 常量参数名 → 数值公式（可引用 t 与前面的参数） */
  params: Record<string, string>;
  points: MotionPointDef[];
  segments: MotionSegmentDef[];
  angles: MotionAngleDef[];
}

// ---- AI provider ----
export interface ProviderThinkingRule {
  /** 匹配模型名的正则（不区分大小写），用于同一厂商不同代模型的思考参数差异 */
  match: string;
  /** 命中后「该开思考」时合并进请求体的字段（最低档思考）；{} 表示该模型不接受思考档位参数 */
  low?: Record<string, unknown>;
  /** 命中后「不该开思考」时合并进请求体的字段；省略则用厂商 default（通常为 {}，即不传思考参数） */
  default?: Record<string, unknown>;
}
export interface ProviderThinking {
  /** 该开思考（讲解/修复）时默认开最低档思考：按厂商文档合并进请求体的字段 */
  low?: Record<string, unknown>;
  /** 不该开思考（识图等）时用默认档位：通常为 {}（不传思考参数，沿用模型默认） */
  default?: Record<string, unknown>;
  /** 模型名特例（如 Kimi K2.6 与 K3 的思考参数不同） */
  rules?: ProviderThinkingRule[];
}
export interface ProviderDef {
  id: string; displayName: string; protocol: 'openai' | 'anthropic';
  baseUrl: string; modelsEndpoint?: string; consoleUrl?: string;
  extraHeaders?: Record<string, string>;
  /** 各厂商「思考档位」请求参数（写入 HTML 的首选配置）；有该字段的厂商默认不发送 temperature（不少思考模型固定/不支持 temperature） */
  thinking?: ProviderThinking;
  /** 输出长度上限字段名：默认 max_tokens；部分厂商/推理模型只认 max_completion_tokens（如 MiMo、MiniMax、OpenAI 新模型） */
  maxTokensField?: 'max_tokens' | 'max_completion_tokens';
  /** 讲解/修复请求的输出上限（思考内容 + 最终回答合计）；缺省 8192。思考模型需调大，否则思考过程会把额度耗光导致没有最终回答 */
  solveMaxTokens?: number;
  /** 只在电脑（Windows / Linux / macOS）显示：本机 Ollama 选项 */
  desktopOnly?: boolean;
  /** 本机模型：不需要真实 API Key（界面自动填占位 Key） */
  noKey?: boolean;
  /** 调用前先预载到 GPU（Ollama：POST /api/generate {model, keep_alive}，不带 prompt） */
  autoPreload?: boolean;
  /** 预载后保持驻留时间（Ollama keep_alive，如 10m） */
  keepAlive?: string;
  /** 使用 Ollama 原生 /api/chat 协议（支持 options.num_ctx 大上下文、think 开关、images base64） */
  nativeApi?: 'ollama';
  /** Ollama 上下文长度（num_ctx）；默认 32768，避免长题讲解时 prompt + 输出被 16k 截断 */
  ollamaContext?: number;
  /** Ollama 是否让思考模型输出思考过程（false = 关闭思考，识图/讲解直接给结果） */
  ollamaThink?: boolean;
  models?: { vision?: string[]; reasoning?: string[] };
}

export interface AppConfig {
  onboarded: boolean;
  mode: 'byok' | 'freeQuota';
  providerId: string;
  apiKey: string;
  baseUrl: string;
  visionModel: string;
  reasoningModel: string;
  sessionOnly: boolean;
  /** 默认 false：解题页不显示任何工程数据/校验反馈；打开后显示每步 Markdown 原文、@check、知识点等 */
  engineering?: boolean;
  /** 界面显示比例：0.9 小 / 1 标准 / 1.1 大 / 1.2 特大（默认 1） */
  uiScale?: number;
  freePool: string[];
  lastGoodProvider?: string;
  triedProviders?: Record<string, { reason: string; at: number }>;
  // 多厂商并存时：每个厂商各自的 Key / Base URL / 选定模型（byok 模式仍以顶层字段为准）
  keys?: Record<string, string>;
  baseUrls?: Record<string, string>;
  models?: Record<string, { vision?: string; reasoning?: string }>;
}

export const SUBJECT_LABEL: Record<Subject, string> = {
  math: '数学', chinese: '语文', english: '英语', physics: '物理', chemistry: '化学',
  biology: '生物', history: '历史', geography: '地理', politics: '道德与法治',
  other: '其他学科', not_a_question: '不是题目', mixed: '混合学科',
};
