import type { FigureSpec, FigurePoint, FigureElement, FigureMark, FigureOp } from '../contracts';
import { clipLineToRect, clipRayToRect, type RectBox, type Vec } from './geometry';

export type { Vec } from './geometry';
export interface ScenePoint { id: string; name: string; x: number; y: number; label?: string; }
export interface SceneRay { id: string; type: 'ray' | 'line' | 'segment'; from: string; to: string; a: Vec; b: Vec; segId?: string; }
export interface SceneArc { id: string; type: 'arc'; at: [string, string, string]; value?: string; marks: number; radius: number; a1: number; a2: number; }
export interface SceneMark { id: string; type: 'rightAngle' | 'equalTick' | 'midpoint' | 'trisect' | 'parallelArrow' | 'equalArc'; kind: string; refs: string[]; }
/** 图中互不相连的若干个图（如「图1」「图2」）；用于分开裁剪射线范围并画出图名 */
export interface ScenePanel { pointIds: string[]; x0: number; x1: number; y0: number; y1: number; caption: string; }
export interface Scene {
  width: number; height: number;
  points: ScenePoint[];
  rays: SceneRay[];
  arcs: SceneArc[];
  marks: SceneMark[];
  texts: Array<{ id: string; text: string; x: number; y: number }>;
  idSet: Set<string>;
  pos: Record<string, Vec>;
  panels?: ScenePanel[];
}

export const VIEW_W = 1000;
export const VIEW_H = 760;

function isPrinted(src?: string): boolean {
  return src === undefined || src === null || src === 'printed';
}

export function ptId(name: string) { return `pt_${name}`; }
export function rayId(from: string, through: string) { return `ray_${from}${through}`; }
export function segId(a: string, b: string) { return `seg_${a}${b}`; }
export function arcId(at: [string, string, string]) { return `arc_${at[0]}${at[1]}${at[2]}`; }

// ---- 每个角一种固定颜色：同一个角的弧和度数标签同色；不同角颜色不同 ----
export const ANGLE_COLORS = ['#15803d', '#1d4ed8', '#be185d', '#0f766e', '#6d28d9', '#b45309', '#0e7490', '#9f1239'];

/** 角名归一化：两边字母排序，使 ∠BON 与 ∠NOB 视为同一个角。 */
export function angleKeyFromAt(at: [string, string, string]): string {
  return `${[at[0], at[2]].sort().join('')}@${at[1]}`;
}
export function angleKeyFromId(id: string): string | null {
  const base = id.replace(/^fig:/, '').trim();
  const m = /^arc_([A-Za-z])([A-Za-z])([A-Za-z])$/.exec(base);
  if (!m) return null;
  return angleKeyFromAt([m[1], m[2], m[3]]);
}
/**
 * 给图中的角分配颜色：先给会被 @fig 新画/标注的角（通常是结论角，按步骤顺序），
 * 再给原图上已有的已知角。传入全部解法的 @fig 列表时，各解法里同一个角颜色保持一致。
 */
export function angleColorMap(spec: FigureSpec | null | undefined, opLists: FigureOp[][] = []): Record<string, string> {
  const map: Record<string, string> = {};
  const add = (key: string | null) => {
    if (!key || key in map) return;
    map[key] = ANGLE_COLORS[Object.keys(map).length % ANGLE_COLORS.length];
  };
  for (const ops of opLists) for (const op of ops) {
    if (op.op === 'arc') add(angleKeyFromId(op.args.arc ?? op.args.target ?? ''));
    else if (op.op === 'label') add(angleKeyFromId(op.args.anchor ?? ''));
    else if (op.op === 'pulse' || op.op === 'highlight') {
      for (const id of (op.args.ids ?? op.args.target ?? '').split(',')) add(angleKeyFromId(id.trim()));
    }
  }
  for (const el of spec?.elements ?? []) {
    if (el.type === 'angleArc' && el.at) add(angleKeyFromAt(el.at));
  }
  return map;
}

