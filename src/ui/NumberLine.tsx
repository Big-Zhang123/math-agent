// 数轴系统画板：按规定了原点、正方向、单位长度的直线实时绘制数轴（刻度、方向箭头、原点 0、点/动点、点间距离）。
// 不是视频：t 改变时由 App 的翻页动画逐帧驱动，这里每一帧直接按公式算出点的位置并重绘。
import { useMemo } from 'preact/hooks';
import type { NumberLineSpec } from '../contracts';
import { evalFormula } from '../render/motion';

const W = 1000, H = 420, AXIS_Y = 195, LEFT = 72, RIGHT = 928;
const COLORS = ['#1d4ed8', '#0f766e', '#b45309', '#be185d', '#6d28d9', '#15803d'];

function fmt(n: number): string {
  if (!Number.isFinite(n)) return '?';
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
}

export function NumberLine({ spec, t, height = 300 }: { spec?: NumberLineSpec | null; t?: number; height?: number }) {
  const timeMin = spec?.time?.min ?? 0;
  const curT = t ?? timeMin;

  const state = useMemo(() => {
    if (!spec) return null;
    const env: Record<string, number> = { t: curT, pi: Math.PI, PI: Math.PI, e: Math.E };
    const errs: string[] = [];
    for (const [k, expr] of Object.entries(spec.params ?? {})) {
      try { env[k] = evalFormula(expr, env); } catch { errs.push(`@param ${k}`); }
    }
    const axis = spec.axis;
    const span = Math.max(1e-6, axis.max - axis.min);
    const xOf = (v: number) => LEFT + ((v - axis.min) / span) * (RIGHT - LEFT);
    const pts: Array<{ id: string; label: string; value: number; x: number; color: string; err?: string }> = [];
    spec.points.forEach((p, i) => {
      try {
        const v = evalFormula(p.at, env);
        if (!Number.isFinite(v)) throw new Error('nan');
        pts.push({ id: p.id, label: p.label || p.id, value: v, x: Math.max(LEFT - 6, Math.min(RIGHT + 6, xOf(v))), color: COLORS[i % COLORS.length] });
      } catch {
        errs.push(`点 ${p.id} 的公式有误`);
      }
    });
    const segs: Array<{ id: string; a: number; b: number; xa: number; xb: number; dist: number }> = [];
    for (const sgm of spec.segments ?? []) {
      const a = pts.find(p => p.id === sgm.from), b = pts.find(p => p.id === sgm.to);
      if (a && b) segs.push({ id: sgm.id, a: a.value, b: b.value, xa: a.x, xb: b.x, dist: Math.abs(b.value - a.value) });
    }
    return { axis, xOf, pts, segs, errs };
  }, [spec, curT]);

  if (!spec || !state) {
    return <div class="figure-empty" style={{ height: `${Math.min(height, 220)}px` }}><span>正在生成数轴…</span></div>;
  }
  const { axis, xOf, pts, segs, errs } = state;
  const step = axis.step > 0 ? axis.step : 1;
  const ticks: number[] = [];
  const start = Math.ceil((axis.min - 1e-9) / step) * step;
  const maxTicks = 80;
  for (let v = start, n = 0; v <= axis.max + 1e-9 && n < maxTicks; v += step, n++) ticks.push(Math.round(v * 1e6) / 1e6);
  const showEvery = ticks.length > 26 ? Math.ceil(ticks.length / 22) : 1;
  const originIn = axis.origin >= axis.min - 1e-9 && axis.origin <= axis.max + 1e-9;
  const zeroX = xOf(originIn ? axis.origin : 0);
  // 点标签错行：避免相邻点标签重叠
  const sorted = [...pts].sort((a, b) => a.x - b.x);
  const rowOf = new Map<string, number>();
  const lastX: number[] = [-999, -999];
  for (const p of sorted) {
    let row = 0;
    for (let r = 0; r < 2; r++) if (p.x - lastX[r] > 86) { row = r; break; }
    rowOf.set(p.id, row); lastX[row] = p.x;
  }
  const arrowX = RIGHT + 4;

  return (
    <div class="figure-wrap nl-wrap" style={{ ['--fig-h' as string]: `${height}px` }}>
      <svg viewBox={`0 0 ${W} ${H}`} class="figure-svg nl-svg" role="img" aria-label="数轴">
        <defs>
          <marker id="nl-arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto" markerUnits="strokeWidth">
            <path d="M0,0 L0,6 L9,3 z" fill="#1d1d1f" />
          </marker>
        </defs>
        {/* 顶部说明：数轴三要素（原点、正方向、单位长度） */}
        <text x={24} y={30} class="nl-meta">数轴：原点 {fmt(axis.origin)} · 正方向向右 · 单位长度 {fmt(axis.unit)}</text>
        {spec.time && <text x={W - 24} y={30} text-anchor="end" class="nl-time">t = {curT.toFixed(2)} {spec.time.unit}</text>}
        {/* 单位长度示意（原点 → 原点+单位） */}
        {originIn && axis.origin + axis.unit <= axis.max + 1e-9 && (
          <g class="nl-unit">
            <line x1={xOf(axis.origin)} y1={62} x2={xOf(axis.origin + axis.unit)} y2={62} stroke="#6b6b70" stroke-width="1.6" />
            <line x1={xOf(axis.origin)} y1={56} x2={xOf(axis.origin)} y2={68} stroke="#6b6b70" stroke-width="1.6" />
            <line x1={xOf(axis.origin + axis.unit)} y1={56} x2={xOf(axis.origin + axis.unit)} y2={68} stroke="#6b6b70" stroke-width="1.6" />
            <text x={(xOf(axis.origin) + xOf(axis.origin + axis.unit)) / 2} y={52} text-anchor="middle" class="nl-unit-label">单位长度 {fmt(axis.unit)}</text>
          </g>
        )}
        {/* 数轴直线 + 正方向箭头（向右） */}
        <line x1={xOf(axis.min)} y1={AXIS_Y} x2={arrowX} y2={AXIS_Y} stroke="#1d1d1f" stroke-width="3" marker-end="url(#nl-arrow)" />
        {/* 刻度与数字 */}
        {ticks.map((v, i) => {
          const x = xOf(v);
          const isOrigin = originIn && Math.abs(v - axis.origin) < 1e-9;
          const label = (i % showEvery === 0) || isOrigin;
          return (
            <g key={`tick-${i}`} class={`nl-tick ${isOrigin ? 'is-origin' : ''}`}>
              <line x1={x} y1={AXIS_Y - (isOrigin ? 11 : 7)} x2={x} y2={AXIS_Y + (isOrigin ? 11 : 7)} stroke="#1d1d1f" stroke-width={isOrigin ? 3 : 1.8} />
              {label && <text x={x} y={AXIS_Y + 34} text-anchor="middle" class={`nl-tick-label ${isOrigin ? 'is-origin' : ''}`}>{fmt(v)}</text>}
            </g>
          );
        })}
        {originIn && <circle cx={zeroX} cy={AXIS_Y} r="4" fill="#1d1d1f" />}
        {/* 两点间线段（距离） */}
        {segs.map((s, i) => {
          const y = AXIS_Y + 92 + i * 34;
          const x1 = Math.min(s.xa, s.xb), x2 = Math.max(s.xa, s.xb);
          return (
            <g key={`seg-${i}`} class="nl-seg">
              <line x1={x1} y1={y} x2={x2} y2={y} stroke="#0f766e" stroke-width="2.2" />
              <line x1={x1} y1={y - 7} x2={x1} y2={y + 7} stroke="#0f766e" stroke-width="2.2" />
              <line x1={x2} y1={y - 7} x2={x2} y2={y + 7} stroke="#0f766e" stroke-width="2.2" />
              <text x={(x1 + x2) / 2} y={y - 10} text-anchor="middle" class="nl-seg-label">距离 = {fmt(s.dist)}</text>
            </g>
          );
        })}
        {/* 点（静态 / 动点按公式实时定位） */}
        {pts.map(p => {
          const row = rowOf.get(p.id) ?? 0;
          const ly = AXIS_Y - 42 - row * 34;
          return (
            <g key={p.id} class="nl-point" data-point-id={p.id} data-value={fmt(p.value)}>
              <line x1={p.x} y1={ly + 8} x2={p.x} y2={AXIS_Y - 6} stroke={p.color} stroke-width="1.2" stroke-dasharray="3 4" opacity="0.7" />
              <circle cx={p.x} cy={AXIS_Y} r="7" fill={p.color} stroke="#fff" stroke-width="2" />
              <text x={p.x} y={ly} text-anchor="middle" class="nl-point-label" fill={p.color}>{p.label}</text>
              <text x={p.x} y={AXIS_Y + 58} text-anchor="middle" class="nl-point-value" fill={p.color}>{fmt(p.value)}</text>
            </g>
          );
        })}
        {errs.length > 0 && <text x={24} y={H - 14} class="nl-err">数轴公式有误：{errs.join('；')}</text>}
      </svg>
    </div>
  );
}
