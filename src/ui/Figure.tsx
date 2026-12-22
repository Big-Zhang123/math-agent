import { useMemo } from 'preact/hooks';
import type { FigureOp, GhostCard, FigureSpec, MotionSpec } from '../contracts';
import {
  sceneFromSpec, anchorOf, arcPath, arcFromNames, segId, angleColorMap, angleKeyFromId, type Scene, type Vec,
} from '../render/scene';
import { evalMotion, motionTrail } from '../render/motion';
import { expandFigureEvidence } from '../render/evidence';
import { computePanelShifts, makePanelOfPoint, nearestPanel, shiftedBoxes } from '../render/panels';

interface Props {
  spec?: FigureSpec | null;
  activeIds?: string[];
  ops?: FigureOp[];
  ghost?: GhostCard | null;
  ghostsDone?: boolean;
  angleColors?: Record<string, string>;
  /** ## 运动：动态点/线段/角公式 */
  motion?: MotionSpec | null;
  /** 动画当前时间 t；不传时取 motion.time.min */
  motionT?: number;
  height?: number;
}

function splitPointList(s: string | undefined): string[] {
  return (s ?? '').split(',').map(x => x.trim().replace(/^fig:/, '')).filter(Boolean);
}

function parseRayTok(tok: string): { v: string; p: string } | null {
  if (tok.length === 1) return { v: 'O', p: tok };
  if (tok.length === 2) return { v: tok[0], p: tok[1] };
  return null;
}

