// 新定义题：题面里出现「给出如下定义 / 将…称为（称作、叫做）… / 若…则称…」时，
// 在开始任何小问之前，先把新定义的原句、新公式、文字翻译和图示做成第一页「读懂定义」。
// 这里只做纯文本识别与拆解（不依赖模型），模型漏写时也能保证每个新定义题都有定义页。
import type { Problem, ProblemDefinition } from './contracts';

const CUE = /定义|称作|称为|叫做|则称|把.{1,40}?(?:称为|称作|叫做)|将.{1,40}?(?:称为|称作|叫做)/;

function normFormula(raw: string): string {
  return raw
    .replace(/[＝]/g, '=')
    .replace(/[＋]/g, '+')
    .replace(/[－−]/g, '-')
    .replace(/[×·]/g, '×')
    .replace(/\s+/g, ' ')
    .replace(/\s*=\s*/g, ' = ')
    .trim();
}

/** 从定义原句里取出新公式（形如 MN=½(AB+CD)、∠MON=½∠AOB、PA=2PB 等） */
export function extractDefinitionFormula(sentence: string): string {
  const m = /([∠]?[A-Za-z]{1,4}[A-Za-z0-9₀-₉]*)\s*[=＝]\s*([^，。；,;：:]+)/.exec(sentence);
  if (!m) return '';
  let rhs = m[2].trim().replace(/(则称|称作|称为|叫做|并称).*$/, '').trim();
  rhs = rhs.replace(/[，。；]+$/, '').trim();
  if (!rhs) return '';
  return normFormula(`${m[1]} = ${rhs}`);
}

function extractTerm(sentence: string): string {
  const q = /[“"「『]([^”"」』]{1,14})[”"」』]/.exec(sentence);
  if (q) return q[1].trim();
  const m = /(?:称为|称作|叫做)\s*(?:线段|点|角|图形|数)?\s*([\u4e00-\u9fa5A-Za-z]{2,8})/.exec(sentence);
  if (m) return m[1];
  const m2 = /(?:称为|称作|叫做)\s*([\u4e00-\u9fa5A-Za-z]{2,8})/.exec(sentence);
  return m2 ? m2[1] : '新定义';
}

interface HalfSum { lhs: string; seg1: string; seg2: string; }

/** 解析「某量 = ½(甲 + 乙)」型公式（也支持 (甲+乙)/2 写法） */
export function parseHalfSum(formula: string): HalfSum | null {
  const f = formula.replace(/\s+/g, '');
  const m = /^([∠]?[A-Za-z]{2,4})=(?:½|1\/2|二分之一|一半)[×*·]?\(?([∠]?[A-Za-z]{2,4})\+([∠]?[A-Za-z]{2,4})\)?$/.exec(f);
  if (m) return { lhs: m[1], seg1: m[2], seg2: m[3] };
  const m2 = /^([∠]?[A-Za-z]{2,4})=\(?([∠]?[A-Za-z]{2,4})\+([∠]?[A-Za-z]{2,4})\)?(?:\/|÷)2$/.exec(f);
  if (m2) return { lhs: m2[1], seg1: m2[2], seg2: m2[3] };
  return null;
}