/** 从 p 指向 q 的方向延长到“刚好越过 q 再多 extra”的位置，并把端点收进画布。 */
function along(p: Vec, q: Vec, extra = 78): Vec {
  const dx = q.x - p.x, dy = q.y - p.y;
  const len = Math.hypot(dx, dy) || 1;
  let k = (len + extra) / len;
  // 收进画布边界（留 10 的边距）
  if (dx > 0) k = Math.min(k, (VIEW_W - 10 - p.x) / dx);
  if (dx < 0) k = Math.min(k, (10 - p.x) / dx);
  if (dy > 0) k = Math.min(k, (VIEW_H - 10 - p.y) / dy);
  if (dy < 0) k = Math.min(k, (10 - p.y) / dy);
  k = Math.max(k, 0.2);
  return { x: p.x + dx * k, y: p.y + dy * k };
}

/** 只有 source==='printed'（或未标 source）的图元会进入场景；handwritten/uncertain 一律丢弃。 */
export function sceneFromSpec(spec: FigureSpec | null | undefined): Scene {
  const scene: Scene = { width: VIEW_W, height: VIEW_H, points: [], rays: [], arcs: [], marks: [], texts: [], idSet: new Set(), pos: {} };
  if (!spec) return scene;
  const pos: Record<string, Vec> = {};
  for (const p of spec.points ?? []) {
    if (!isPrinted(p.source)) continue;
    const v = { x: p.x * VIEW_W, y: p.y * VIEW_H };
    pos[p.id] = v;
    scene.pos[p.id] = v;
    // 辅助定位点（如确定无限直线方向的第二点）只进 pos 供裁剪/射线用，不画成点、不标字母
    if (p.hidden) continue;
    scene.points.push({ id: ptId(p.id), name: p.id, x: v.x, y: v.y, label: p.label ?? p.id });
    scene.idSet.add(ptId(p.id));
  }
  const names = Object.keys(pos);
  // ---- 把互不相连的图分成不同连通块（例如「图1」和「图2」）：各自裁剪射线/直线，互不越界 ----
  const parent: Record<string, string> = {};
  for (const n of names) parent[n] = n;
  const find = (x: string): string => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) { const nx = parent[x]; parent[x] = r; x = nx; }
    return r;
  };
  const unite = (a?: string, b?: string) => {
    if (!a || !b || parent[a] === undefined || parent[b] === undefined) return;
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };
  const uniteMany = (arr: Array<string | undefined>) => {
    const valid = arr.filter((x): x is string => !!x && parent[x] !== undefined);
    for (let i = 1; i < valid.length; i++) unite(valid[0], valid[i]);
  };
  const refNames = (ref: string): string[] => {
    const s = ref.replace(/^(fig:|seg_|arc_|ray_|line_|right_|tick_|midpoint_|trisect_|parallelArrow_|equalArc_|equalTick_|label_|pt_)/, '');
    return names.filter(n => (n.length === 1 ? s.includes(n) : (s === n || s.includes(n))));
  };
  const printedEls = (spec.elements ?? []).filter(el => isPrinted(el.source));
  for (const el of printedEls) {
    if (el.type === 'ray' || el.type === 'line') unite(el.from, el.through);
    else if (el.type === 'segment') unite(el.from, el.to);
    else if (el.type === 'angleArc' && el.at) uniteMany(el.at);
  }
  for (const m of spec.marks ?? []) {
    if (!isPrinted(m.source)) continue;
    for (const ref of m.refs ?? []) uniteMany(refNames(ref));
  }
  const comps: Record<string, { names: string[]; x0: number; y0: number; x1: number; y1: number; hasEl: boolean }> = {};
  for (const n of names) {
    const r = find(n); const p = pos[n];
    const c = (comps[r] ??= { names: [], x0: p.x, y0: p.y, x1: p.x, y1: p.y, hasEl: false });
    c.names.push(n); c.x0 = Math.min(c.x0, p.x); c.y0 = Math.min(c.y0, p.y); c.x1 = Math.max(c.x1, p.x); c.y1 = Math.max(c.y1, p.y);
  }
  for (const el of printedEls) {
    const anchor = el.type === 'angleArc' ? el.at?.[1] : el.from;
    if (anchor && parent[anchor] !== undefined) { const c = comps[find(anchor)]; if (c) c.hasEl = true; }
  }
  // 某条射线/直线所在连通块的裁剪框：点的包围盒向外扩 96，避免图1的射线一路画进图2
  const clipFor = (name?: string): RectBox => {
    const pad = 96;
    if (!name || parent[name] === undefined) return { x0: 10, y0: 10, x1: VIEW_W - 10, y1: VIEW_H - 10 };
    const c = comps[find(name)];
    if (!c) return { x0: 10, y0: 10, x1: VIEW_W - 10, y1: VIEW_H - 10 };
    return { x0: Math.max(10, c.x0 - pad), y0: Math.max(10, c.y0 - pad), x1: Math.min(VIEW_W - 10, c.x1 + pad), y1: Math.min(VIEW_H - 10, c.y1 + pad) };
  };

  for (const el of spec.elements ?? []) {
    if (!isPrinted(el.source)) continue;
    if (el.type === 'ray' || el.type === 'line') {
      const a = pos[el.from ?? '']; const t = pos[el.through ?? ''];
      if (!a || !t) continue;
      // 用解析裁剪把射线/直线精确裁到「所在连通块」的边界：图1的射线不会延伸进图2，交点位置也没有目测误差
      const clip = clipFor(el.from);
      let b: Vec | null;
      if (el.type === 'ray') {
        b = clipRayToRect(a, t, clip);
      } else {
        const seg = clipLineToRect(a, t, clip);
        b = seg ? (Math.hypot(seg[0].x - a.x, seg[0].y - a.y) > Math.hypot(seg[1].x - a.x, seg[1].y - a.y) ? seg[0] : seg[1]) : null;
      }
      if (!b) continue;
      const id = el.type === 'ray' ? rayId(el.from!, el.through!) : `line_${el.from}${el.through}`;
      scene.rays.push({ id, type: el.type, from: el.from!, to: el.through!, a, b, segId: undefined });
      scene.idSet.add(id);
    } else if (el.type === 'segment') {
      const a = pos[el.from ?? '']; const b = pos[el.to ?? ''];
      if (!a || !b) continue;
      const id = segId(el.from!, el.to!);
      scene.rays.push({ id, type: 'segment', from: el.from!, to: el.to!, a, b, segId: id });
      scene.idSet.add(id);
    } else if (el.type === 'angleArc' && el.at) {
      const [A, O, B] = el.at;
      const pa = pos[A], po = pos[O], pb = pos[B];
      if (!pa || !po || !pb) continue;
      const solveArc = makeArc(atOf(pa, po, pb), el.marks ?? 1);
      const id = arcId(el.at);
      scene.arcs.push({ id, type: 'arc', at: el.at, value: el.value, ...solveArc });
      scene.idSet.add(id);
    }
  }
  for (const m of spec.marks ?? []) {
    if (!isPrinted(m.source)) continue;
    addMark(scene, m);
  }
  let ti = 0;
  for (const tx of spec.texts ?? []) {
    if (typeof tx === 'string') {
      // 纯字符串标签：找同名点，放点旁
      const p = scene.points.find(pt => pt.name === tx);
      if (p) scene.texts.push({ id: `label_${tx}_${ti++}`, text: tx, x: p.x + 12, y: p.y - 12 });
    } else if (isPrinted(tx.source)) {
      scene.texts.push({ id: `label_${ti++}`, text: tx.text, x: tx.x * VIEW_W, y: tx.y * VIEW_H });
    }
  }
  // 点名（没给 texts 时自动生成）
  if (!scene.texts.length) {
    for (const p of scene.points) scene.texts.push({ id: `label_${p.name}`, text: p.label ?? p.name, x: p.x + 12, y: p.y - 12 });
  }
  for (const t of scene.texts) scene.idSet.add(t.id);

  // ---- 多图（图1 / 图2 …）：把「图1」「图2」等标题统一交给面板标题绘制，并记录各图区域 ----
  const multi = Object.values(comps).filter(c => c.names.length >= 2 || c.hasEl);
  if (multi.length > 1) {
    multi.sort((a, b) => ((a.x0 + a.x1) / 2) - ((b.x0 + b.x1) / 2));
    const capRe = /^(?:(?:图|Figure|Fig\.?)\s*[0-9０-９一二三四五六七八九十]+|备用图)$/i;
    const caps = scene.texts.filter(t => capRe.test(t.text.trim())).slice().sort((a, b) => a.x - b.x);
    if (caps.length) {
      const capIds = new Set(caps.map(c => c.id));
      scene.texts = scene.texts.filter(t => !capIds.has(t.id));
      for (const id of capIds) scene.idSet.delete(id);
    }
    const usedCap = new Set<number>();
    const captions = multi.map((c, i) => {
      const cx = (c.x0 + c.x1) / 2;
      let best = -1, bestD = Infinity;
      caps.forEach((cap, ci) => {
        if (usedCap.has(ci)) return;
        const d = Math.abs(cap.x - cx);
        if (d < bestD) { bestD = d; best = ci; }
      });
      if (best >= 0 && bestD <= 320) { usedCap.add(best); return caps[best].text.trim(); }
      return `图${i + 1}`;
    });
    scene.panels = multi.map((c, i) => ({ pointIds: c.names, x0: c.x0, x1: c.x1, y0: c.y0, y1: c.y1, caption: captions[i] }));
  }
  return scene;
}