function GhostLayer({ scene, pos, card, tf }: { scene: Scene; pos: Record<string, Vec>; card: GhostCard; tf?: (names: Array<string | undefined | null>) => string | undefined }) {
  const els: any[] = [];
  const tr = (names: Array<string | undefined | null>) => (tf ? tf(names) : undefined);
  card.ops.forEach((raw, i) => {
    const tokens = raw.match(/"[^"]*"|\S+/g) ?? [];
    const op = tokens[0]; const label = (raw.match(/"([^"]*)"/) ?? [])[1];
    const key = `g${i}`;
    if (op === 'arc' && tokens[1]) {
      const [a, b] = tokens[1].split('>');
      const ra = parseRayTok(a ?? ''), rb = parseRayTok(b ?? '');
      const o = ra && pos[ra.v], pa = ra && pos[ra.p], pb = rb && pos[rb.p];
      if (o && pa && pb) {
        const r = 112 + i * 28; // 同卡多张弧错开半径，避免叠在一起
        const a1 = Math.atan2(pa.y - o.y, pa.x - o.x), a2 = Math.atan2(pb.y - o.y, pb.x - o.x);
        els.push(<g key={key} class="ghost-el" transform={tr([ra.v, ra.p, rb.p])}>
          <path d={arcPath(o, a1, a2, r)} class="ghost-arc" />
          {label && <text x={o.x + Math.cos((a1 + a2) / 2) * (r + 22)} y={o.y + Math.sin((a1 + a2) / 2) * (r + 22)} class="ghost-label" text-anchor="middle">{label}</text>}
        </g>);
      }
    } else if (op === 'split' && tokens[1]) {
      const [name, nStr] = tokens[1].split(':');
      const n = Number(nStr) || 2;
      let v = '', pa = '', pb = '';
      if (name.includes('>')) { const [a, b] = name.split('>'); const ra = parseRayTok(a), rb = parseRayTok(b); v = ra?.v ?? 'O'; pa = ra?.p ?? ''; pb = rb?.p ?? ''; }
      else if (name.length === 3) { v = name[1]; pa = name[0]; pb = name[2]; }
      const o = pos[v], A = pos[pa], B = pos[pb];
      if (o && A && B) {
        const a1 = Math.atan2(A.y - o.y, A.x - o.x), a2 = Math.atan2(B.y - o.y, B.x - o.x);
        const r = 136;
        const trS = tr([v, pa, pb]);
        for (let k = 1; k < n; k++) {
          const ang = a1 + (a2 - a1) * k / n;
          els.push(<line key={`${key}-${k}`} transform={trS} x1={o.x} y1={o.y} x2={o.x + Math.cos(ang) * 178} y2={o.y + Math.sin(ang) * 178} class="ghost-ray" />);
        }
        els.push(<path key={`${key}-a`} transform={trS} d={arcPath(o, a1, a2, r)} class="ghost-arc thin" />);
        els.push(<text key={`${key}-t`} transform={trS} x={o.x + Math.cos((a1 + a2) / 2) * (r + 26)} y={o.y + Math.sin((a1 + a2) / 2) * (r + 26)} class="ghost-label" text-anchor="middle">{n === 2 ? '两半' : `${n} 份`}</text>);
      }
    } else if (op === 'arrow' && tokens[1]) {
      const [a, b] = tokens[1].split('>');
      const pa = pos[a ?? ''], pb = pos[b ?? ''];
      if (pa && pb) {
        const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2 - 26;
        els.push(<g key={key} class="ghost-el" transform={tr([a, b])}>
          <line x1={pa.x} y1={pa.y} x2={pb.x} y2={pb.y} class="ghost-arrow" marker-end="url(#ghost-arrowhead)" />
          {label && <text x={mx} y={my} class="ghost-label" text-anchor="middle">{label}</text>}
        </g>);
      }
    } else if (op === 'brace' && tokens[1]) {
      const [a, b] = tokens[1].split('>');
      const pa = pos[a ?? ''], pb = pos[b ?? ''];
      if (pa && pb) {
        const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2 + 34;
        const dx = pb.x - pa.x, dy = pb.y - pa.y, len = Math.hypot(dx, dy) || 1;
        const nx = -dy / len * 16, ny = dx / len * 16;
        els.push(<g key={key} class="ghost-el" transform={tr([a, b])}>
          <path d={`M ${pa.x} ${pa.y} q ${dx * 0.25 + nx} ${dy * 0.25 + ny} ${dx * 0.5} ${dy * 0.5} q ${dx * 0.25 - nx} ${dy * 0.25 - ny} ${dx * 0.5} ${dy * 0.5}`} class="ghost-arc" fill="none" />
          {label && <text x={mx} y={my + (ny > 0 ? 14 : -6)} class="ghost-label" text-anchor="middle">{label}</text>}
        </g>);
      }
    } else if (op === 'move' && tokens[1]) {
      const [a, b] = tokens[1].split('->');
      const pa = pos[a?.trim() ?? ''], pb = pos[(b ?? '').trim()];
      if (pa && pb) els.push(<g key={key} class="ghost-el" transform={tr([a, b])}><line x1={pa.x} y1={pa.y} x2={pb.x} y2={pb.y} class="ghost-arrow dashed" marker-end="url(#ghost-arrowhead)" />{label && <text x={(pa.x + pb.x) / 2} y={(pa.y + pb.y) / 2 - 12} class="ghost-label" text-anchor="middle">{label}</text>}</g>);
    } else if (op === 'tag') {
      const at = /at=([\d.]+),([\d.]+)/.exec(raw);
      if (at && label) els.push(<text key={key} transform={tr([])} x={Number(at[1]) * scene.width} y={Number(at[2]) * scene.height} class="ghost-label big" text-anchor="middle">{label}</text>);
    }
  });
  return <g class="ghost-layer">{els}</g>;
}

