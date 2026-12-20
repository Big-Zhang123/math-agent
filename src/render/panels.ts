// 多图例（图1 / 图2 …）在动态题里的防重叠排布：
// 动态角度/动点题的射线可能一直转到平角（180°）甚至更大，运动轨迹会扫到相邻图例的区域。
// 这里把「运动轨迹的包围盒」也算进它所属图例的占地范围，再把各图例沿水平方向拉开足够间距，
// 保证运动到任何时刻（包括平角）都不会压到另一张图例上。非动态题不做任何移动，保持原布局。
import type { MotionSpec } from '../contracts';
import type { RectBox, Vec } from './geometry';
import type { Scene, ScenePanel } from './scene';

export interface PanelLayout {
  /** 每个图例的水平/垂直平移量（与传入 panels 顺序一致；不需要移动时全为 0） */
  dx: number[];
  dy: number[];
  /** 每个图例让出的占地范围（含射线延长/标签/运动轨迹的余量，未平移前的坐标） */
  expanded: RectBox[];
  /** 运动轨迹归属的图例下标（-1 表示没有动态元素） */
  movingIndex: number;
  /** 是否真的移动了某些图例 */
  moved: boolean;
}

/** 射线/标签/弧在点包围盒之外还会画出去一些，再加运动轨迹的外扩余量 */
const PANEL_PAD = 110;
const TRAIL_PAD = 120;
/** 相邻图例占地范围之间至少留出的空隙（像素，viewBox 坐标系） */
const PANEL_GAP = 36;

const union = (a: RectBox, b: RectBox): RectBox => ({
  x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0),
  x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1),
});

export function boxesOverlap(a: RectBox, b: RectBox, gap = 0): boolean {
  return a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;
}

export function expandedPanelBoxes(panels: ScenePanel[], trail: Vec[], motion: MotionSpec | null | undefined, pad = PANEL_PAD, trailPad = TRAIL_PAD): { boxes: RectBox[]; movingIndex: number } {
  const base: RectBox[] = panels.map(p => ({ x0: p.x0 - pad, y0: p.y0 - pad, x1: p.x1 + pad, y1: p.y1 + pad }));
  if (!motion) return { boxes: base, movingIndex: -1 };
  // 运动参照的静态点（线段两端、角的顶点/边、动点同名静态点）落在哪个图例，运动就属于哪张图
  const anchors = new Set<string>();
  for (const s of motion.segments ?? []) { anchors.add(s.from); anchors.add(s.to); }
  for (const a of motion.angles ?? []) { anchors.add(a.at); anchors.add(a.from); anchors.add(a.to); }
  for (const p of motion.points ?? []) anchors.add(p.id);
  let movingIndex = -1, best = 0;
  panels.forEach((p, i) => {
    const score = (p.pointIds ?? []).filter(id => anchors.has(id)).length;
    if (score > best) { best = score; movingIndex = i; }
  });
  // 没有重合的静态点名（比如动点全用新字母）：按轨迹包围盒中心找最近的图例
  if (movingIndex < 0 && trail.length) {
    const cx = trail.reduce((s, p) => s + p.x, 0) / trail.length;
    const cy = trail.reduce((s, p) => s + p.y, 0) / trail.length;
    let bestD = Infinity;
    panels.forEach((p, i) => {
      const d = Math.hypot((p.x0 + p.x1) / 2 - cx, (p.y0 + p.y1) / 2 - cy);
      if (d < bestD) { bestD = d; movingIndex = i; }
    });
  }
  if (movingIndex < 0) movingIndex = panels.length - 1;
  if (trail.length) {
    const tx0 = Math.min(...trail.map(p => p.x)) - trailPad;
    const tx1 = Math.max(...trail.map(p => p.x)) + trailPad;
    const ty0 = Math.min(...trail.map(p => p.y)) - trailPad;
    const ty1 = Math.max(...trail.map(p => p.y)) + trailPad;
    base[movingIndex] = union(base[movingIndex], { x0: tx0, y0: ty0, x1: tx1, y1: ty1 });
  }
  return { boxes: base, movingIndex };
}

/**
 * 计算各图例的平移量：如果运动轨迹（含平角等极端位置）会侵入别的图例，就把各图例按水平方向重新排开。
 * 已经互不重叠时全部为 0，不改变原布局。
 */
export function computePanelShifts(panels: ScenePanel[] | undefined, trail: Vec[], motion: MotionSpec | null | undefined, gap = PANEL_GAP): PanelLayout {
  const n = panels?.length ?? 0;
  const zero: PanelLayout = { dx: new Array(n).fill(0), dy: new Array(n).fill(0), expanded: [], movingIndex: -1, moved: false };
  if (!panels || n < 2 || !motion) return zero;
  const { boxes, movingIndex } = expandedPanelBoxes(panels, trail, motion);
  zero.movingIndex = movingIndex;
  zero.expanded = boxes;
  // 检查任意两张图例的占地范围是否相碰（留出 gap 空隙）
  let clash = false;
  for (let i = 0; i < n && !clash; i++) for (let j = i + 1; j < n; j++) {
    if (boxesOverlap(boxes[i], boxes[j], gap)) { clash = true; break; }
  }
  if (!clash) return zero;
  // 按原始从左到右的顺序水平排开：每张图例占满自己的「含运动轨迹」宽度，中间留 gap
  const order = panels.map((_, i) => i).sort((a, b) => ((panels[a].x0 + panels[a].x1) / 2) - ((panels[b].x0 + panels[b].x1) / 2));
  const dx = new Array(n).fill(0), dy = new Array(n).fill(0);
  let cursor = boxes[order[0]].x0;
  for (const idx of order) {
    const b = boxes[idx];
    dx[idx] = cursor - b.x0;
    cursor = (b.x1 + dx[idx]) + gap;
  }
  // 垂直方向保持原位（同一水平线），不改变原有朝向；
  return { dx, dy, expanded: boxes, movingIndex, moved: true };
}

/** 平移后的图例区域（给图名定位与取景用）。 */
export function shiftedBoxes(panels: ScenePanel[], expanded: RectBox[], dx: number[], dy: number[]): RectBox[] {
  return panels.map((_, i) => ({ x0: expanded[i].x0 + dx[i], y0: expanded[i].y0 + dy[i], x1: expanded[i].x1 + dx[i], y1: expanded[i].y1 + dy[i] }));
}

/** 取某点所属图例下标的工具（没有多图/点不在任何 panel 里返回 -1）。 */
export function makePanelOfPoint(panels: ScenePanel[] | undefined): (name: string) => number {
  const map: Record<string, number> = {};
  (panels ?? []).forEach((p, i) => { for (const id of p.pointIds ?? []) map[id] = i; });
  return (name: string) => (name in map ? map[name] : -1);
}

export function nearestPanel(panels: ScenePanel[] | undefined, x: number, y: number): number {
  if (!panels?.length) return -1;
  let best = -1, bestD = Infinity;
  panels.forEach((p, i) => {
    const cx = Math.min(Math.max(x, p.x0), p.x1), cy = Math.min(Math.max(y, p.y0), p.y1);
    const d = Math.hypot(x - cx, y - cy);
    if (d < bestD) { bestD = d; best = i; }
  });
  return best;
}

export type { Scene };