export function sceneIdsFor(spec: FigureSpec | null | undefined): Set<string> {
  return sceneFromSpec(spec).idSet;
}

// 动态模板命名元素（无原图 / deriveOwn 时的骨架 id，供 AI 引用）
export function virtualSceneIds(): Set<string> {
  return new Set<string>([
    'pt_O', 'pt_A', 'pt_B', 'pt_C', 'pt_M', 'pt_N', 'pt_P', 'pt_Q',
    'ray_OA', 'ray_OB', 'ray_OC', 'ray_OM', 'ray_ON', 'ray_OP', 'ray_OQ',
    'seg_AB', 'seg_AC', 'seg_BC', 'seg_AM', 'seg_MB', 'seg_AN', 'seg_NB', 'seg_MN', 'seg_PQ', 'seg_AP', 'seg_BQ', 'seg_AQ', 'seg_BP',
    'arc_AOB', 'arc_AOC', 'arc_BOC', 'arc_AOM', 'arc_MOC', 'arc_CON', 'arc_NOB', 'arc_MON',
    'bisector_OM', 'bisector_ON', 'arrow_P', 'arrow_Q', 'speed_P', 'speed_Q', 'pos_1', 'pos_2', 'label_1', 'label_2',
  ]);
}

function atOf(a: Vec, o: Vec, b: Vec): [Vec, Vec, Vec] { return [a, o, b]; }

