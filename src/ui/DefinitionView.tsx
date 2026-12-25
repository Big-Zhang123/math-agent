// 新定义题的第一页「读懂定义」：先用图 + 文字把新公式讲清楚，再开始后面的小问。
// 图示不依赖具体题目坐标，按公式类型现画：①半和型（MN = ½(AB+CD)）②半角型（∠X = ½∠Y）③通用等量关系。
import type { ProblemDefinition } from '../contracts';

/** 定义图示：半和型画两条线段 + 它们一半长的第三条线段；半角型画角与一半的角；其余画等量关系 */
export function DefinitionBoard({ def }: { def: ProblemDefinition }) {
  if (def.kind === 'half-sum') return <HalfSumDiagram def={def} />;
  if (def.kind === 'half-angle') return <HalfAngleDiagram def={def} />;
  return <GenericDiagram def={def} />;
}

function HalfSumDiagram({ def }: { def: ProblemDefinition }) {
  const seg1 = def.seg1 || 'AB', seg2 = def.seg2 || 'CD', lhs = def.lhs || 'MN';
  const [a, b] = [seg1[0] || 'A', seg1[1] || 'B'];
  const [c, d] = [seg2[0] || 'C', seg2[1] || 'D'];
  const [m, n] = [lhs[0] || 'M', lhs[1] || 'N'];
  // 最小例子：第一条 6 份、第二条 12 份，半生量 = 9 份；按 26px/份 画
  const U = 26, X0 = 128;
  const w1 = 6 * U, w2 = 12 * U, wm = 9 * U;
  const row = (y: number, w: number, color: string, stroke: string, l1: string, l2: string, lenText: string, delay: string, badge?: string) => (
    <g class="def-bar" style={{ ['--d' as string]: delay }}>
      <line x1={X0} y1={y} x2={X0 + w} y2={y} stroke={stroke} stroke-width="18" stroke-linecap="round" opacity="0.22" />
      <line x1={X0} y1={y} x2={X0 + w} y2={y} stroke={stroke} stroke-width="6" stroke-linecap="round" />
      <line x1={X0} y1={y - 14} x2={X0} y2={y + 14} stroke={stroke} stroke-width="3" />
      <line x1={X0 + w} y1={y - 14} x2={X0 + w} y2={y + 14} stroke={stroke} stroke-width="3" />
      <circle cx={X0} cy={y} r="7" fill={stroke} />
      <circle cx={X0 + w} cy={y} r="7" fill={stroke} />
      <text x={X0} y={y - 22} text-anchor="middle" class="def-pt" fill={stroke}>{l1}</text>
      <text x={X0 + w} y={y - 22} text-anchor="middle" class="def-pt" fill={stroke}>{l2}</text>
      <text x={X0 + w + 18} y={y + 8} class="def-len" fill={stroke}>{lenText}</text>
      {badge && <text x={X0 + w + 18} y={y + 32} class="def-badge" fill={color}>{badge}</text>}
    </g>
  );
  return (
    <svg class="def-svg" viewBox="0 0 1000 400" role="img" aria-label={`新定义图示：${def.formula}`}>
      <text x="30" y="40" class="def-svg-title">看懂新定义 ·「{def.term}」</text>
      <rect x={300} y={16} width={400} height={48} rx={14} fill="#eef4ff" stroke="#93b4ff" stroke-width="2" />
      <text x="500" y="49" text-anchor="middle" class="def-svg-formula">{def.formula}</text>
      <line x1="210" y1="70" x2="210" y2="110" stroke="#c7d2e5" stroke-width="2" stroke-dasharray="4 4" />
      <line x1="790" y1="70" x2="790" y2="110" stroke="#c7d2e5" stroke-width="2" stroke-dasharray="4 4" />
      {row(118, w1, '#1d4ed8', '#1d4ed8', a, b, `${seg1} = 6`, '0.05s')}
      {row(208, w2, '#0f766e', '#0f766e', c, d, `${seg2} = 12`, '0.35s')}
      <g class="def-bar" style={{ ['--d' as string]: '0.75s' }}>
        <path d={`M ${X0 + w2 + 140} 118 h 30 M ${X0 + w2 + 140} 208 h 30 M ${X0 + w2 + 140} 118 V 208`} stroke="#64748b" stroke-width="2" fill="none" />
        <text x={X0 + w2 + 184} y={158} class="def-note">两条线段合起来</text>
        <text x={X0 + w2 + 184} y={186} class="def-note">再取一半</text>
      </g>
      {row(300, wm, '#b45309', '#b45309', m, n, `${lhs} = 9`, '1.0s')}
      <g class="def-bar" style={{ ['--d' as string]: '1.35s' }}>
        <text x={X0} y={352} class="def-eq">{lhs} = ½({seg1} + {seg2}) = ½ × (6 + 12) = 9 ✓</text>
        <text x={X0 + wm + 110} y={294} class="def-ok">两边正好相等 → 是「{def.term}」</text>
        <text x={X0 + wm + 110} y={322} class="def-no">长度不等 → 就不是</text>
      </g>
    </svg>
  );
}