/** 把定义原句 + 公式整理成『读懂定义』页需要的内容 */
export function buildDefinition(sentence: string, opts?: { formula?: string; term?: string; condId?: string }): ProblemDefinition {
  const clean = sentence.replace(/\s+/g, ' ').trim();
  const formula = normFormula(opts?.formula || extractDefinitionFormula(clean));
  const term = opts?.term || extractTerm(clean);
  const condId = opts?.condId;
  const ha = /^([∠][A-Za-z]{2,4})\s*=\s*(?:½|1\s*\/\s*2)\s*([∠][A-Za-z]{2,4})$/.exec(formula);
  if (ha) {
    const lhs = ha[1], whole = ha[2];
    return {
      term, sentence: clean, formula, condId, kind: 'half-angle', lhs, seg1: whole,
      lines: [
        `① 定义说的是两个角的度数关系：${lhs} 的度数 = ${whole} 度数的一半。`,
        `② 如果 ${whole} 的度数是 α，那么 ${lhs} 的度数就是 ½α。`,
        `③ 只要算出的 ${lhs} = ½${whole}，就符合「${term}」的定义。`,
      ],
      keywords: [
        `「一半」：把 ${whole} 平均分成 2 份，${lhs} 等于其中的 1 份。`,
        `检验时先算 ${whole} 的度数，再乘以 ½，和 ${lhs} 比一比。`,
      ],
      example: `最小例子：若 ${whole}=80°，则 ½${whole}=40°；这时 ${lhs}=40° 就符合「${term}」。`,
    };
  }
  const hs = formula ? parseHalfSum(formula) : null;
  if (hs && !hs.lhs.startsWith('∠')) {
    const { lhs, seg1, seg2 } = hs;
    return {
      term, sentence: clean, formula, condId, kind: 'half-sum', lhs, seg1, seg2,
      lines: [
        `① 两条线段 ${seg1} 和 ${seg2}：在 ${seg1} 上取一点，在 ${seg2} 上取一点，把这两点连起来得到线段 ${lhs}。`,
        `② 把两条线段的长度加起来，再取一半：½(${seg1}+${seg2})。`,
        `③ 只要 ${lhs} 的长度 = ½(${seg1}+${seg2})，${lhs} 就是 ${seg1} 与 ${seg2} 的一条「${term}」；如果不等，就不是。`,
      ],
      keywords: [
        `「分别存在一点」：${seg1} 上取一点、${seg2} 上取一点，各取一点就行（不一定是中点或端点；“存在”就是找得到即可）。`,
        `「一条」：满足条件的可能不止一条；题目问“有哪些/填序号”时，每一组都要按定义检验一遍。`,
        `反过来也成立：${lhs} ≠ ½(${seg1}+${seg2}) 就一定不是「${term}」。`,
      ],
      example: `最小例子：若 ${seg1}=6、${seg2}=12，则 ½(6+12)=9。这时只要 ${lhs}=9 就是一条「${term}」，${lhs}=8 或 11 都不是。`,
    };
  }
  const sides = formula ? formula.split('=').map(s => s.trim()) : [];
  const lhs = sides[0] || '左边', rhs = sides[1] || '右边';
  return {
    term, sentence: clean, formula, condId, kind: 'generic', lhs,
    lines: formula
      ? [
          `① 定义给出的等量关系是：${formula}。`,
          `② 等号左边是 ${lhs}，等号右边是 ${rhs}；两边相等，才符合「${term}」的定义。`,
          `③ 做题时先把题目里的量代进这个公式，再一步一步算。`,
        ]
      : [
          `① 定义原文：${clean}`,
          `② 先把定义里的条件逐条圈出来，再看它要求得到什么结论。`,
        ],
    keywords: [
      `先把「${term}」翻译成公式再动笔：公式左边是什么、右边是什么、什么时候相等。`,
      `题目里出现「存在/一条/所有」时，注意可能有多组答案，要逐一检验。`,
    ],
  };
}

/** 识别题目里有没有新定义；有就返回『读懂定义』页的内容，没有返回 null */
export function detectDefinition(problem: Pick<Problem, 'stem' | 'conditions'>): ProblemDefinition | null {
  const conds = problem.conditions ?? [];
  const cands: Array<{ text: string; condId?: string }> = [];
  for (const c of conds) cands.push({ text: c.text || c.quote || '', condId: c.id });
  const parts = (problem.stem || '').split(/[\n。；;]/).map(s => s.trim()).filter(Boolean);
  for (const p of parts) cands.push({ text: p });
  let best: { text: string; condId?: string; score: number } | null = null;
  for (const c of cands) {
    const t = c.text;
    if (!t || !CUE.test(t)) continue;
    const f = extractDefinitionFormula(t);
    if (!f) continue;
    let score = 3;
    if (/则称|称作|称为|叫做/.test(t)) score += 3;
    if (c.condId) score += 1;
    if (/定义/.test(t)) score += 1;
    if (t.length > 180) score -= 2;
    if (!best || score > best.score) best = { text: t, condId: c.condId, score };
  }
  if (!best) return null;
  return buildDefinition(best.text, { condId: best.condId });
}

/** 示例题「数轴上的半生线段」自带的手写『读懂定义』内容（比自动拆解更细，带最小例子） */
export const HALF_SEGMENT_DEFINITION: ProblemDefinition = {
  term: '半生线段',
  condId: 'C1',
  kind: 'half-sum',
  formula: 'MN = ½(AB + CD)',
  lhs: 'MN', seg1: 'AB', seg2: 'CD',
  sentence: '若线段 AB 与线段 CD 上分别存在一点 M，N，使得 MN = ½(AB+CD)，则称线段 MN 是线段 AB 与线段 CD 的一条“半生线段”。',
  lines: [
    '① 线段 AB 上取一点 M，线段 CD 上取一点 N，把 M、N 连起来得到线段 MN。',
    '② 把两条线段 AB、CD 的长度加起来，再除以 2（取一半）：½(AB+CD)。',
    '③ 只要 MN 的长度正好等于 ½(AB+CD)，MN 就是 AB 与 CD 的一条「半生线段」；不等就不是。',
  ],
  keywords: [
    '「分别存在一点」：M 在 AB 上、N 在 CD 上，各取一点就行，不一定是中点或端点；“存在”就是找得到即可。',
    '「一条」：满足条件的可能不止一条。题目问“有哪些/填序号”时，每一组都要按定义检验一遍。',
    '反过来也成立：只要 MN ≠ ½(AB+CD)，MN 就一定不是半生线段。',
  ],
  example: '最小例子：若 AB=6、CD=12，则 ½(AB+CD)=½×18=9。只要 MN=9 就是一条半生线段；MN=8 或 MN=11 都不是。',
};

/** 把题目里「题意」段落里的定义句原样取出来（用于题目页/提示），没有则返回 null */
export function definitionSentence(problem: Pick<Problem, 'stem' | 'conditions'>): string | null {
  const d = detectDefinition(problem);
  return d ? d.sentence : null;
}