export function Figure({ spec, activeIds = [], ops = [], ghost = null, angleColors, motion = null, motionT, height = 300 }: Props) {
  const scene = useMemo(() => sceneFromSpec(spec), [spec]);
  // 当前推导/思路卡关联的图上证据（角 → 两边+顶点+弧；线段 → 两端点+刻度；射线 → 顶点+方向点）
  const active = useMemo(() => expandFigureEvidence(activeIds, spec), [activeIds, spec]);
  const activeAngleKeys = useMemo(() => new Set([...active].map(x => angleKeyFromId(x)).filter((x): x is string => !!x)), [active]);
  const focusMode = active.size > 0;
  /** 元素是否处于「亮」状态：自身被引用，或与引用的角是同一个角（弧/度数/脉冲同色同亮） */
  const isOn = (id: string): boolean => {
    if (active.has(id)) return true;
    const k = angleKeyFromId(id);
    return !!k && activeAngleKeys.has(k);
  };
  const autoColors = useMemo(() => angleColorMap(spec, [ops]), [spec, ops]);
  const colors = angleColors ?? autoColors;
  const motionState = useMemo(
    () => (motion ? evalMotion(motion, motionT ?? motion.time.min, scene.pos) : null),
    [motion, motionT, scene],
  );
  const motionPointIds = useMemo(() => new Set((motion?.points ?? []).map(p => p.id)), [motion]);
  // 思路动画层也要跟着动态几何实时动：用当前 t 下动点的位置覆盖静态坐标
  const ghostPos = useMemo(() => {
    if (!motionState) return scene.pos;
    const p: Record<string, Vec> = { ...scene.pos };
    for (const mp of motionState.points) p[mp.id] = { x: mp.x, y: mp.y };
    return p;
  }, [scene, motionState]);
  const angleColor = (id: string, fallback: string): string => {
    const k = angleKeyFromId(id);
    return (k && colors[k]) || fallback;
  };
  // 动态多图例防重叠：把运动轨迹（含转到平角的位置）算进它所属图例的占地，再把图例横向拉开
  const trailAll = useMemo(() => (motion ? motionTrail(motion, 72) : []), [motion]);
  const panelLayout = useMemo(() => computePanelShifts(scene.panels, trailAll, motion), [scene, trailAll, motion]);
  const panelOfPoint = useMemo(() => makePanelOfPoint(scene.panels), [scene]);
  const shiftOfPanel = (idx: number): [number, number] => (idx >= 0 && panelLayout.dx[idx] !== undefined ? [panelLayout.dx[idx] || 0, panelLayout.dy[idx] || 0] : [0, 0]);
  const shiftForNames = (names: Array<string | undefined | null>): [number, number] => {
    for (const n of names) {
      if (!n) continue;
      const idx = panelOfPoint(String(n).replace(/^(fig:|pt_)/, ''));
      if (idx >= 0) return shiftOfPanel(idx);
    }
    if (motion && panelLayout.movingIndex >= 0) return shiftOfPanel(panelLayout.movingIndex);
    return [0, 0];
  };
  const tf = (names: Array<string | undefined | null>): string | undefined => {
    const [dx, dy] = shiftForNames(names);
    return dx || dy ? `translate(${dx} ${dy})` : undefined;
  };
  const anchorName = (id: string): string => {
    const base = id.replace(/^fig:/, '');
    let m: RegExpExecArray | null;
    if ((m = /^arc_([A-Za-z])([A-Za-z])([A-Za-z])$/.exec(base))) return m[2];
    if ((m = /^pt_([A-Za-z])$/.exec(base))) return m[1];
    if ((m = /^(?:ray|seg)_([A-Za-z])([A-Za-z])$/.exec(base))) return m[1];
    return base;
  };
  const tfAnchor = (id: string): string | undefined => tf([anchorName(id)]);
  const shiftForText = (t: { text: string; x: number; y: number }): [number, number] => {
    const ptIdx = panelOfPoint(t.text.trim());
    if (ptIdx >= 0) return shiftOfPanel(ptIdx);
    const near = nearestPanel(scene.panels, t.x, t.y);
    return near >= 0 ? shiftOfPanel(near) : [0, 0];
  };
  const movingShift = panelLayout.movingIndex >= 0 ? shiftOfPanel(panelLayout.movingIndex) : [0, 0] as [number, number];
  const movedCaptions = panelLayout.moved && scene.panels && panelLayout.expanded.length === scene.panels.length
    ? shiftedBoxes(scene.panels, panelLayout.expanded, panelLayout.dx, panelLayout.dy) : null;
  // 紧贴图形内容的视野：避免“大框里画很小一团”，图与标注能占满画板
  const vb = useMemo(() => {
    const pts = scene.points;
    if (!pts.length) return { x: 0, y: 0, w: scene.width, h: scene.height };
    const xs: number[] = [], ys: number[] = [];
    for (const p of pts) { const [dx, dy] = shiftForNames([p.name]); xs.push(p.x + dx); ys.push(p.y + dy); }
    for (const t of trailAll) { const [dx, dy] = shiftForNames([]); xs.push(t.x + dx); ys.push(t.y + dy); }
    const multiMoved = !!movedCaptions;
    let x0 = Math.min(...xs) - 150, x1 = Math.max(...xs) + 150;
    let y0 = Math.min(...ys) - 120, y1 = Math.max(...ys) + 120;
    const minW = 520, minH = 480;
    if (!multiMoved) {
      x0 = Math.max(0, x0); x1 = Math.min(scene.width, x1); y0 = Math.max(0, y0); y1 = Math.min(scene.height, y1);
      if (x1 - x0 < minW) { const mid = (x0 + x1) / 2; x0 = Math.max(0, mid - minW / 2); x1 = Math.min(scene.width, x0 + minW); x0 = Math.max(0, x1 - minW); }
      if (y1 - y0 < minH) { const mid = (y0 + y1) / 2; y0 = Math.max(0, mid - minH / 2); y1 = Math.min(scene.height, y0 + minH); y0 = Math.max(0, y1 - minH); }
    } else {
      if (x1 - x0 < minW) { const mid = (x0 + x1) / 2; x0 = mid - minW / 2; x1 = mid + minW / 2; }
      if (y1 - y0 < minH) { const mid = (y0 + y1) / 2; y0 = mid - minH / 2; y1 = mid + minH / 2; }
    }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  }, [scene, trailAll, panelLayout, movedCaptions]);

  if (!spec || !scene.points.length) {
    return (
      <div class="figure-empty" style={{ height: `${Math.min(height, 220)}px` }}>
        <span>这道题没有图，我会把每一种可能的位置都讲清楚</span>
      </div>
    );
  }

  // 累积执行 @fig 指令（简单可视化：arc / label / tick / badge / pulse / highlight / reveal / hide / split）
  const extraArcs: Array<{ id: string; names: [string, string, string]; text?: string; marks: number; derived: boolean; pulse: boolean }> = [];
  const extraLabels: Array<{ anchor: string; text: string; derived: boolean; pulse: boolean }> = [];
  const ticks: Array<{ seg: string; count: number; derived: boolean }> = [];
  const badges: Array<{ point: string; badge: string }> = [];
  const pulse = new Set<string>();
  const hidden = new Set<string>();
  const derivedIds = new Set<string>();
  const splitArcs: Array<{ id: string; into: number }> = [];

  for (const op of ops) {
    const a = op.args;
    const tone = a.tone ?? 'derived';
    if (op.op === 'arc') {
      const id = a.arc ?? a.target ?? '';
      const names = id.replace(/^arc_/, '').split('');
      if (names.length === 3) extraArcs.push({ id, names: names as [string, string, string], text: a.text, marks: Number(a.marks ?? 1), derived: tone === 'derived', pulse: false });
    } else if (op.op === 'label') {
      if (a.anchor) extraLabels.push({ anchor: a.anchor, text: a.text ?? '', derived: tone === 'derived', pulse: false });
    } else if (op.op === 'tick') {
      const seg = (a.target ?? '').replace(/^seg_/, '');
      if (seg) ticks.push({ seg, count: Number(a.count ?? 1), derived: tone === 'derived' });
    } else if (op.op === 'badge') {
      if (a.point) badges.push({ point: a.point.replace(/^pt_/, ''), badge: a.badge ?? 'midpoint' });
    } else if (op.op === 'pulse') {
      splitPointList(a.ids ?? a.target).forEach(x => pulse.add(x));
    } else if (op.op === 'reveal') {
      splitPointList(a.ids ?? a.target).forEach(x => hidden.delete(x));
    } else if (op.op === 'hide') {
      splitPointList(a.ids ?? a.target).forEach(x => hidden.add(x));
    } else if (op.op === 'split') {
      for (const id of splitPointList(a.target ?? a.ids)) splitArcs.push({ id, into: Number(a.into ?? 2) });
    }
    if (tone === 'derived') {
      for (const k of splitPointList(op.args.ids ?? op.args.target ?? op.args.arc ?? op.args.anchor)) derivedIds.add(k);
    }
  }

  const ink = '#1d1d1f';
  const given = '#b7791f';
  const derived = '#c2410c';
  // 证据高亮用蓝色；角弧保留每个角自己的固定颜色（同色高亮光晕 + 加粗），无关元素变暗
  const activeColor = '#2563eb';
  const DIM = 0.16;

  const renderArc = (key: string, path: string, cls: string, color: string, marks: number, isActive: boolean, dashed = false, dim = false) => (
    <g key={key} class={`${cls} ${isActive ? 'is-active' : ''} ${dim ? 'is-dim' : ''}`}>
      {isActive && <path d={path} fill="none" stroke={color} stroke-width="16" stroke-linecap="round" opacity="0.28" />}
      {[0, 1, 2].slice(0, Math.max(1, marks)).map(k => (
        <path key={k} d={path} fill="none" stroke={color} stroke-width={(isActive ? 4.8 : 3) - k * 0.4} stroke-linecap="round"
          stroke-dasharray={dashed ? '10 7' : undefined}
          transform={k ? `translate(0 ${k * 7})` : undefined} opacity={k ? 0.8 : 1} />
      ))}
    </g>
  );

  const tickMarks = (seg: string, count: number, color: string) => {
    const r = scene.rays.find(x => x.id === `seg_${seg}` || x.id === segId(seg[0] ?? '', seg[1] ?? ''));
    if (!r) return null;
    const mx = (r.a.x + r.b.x) / 2, my = (r.a.y + r.b.y) / 2;
    const dx = r.b.x - r.a.x, dy = r.b.y - r.a.y, len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    return [0, 1, 2, 3].slice(0, Math.min(4, count)).map(k => {
      const ox = mx + (dx / len) * (k - (Math.min(4, count) - 1) / 2) * 10;
      const oy = my + (dy / len) * (k - (Math.min(4, count) - 1) / 2) * 10;
      return <line key={k} x1={ox - nx * 9} y1={oy - ny * 9} x2={ox + nx * 9} y2={oy + ny * 9} stroke={color} stroke-width="2.2" stroke-linecap="round" />;
    });
  };

  return (
    <div class="figure-wrap" style={{ ['--fig-h' as string]: `${height}px` }}>
      <svg viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`} class="figure-svg" role="img" aria-label="题目图形">
        <defs>
          <marker id="arrowhead" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto" markerUnits="strokeWidth">
            <path d="M0,0 L0,6 L9,3 z" fill={ink} />
          </marker>
          <marker id="ghost-arrowhead" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto" markerUnits="strokeWidth">
            <path d="M0,0 L0,6 L9,3 z" fill="#8a8a8e" />
          </marker>
          <marker id="motion-arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto" markerUnits="strokeWidth">
            <path d="M0,0 L0,6 L9,3 z" fill={derived} />
          </marker>
        </defs>

        {/* 射线 / 直线 / 线段 */}
        {scene.rays.map(r => {
          const id = r.id;
          if (hidden.has(id)) return null;
          const isActive = isOn(id);
          const isDim = focusMode && !isActive;
          const isDerived = derivedIds.has(id);
          const color = isActive ? activeColor : isDerived ? derived : ink;
          return (
            <g key={id} data-id={id} transform={tf([r.from])} class={`fig-ray ${isActive ? 'is-active' : ''} ${isDim ? 'is-dim' : ''}`} opacity={isDim ? DIM : 1}>
              <line x1={r.a.x} y1={r.a.y} x2={r.b.x} y2={r.b.y} stroke={isActive ? 'rgba(37,99,235,0.18)' : 'transparent'} stroke-width={isActive ? 20 : 14} stroke-linecap="round" />
              <line x1={r.a.x} y1={r.a.y} x2={r.b.x} y2={r.b.y} stroke={color} stroke-width={isActive ? 4.2 : isDerived ? 2.6 : 2.2}
                stroke-linecap="round" stroke-dasharray={isDerived ? '7 5' : undefined} />
            </g>
          );
        })}

        {/* 弧（来自 figureSpec） */}
        {scene.arcs.map(arc => {
          const o = scene.pos[arc.at[1]]; if (!o) return null;
          const id = arc.id;
          const isActive = isOn(id);
          const isDim = focusMode && !isActive;
          if (hidden.has(id)) return null;
          const path = arcPath(o, arc.a1, arc.a2, arc.radius);
          const mid = (arc.a1 + arc.a2) / 2;
          const split = splitArcs.find(s => s.id === id);
          const ac = angleColor(id, given);
          return (
            <g key={id} data-id={id} data-angle={angleKeyFromId(id) ?? undefined} transform={tf([arc.at[1]])} class={`fig-arc-group ${isActive ? 'is-active' : ''} ${isDim ? 'is-dim' : ''}`} opacity={isDim ? DIM : 1}>
              {renderArc(id, path, 'fig-arc angle-arc', ac, arc.marks, isActive, false, isDim)}
              {/* 角弧保留固定色；亮度/变暗由外层 group 与光晕控制 */}
              {split && [1, 2].slice(0, Math.max(0, split.into - 1)).map(k => (
                <line key={k} x1={o.x} y1={o.y} x2={o.x + Math.cos(arc.a1 + (arc.a2 - arc.a1) * k / split.into) * (arc.radius + 16)}
                  y2={o.y + Math.sin(arc.a1 + (arc.a2 - arc.a1) * k / split.into) * (arc.radius + 16)} stroke={derived} stroke-width="1.6" stroke-dasharray="3 4" />
              ))}
              {arc.value && <text x={o.x + Math.cos(mid) * (arc.radius + 32)} y={o.y + Math.sin(mid) * (arc.radius + 32) + 6}
                text-anchor="middle" class="fig-value angle-value" fill={ac}>{arc.value}</text>}
            </g>
          );
        })}

        {/* marks */}
        {scene.marks.map(m => {
          const onM = isOn(m.id);
          const dimM = focusMode && !onM;
          if (m.kind === 'rightAngle' && m.refs.length >= 3) {
            const [A, O, B] = m.refs;
            const pa = scene.pos[A], po = scene.pos[O], pb = scene.pos[B];
            if (!pa || !po || !pb) return null;
            const u = { x: (pa.x - po.x) / (Math.hypot(pa.x - po.x, pa.y - po.y) || 1), y: (pa.y - po.y) / (Math.hypot(pa.x - po.x, pa.y - po.y) || 1) };
            const v = { x: (pb.x - po.x) / (Math.hypot(pb.x - po.x, pb.y - po.y) || 1), y: (pb.y - po.y) / (Math.hypot(pb.x - po.x, pb.y - po.y) || 1) };
            const s = 24;
            const p1 = { x: po.x + u.x * s, y: po.y + u.y * s };
            const p2 = { x: po.x + (u.x + v.x) * s, y: po.y + (u.y + v.y) * s };
            const p3 = { x: po.x + v.x * s, y: po.y + v.y * s };
            return <path key={m.id} data-id={m.id} transform={tf([O])} class={`fig-mark ${onM ? 'is-active' : ''} ${dimM ? 'is-dim' : ''}`} opacity={dimM ? DIM : 1} d={`M ${p1.x} ${p1.y} L ${p2.x} ${p2.y} L ${p3.x} ${p3.y}`} fill="none" stroke={onM ? activeColor : given} stroke-width={onM ? 3.6 : 2.2} stroke-linejoin="round" />;
          }
          if (m.kind === 'equalTick') return <g key={m.id} transform={tf([m.refs[0]?.replace(/^seg_/, '')[0]])} class={dimM ? 'is-dim' : ''} opacity={dimM ? DIM : 1}>{tickMarks(m.refs[0]?.replace(/^seg_/, '') ?? '', 1, onM ? activeColor : given)}</g>;
          if (m.kind === 'midpoint') {
            const p = scene.pos[m.refs[0]?.replace(/^pt_/, '') ?? ''];
            if (!p) return null;
            return <circle key={m.id} transform={tf([m.refs[0]?.replace(/^pt_/, '')])} class={dimM ? 'is-dim' : ''} opacity={dimM ? DIM : 1} cx={p.x} cy={p.y} r="5" fill="#fff" stroke={onM ? activeColor : given} stroke-width={onM ? 3.2 : 2.2} />;
          }
          return null;
        })}

        {/* @fig ticks / badges */}
        {ticks.map((t, i) => {
          const onT = isOn(`seg_${t.seg}`) || isOn(`tick_${t.seg}`);
          const dimT = focusMode && !onT;
          return <g key={`tick-${i}`} transform={tf([t.seg[0]])} class={dimT ? 'is-dim' : ''} opacity={dimT ? DIM : 1}>{tickMarks(t.seg, t.count, onT ? activeColor : t.derived ? derived : given)}</g>;
        })}
        {badges.map((b, i) => {
          const p = scene.pos[b.point]; if (!p) return null;
          const onB = isOn(`pt_${b.point}`);
          const dimB = focusMode && !onB;
          return <circle key={`badge-${i}`} transform={tf([b.point])} class={dimB ? 'is-dim' : ''} opacity={dimB ? DIM : 1} cx={p.x} cy={p.y} r="6" fill="#fff" stroke={onB ? activeColor : derived} stroke-width="2.4" />;
        })}

        {/* 点 */}
        {scene.points.map(p => {
          if (hidden.has(p.id) || motionPointIds.has(p.name)) return null;
          const isActive = isOn(p.id);
          const isDim = focusMode && !isActive;
          return (
            <g key={p.id} data-id={p.id} transform={tf([p.name])} class={`fig-point ${isActive ? 'is-active' : ''} ${isDim ? 'is-dim' : ''}`} opacity={isDim ? 0.28 : 1}>
              <circle cx={p.x} cy={p.y} r={isActive ? 6 : 4.2} fill={isActive ? activeColor : ink} />
              {pulse.has(p.id) && <circle cx={p.x} cy={p.y} r="14" fill="none" stroke={isActive ? activeColor : derived} stroke-width="2.2" class="pulse-ring" />}
            </g>
          );
        })}

        {/* 文本标签 */}
        {scene.texts.map(t => {
          const onT = isOn(t.id);
          const dimT = focusMode && !onT;
          const [tdx, tdy] = shiftForText(t);
          return (hidden.has(t.id) || motionPointIds.has(t.text.trim())) ? null : (
            <text key={t.id} transform={tdx || tdy ? `translate(${tdx} ${tdy})` : undefined} x={t.x} y={t.y} class={`fig-label ${onT ? 'is-active' : ''} ${dimT ? 'is-dim' : ''}`} opacity={dimT ? 0.28 : 1} fill={onT ? activeColor : ink}>{t.text}</text>
          );
        })}

        {/* @fig 新增弧 */}
        {extraArcs.map((ea, i) => {
          const o = scene.pos[ea.names[1]], pa = scene.pos[ea.names[0]], pb = scene.pos[ea.names[2]];
          if (!o || !pa || !pb) return null;
          const base = arcFromNames(scene, ea.names);
          if (!base) return null;
          const path = arcPath(o, base.a1, base.a2, base.radius + 24);
          const mid = (base.a1 + base.a2) / 2;
          const ac = angleColor(ea.id, ea.derived ? derived : given);
          const onA = isOn(ea.id);
          const dimA = focusMode && !onA;
          return (
            <g key={`xa-${i}`} transform={tf([ea.names[1]])} class={`${ea.derived ? 'derived-group' : 'given-group'} ${onA ? 'is-active' : ''} ${dimA ? 'is-dim' : ''}`} opacity={dimA ? DIM : 1} data-angle={angleKeyFromId(ea.id) ?? undefined}>
              {renderArc(`xa-${i}`, path, 'fig-arc derived-arc angle-arc', ac, ea.marks, onA, ea.derived, dimA)}
              {ea.text && <text x={o.x + Math.cos(mid) * (base.radius + 56)} y={o.y + Math.sin(mid) * (base.radius + 56) + 6} text-anchor="middle" class="fig-value angle-value" fill={ac}>{ea.text}</text>}
            </g>
          );
        })}

        {/* @fig 新增标签：指向某个角弧时，用这个角的同一种颜色（如 45° 与 ∠MON 的弧同色） */}
        {extraLabels.map((lb, i) => {
          const a = anchorOf(scene, lb.anchor); if (!a) return null;
          const ac = angleColor(lb.anchor, lb.derived ? derived : given);
          const onL = isOn(lb.anchor);
          const dimL = focusMode && !onL;
          return <text key={`xl-${i}`} transform={tfAnchor(lb.anchor)} x={a.x + 20} y={a.y - 14} class={`fig-value angle-value ${onL ? 'is-active' : ''} ${dimL ? 'is-dim' : ''}`} opacity={dimL ? 0.22 : 1} fill={ac} text-anchor="middle" data-anchor={lb.anchor}>{lb.text}</text>;
        })}

        {pulse.size > 0 && [...pulse].map(id => {
          const a = anchorOf(scene, id); if (!a) return null;
          const onP = isOn(id);
          return <circle key={`p-${id}`} transform={tfAnchor(id)} cx={a.x} cy={a.y} r={onP ? 26 : 22} fill="none" stroke={onP ? activeColor : angleColor(id, derived)} stroke-width={onP ? 3.2 : 2.6} class="pulse-ring" />;
        })}

        {/* 动态几何层（## 运动）：公式在 t 时刻算出的点 / 线段 / 角 */}
        {motionState && (
          <g class="motion-layer" transform={movingShift[0] || movingShift[1] ? `translate(${movingShift[0]} ${movingShift[1]})` : undefined}>
            {motionState.segments.map(sg => (
              <line key={`mseg-${sg.id}`} class="motion-seg" data-seg-id={sg.id}
                x1={sg.a.x} y1={sg.a.y} x2={sg.b.x} y2={sg.b.y}
                stroke="#1d4ed8" stroke-width="3.2" stroke-linecap="round" />
            ))}
            {motionState.angles.map(ag => {
              const mid = (ag.a1 + ag.a2) / 2;
              const lr = ag.radius + 38;
              return (
                <g key={`mang-${ag.id}`} class="motion-angle" data-angle-id={ag.id} data-deg={ag.deg.toFixed(1)}>
                  <path d={arcPath(ag.at, ag.a1, ag.a2, ag.radius)} fill="none" stroke="#c2410c" stroke-width="3.4" stroke-linecap="round" />
                  <text x={ag.at.x + Math.cos(mid) * lr} y={ag.at.y + Math.sin(mid) * lr + 8}
                    text-anchor="middle" class="fig-value motion-angle-label" fill="#c2410c">{ag.text}</text>
                </g>
              );
            })}
            {motionState.points.map(mp => (
              <g key={`mpt-${mp.id}`} class="motion-point" data-point-id={mp.id} data-x={mp.x.toFixed(2)} data-y={mp.y.toFixed(2)}>
                <circle cx={mp.x} cy={mp.y} r="11" fill="none" stroke="#1d4ed8" stroke-width="1.6" opacity="0.3" />
                <circle cx={mp.x} cy={mp.y} r="6.2" fill="#1d4ed8" />
                <text x={mp.x + 14} y={mp.y - 14} class="fig-label motion-point-label" fill="#1d4ed8">{mp.label}</text>
              </g>
            ))}
          </g>
        )}

        {/* 多图（图1 / 图2 …）：在各自图形下方标图名，互不混淆 */}
        {scene.panels && scene.panels.length > 1 && (
          <g class="panel-captions">
            {scene.panels.map((p, i) => {
              const cxm = (p.x0 + p.x1) / 2 + (panelLayout.dx[i] || 0);
              // 图名放在字母标签（基线下方约 36px）再往下，避免与点标签叠在一起
              const cym = movedCaptions ? movedCaptions[i].y1 + 86 : Math.min(scene.height - 14, p.y1 + 86);
              return <text key={`cap-${i}`} x={cxm} y={cym} text-anchor="middle" class="fig-panel-caption">{p.caption}</text>;
            })}
          </g>
        )}

        {/* 思路动画层 */}
        {ghost && <GhostLayer scene={scene} pos={ghostPos} card={ghost} tf={tf} />}
      </svg>
    </div>
  );
}