function HalfAngleDiagram({ def }: { def: ProblemDefinition }) {
  const lhs = def.lhs || '∠AOM', whole = def.seg1 || '∠AOB';
  const O = { x: 330, y: 330 };
  const R = 250;
  const pts = [200, 160, 120].map(deg => {
    const r = (deg * Math.PI) / 180;
    return { x: O.x + R * Math.cos(r), y: O.y - R * Math.sin(r) };
  });
  const arc = (deg: number, r: number) => {
    const a = (deg * Math.PI) / 180;
    return { x: O.x + r * Math.cos(a), y: O.y - r * Math.sin(a) };
  };
  const p0 = arc(200, 60), p1 = arc(160, 60);
  const p0h = arc(200, 84), ph = arc(160, 84);
  const p1h = arc(160, 84), p2h = arc(120, 84);
  const label = (deg: number, r: number, text: string, cls: string, color: string) => {
    const p = arc(deg, r);
    return <text x={p.x} y={p.y} text-anchor="middle" class={cls} fill={color}>{text}</text>;
  };
  return (
    <svg class="def-svg" viewBox="0 0 1000 400" role="img" aria-label={`新定义图示：${def.formula}`}>
      <text x="30" y="40" class="def-svg-title">看懂新定义 ·「{def.term}」</text>
      <rect x={300} y={16} width={400} height={48} rx={14} fill="#eef4ff" stroke="#93b4ff" stroke-width="2" />
      <text x="500" y="49" text-anchor="middle" class="def-svg-formula">{def.formula}</text>
      {pts.map((p, i) => (
        <line key={i} x1={O.x} y1={O.y} x2={p.x} y2={p.y} stroke={i === 1 ? '#b45309' : '#1d4ed8'} stroke-width="4" stroke-linecap="round" stroke-dasharray={i === 1 ? '10 7' : undefined} />
      ))}
      <circle cx={O.x} cy={O.y} r="6" fill="#111" />
      <text x={O.x - 22} y={O.y + 28} class="def-pt" fill="#111">O</text>
      <path d={`M ${p0.x} ${p0.y} A 60 60 0 0 0 ${p1.x} ${p1.y}`} fill="none" stroke="#1d4ed8" stroke-width="4" />
      <path d={`M ${p1h.x} ${p1h.y} A 84 84 0 0 0 ${p2h.x} ${p2h.y}`} fill="none" stroke="#b45309" stroke-width="5" />
      <path d={`M ${p0h.x} ${p0h.y} A 84 84 0 0 0 ${ph.x} ${ph.y}`} fill="none" stroke="#b45309" stroke-width="5" stroke-dasharray="6 5" />
      {label(230, 320, whole, 'def-pt', '#1d4ed8')}
      {label(180, 350, '一半', 'def-len', '#b45309')}
      {label(140, 350, lhs, 'def-pt', '#b45309')}
      <text x={610} y={150} class="def-eq">{whole} 的度数 = α</text>
      <text x={610} y={196} class="def-eq">{lhs} 的度数 = ½α（α 的一半）</text>
      <text x={610} y={246} class="def-ok">算出的 {lhs} = ½ × {whole} → 符合定义</text>
      <text x={610} y={282} class="def-no">不相等 → 不符合定义</text>
    </svg>
  );
}

function GenericDiagram({ def }: { def: ProblemDefinition }) {
  const sides = (def.formula || '').split('=').map(s => s.trim());
  const left = sides[0] || def.lhs || '左边';
  const right = sides[1] || '右边';
  return (
    <svg class="def-svg" viewBox="0 0 1000 400" role="img" aria-label={`新定义图示：${def.formula || def.term}`}>
      <text x="30" y="40" class="def-svg-title">看懂新定义 ·「{def.term}」</text>
      <rect x="90" y="150" width="300" height="100" rx="18" fill="#eef4ff" stroke="#1d4ed8" stroke-width="3" />
      <text x="240" y="214" text-anchor="middle" class="def-svg-formula">{left}</text>
      <text x="470" y="222" text-anchor="middle" class="def-svg-eq">=</text>
      <rect x="540" y="150" width="370" height="100" rx="18" fill="#fff7e6" stroke="#b45309" stroke-width="3" />
      <text x="725" y="214" text-anchor="middle" class="def-svg-formula">{right}</text>
      <text x="500" y="310" text-anchor="middle" class="def-note">等号左边 = 等号右边，才符合「{def.term}」的定义</text>
      <text x="500" y="348" text-anchor="middle" class="def-note">先把题目里的量代进公式，再一步一步算</text>
    </svg>
  );
}

/** 定义文字页：原句 + 新公式 + 逐句翻译 + 关键词 + 最小例子 + 「开始做题」按钮 */
export function DefinitionText({ def, onStart, startLabel }: { def: ProblemDefinition; onStart: () => void; startLabel: string }) {
  return (
    <div class="def-text">
      <div class="def-head">
        <span class="def-tag">第 0 步 · 先读懂新定义</span>
        <b class="def-term">「{def.term}」</b>
      </div>
      <p class="def-sentence"><span class="def-sentence-lbl">定义原句</span>{def.sentence}</p>
      <div class="def-formula"><span class="def-formula-lbl">新公式</span><code>{def.formula || '（见定义原句）'}</code></div>
      <ol class="def-lines">
        {def.lines.map((l, i) => <li key={i}>{l}</li>)}
      </ol>
      {def.keywords && def.keywords.length > 0 && (
        <div class="def-keys">
          <div class="def-sub">容易读错的地方</div>
          <ul>{def.keywords.map((k, i) => <li key={i}>{k}</li>)}</ul>
        </div>
      )}
      {def.example && <p class="def-example">{def.example}</p>}
      <div class="def-start-row">
        <button class="btn primary" onClick={onStart}>{startLabel}</button>
        <span class="muted fine">看懂定义后，再按小问一步一步推导</span>
      </div>
    </div>
  );
}