function makeArc([a, o, b]: [Vec, Vec, Vec], marks: number) {
  let a1 = Math.atan2(a.y - o.y, a.x - o.x);
  let a2 = Math.atan2(b.y - o.y, b.x - o.x);
  // 取小角（<=180°）
  let diff = a2 - a1;
  while (diff > Math.PI) diff -= 2 * Math.PI;
  while (diff < -Math.PI) diff += 2 * Math.PI;
  a2 = a1 + diff;
  const len = Math.min(Math.hypot(a.x - o.x, a.y - o.y), Math.hypot(b.x - o.x, b.y - o.y));
  const radius = Math.max(30, Math.min(74, len * 0.42));
  return { a1, a2, radius, marks };
}

function addMark(scene: Scene, m: FigureMark) {
  for (const ref of m.refs ?? []) {
    if (m.kind === 'rightAngle') {
      // ref 形如 "AOB"（顶点在中间）或角弧 id "arc_AOB"
      let name = ref.replace(/^arc_/, '');
      if (name.length < 3) continue;
      const mid = Math.floor(name.length / 2);
      const O = name[mid]; const A = name.slice(0, mid); const B = name.slice(mid + 1);
      const id = `right_${A}${O}${B}`;
      scene.marks.push({ id, type: 'rightAngle', kind: 'rightAngle', refs: [A, O, B] });
      scene.idSet.add(id);
    } else if (m.kind === 'equalTick' && ref) {
      const id = `tick_${ref}`;
      scene.marks.push({ id, type: 'equalTick', kind: 'equalTick', refs: [ref] });
      scene.idSet.add(id);
    } else {
      const id = `${m.kind}_${ref}`;
      scene.marks.push({ id, type: m.kind === 'equalArc' ? 'equalArc' : m.kind, kind: m.kind, refs: [ref] });
      scene.idSet.add(id);
    }
  }
}

/** 场景找任意 id 的定位点（供 label / pulse 用） */
export function anchorOf(scene: Scene, id: string): Vec | null {
  const base = id.replace(/^fig:/, '');
  if (scene.pos[base]) return scene.pos[base];
  const pt = scene.points.find(p => p.id === base || p.name === base);
  if (pt) return { x: pt.x, y: pt.y };
  const arc = scene.arcs.find(a => a.id === base);
  const names: [string, string, string] | null = arc
    ? arc.at
    : (/^arc_([A-Za-z])([A-Za-z])([A-Za-z])$/.exec(base)?.slice(1) as [string, string, string] | undefined) ?? null;
  if (names) {
    const pa = scene.pos[names[0]], po = scene.pos[names[1]], pb = scene.pos[names[2]];
    if (pa && po && pb) {
      // 由 `@fig arc` 新造的弧不在 scene.arcs 里：现算圆心角，把标签/脉冲放到弧外侧
      const { a1, a2, radius } = makeArc([pa, po, pb], 1);
      const mid = (a1 + a2) / 2;
      const r = radius + 88;
      return { x: po.x + Math.cos(mid) * r, y: po.y + Math.sin(mid) * r };
    }
  }
  return null;
}

/** 由点名序列（如 ["A","O","C"]）求角的标记 */
export function arcFromNames(scene: Scene, names: [string, string, string]): SceneArc | null {
  const pa = scene.pos[names[0]], po = scene.pos[names[1]], pb = scene.pos[names[2]];
  if (!pa || !po || !pb) return null;
  const { a1, a2, radius } = makeArc(atOf(pa, po, pb), 1);
  return { id: arcId(names), type: 'arc', at: names, marks: 1, radius, a1, a2 };
}

export function arcPath(o: Vec, a1: number, a2: number, r: number): string {
  const sx = o.x + Math.cos(a1) * r, sy = o.y + Math.sin(a1) * r;
  const ex = o.x + Math.cos(a2) * r, ey = o.y + Math.sin(a2) * r;
  const large = Math.abs(a2 - a1) > Math.PI ? 1 : 0;
  const sweep = a2 > a1 ? 1 : 0;
  return `M ${sx.toFixed(1)} ${sy.toFixed(1)} A ${r} ${r} 0 ${large} ${sweep} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
}

export function angleDeg(a: Vec, o: Vec, b: Vec): number {
  const a1 = Math.atan2(a.y - o.y, a.x - o.x), a2 = Math.atan2(b.y - o.y, b.x - o.x);
  let d = Math.abs(a1 - a2) * 180 / Math.PI;
  if (d > 180) d = 360 - d;
  return d;
}
