// 图例重绘：识图模型从照片里估读的坐标精度很差，不能直接拿来当画图坐标。
// 这里读取图例构型（FigureSpec.layout：谁在谁内部、射线的绕行顺序、直角、角平分线、中点、长度比例…），
// 再用本地几何约束求解把点重新算到精确位置（坐标只作为「大致朝向/粗细」的初始值，不直接沿用）。
// 解题阶段也会拿到 figureLayoutNotes() 的构型说明，用来判定分类讨论该取哪种情况。
import type { FigureElement, FigureLayout, FigureMark, FigurePoint, FigureSpec, FigureText } from '../contracts';
import { sceneFromSpec, angleDeg } from './scene';

const W = 1000;
const H = 760;
const DEG = Math.PI / 180;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const mod360 = (x: number) => ((x % 360) + 360) % 360;

interface Eq { c: number[]; rhs: number; }

/** 解线性方程组（Kaczmarz 迭代投影），并保持每个间隙 >= min（角度/长度间隙不能为负）。 */
function solveGaps(g0: number[], eqs: Eq[], min: number): number[] {
  const g = g0.slice();
  const n = g.length;
  for (let it = 0; it < 4000; it++) {
    let maxErr = 0;
    for (const eq of eqs) {
      let dot = 0, n2 = 0;
      for (let i = 0; i < n; i++) { const c = eq.c[i] ?? 0; dot += c * g[i]; n2 += c * c; }
      if (n2 < 1e-12) continue;
      const err = dot - eq.rhs;
      if (Math.abs(err) > maxErr) maxErr = Math.abs(err);
      const step = err / n2;
      for (let i = 0; i < n; i++) { const c = eq.c[i] ?? 0; if (c) g[i] = Math.max(min, g[i] - c * step); }
    }
    if (maxErr < 1e-7) break;
  }
  return g;
}

/** 把 [-1,1] 范围的区间 [i, j) 加到方程系数上（i<j）。 */
function addRange(c: number[], i: number, j: number, k: number) {
  for (let t = i; t < j; t++) c[t] = (c[t] ?? 0) + k;
}

function mathAngleDeg(v: { x: number; y: number }, p: { x: number; y: number }): number {
  return Math.atan2(-(p.y - v.y), p.x - v.x) / DEG;
}

function relayoutVertex(spec: FigureSpec, pos: Record<string, { x: number; y: number }>, rule: { at: string; rays: string[] }) {
  const v = pos[rule.at];
  if (!v) return;
  const layout: FigureLayout = spec.layout ?? {};
  // 顶点处射线的逆时针顺序（去掉顶点自身与不存在的点）
  const rays: string[] = [];
  for (const r of rule.rays ?? []) if (r && r !== rule.at && pos[r] && !rays.includes(r)) rays.push(r);
  // 角平分线射线如果没写进顺序，补到 from 与 to 中间
  for (const b of layout.bisectors ?? []) {
    if (b.at !== rule.at || !pos[b.ray]) continue;
    if (rays.includes(b.ray)) continue;
    const fi = rays.indexOf(b.from), ti = rays.indexOf(b.to);
    if (fi >= 0 && ti >= 0) {
      const lo = Math.min(fi, ti), hi = Math.max(fi, ti);
      // 插到 from..to 这一段里（按中间位置）
      rays.splice(Math.floor((lo + hi) / 2) + 1, 0, b.ray);
    }
  }
  if (rays.length < 2) return;
  const n = rays.length;
  const idx = (name: string) => rays.indexOf(name);

  // 初始角度/间隙：只用照片估读的「大致朝向」（决定图形旋转方向），不沿用估读的距离与精度
  const a0 = mathAngleDeg(v, pos[rays[0]]);
  const rough = rays.map(r => mod360(mathAngleDeg(v, pos[r]) - a0));
  const g0: number[] = [];
  for (let i = 0; i < n - 1; i++) {
    const d = rough[i + 1] - rough[i];
    g0.push(d > 0.5 ? d : 40); // 照片估读顺序与图例顺序冲突时，退回均匀间隙，由下面的约束决定真实角度
  }

  const eqs: Eq[] = [];
  const addAngleEq = (A: string, B: string, deg: number) => {
    let i = idx(A), j = idx(B);
    if (i < 0 || j < 0 || i === j) return;
    if (i > j) [i, j] = [j, i];
    const c: number[] = new Array(n - 1).fill(0);
    addRange(c, i, j, 1);
    eqs.push({ c, rhs: deg });
  };
  // 已知角度 / 直角
  for (const a of layout.angles ?? []) {
    if (a?.at?.[1] === rule.at && typeof a.deg === 'number' && isFinite(a.deg) && a.deg > 0 && a.deg < 360) addAngleEq(a.at[0], a.at[2], a.deg);
  }
  for (const ra of layout.rightAngles ?? []) {
    if (ra?.[1] === rule.at) addAngleEq(ra[0], ra[2], 90);
  }
  // 角平分线：from→ray 的间隙 = ray→to 的间隙
  for (const b of layout.bisectors ?? []) {
    if (b.at !== rule.at) continue;
    let fi = idx(b.from), ti = idx(b.to), ri = idx(b.ray);
    if (fi < 0 || ti < 0 || ri < 0) continue;
    if (fi > ti) { const t = fi; fi = ti; ti = t; }
    if (ri <= fi || ri >= ti) continue;
    const c: number[] = new Array(n - 1).fill(0);
    addRange(c, fi, ri, 1);
    addRange(c, ri, ti, -1);
    eqs.push({ c, rhs: 0 });
  }
  // 角度比例：∠(part0) : ∠(part1) = r0 : r1 → r1*part0 - r0*part1 = 0
  for (const ar of layout.angleRatios ?? []) {
    const parts = ar?.parts;
    if (!parts || parts.length !== 2) continue;
    const r0 = Number(ar.ratio?.[0]), r1 = Number(ar.ratio?.[1]);
    if (!(r0 > 0) || !(r1 > 0)) continue;
    const seg = (p: [string, string, string]): [number, number] | null => {
      if (p?.[1] !== rule.at) return null;
      let i = idx(p[0]), j = idx(p[2]);
      if (i < 0 || j < 0 || i === j) return null;
      if (i > j) [i, j] = [j, i];
      return [i, j];
    };
    const s0 = seg(parts[0]), s1 = seg(parts[1]);
    if (!s0 || !s1) continue;
    const c: number[] = new Array(n - 1).fill(0);
    addRange(c, s0[0], s0[1], r1);
    addRange(c, s1[0], s1[1], -r0);
    eqs.push({ c, rhs: 0 });
  }

  const gaps = eqs.length ? solveGaps(g0, eqs, 0.5) : g0;
  // 重算每条射线上点的位置：顶点位置沿用（只是锚点），方向按约束算出的角度，距离沿用估读的径向距离（仅影响长短，不影响角度）
  let theta = a0;
  for (let i = 0; i < n; i++) {
    if (i > 0) theta += gaps[i - 1];
    const r = rays[i];
    const p = pos[r];
    const roughLen = Math.hypot(p.x - v.x, p.y - v.y);
    let rad = clamp(roughLen || 300, 80, 470);
    const ux = Math.cos(theta * DEG), uy = -Math.sin(theta * DEG);
    // 收进画布
    if (ux > 1e-6) rad = Math.min(rad, (W - 30 - v.x) / ux);
    if (ux < -1e-6) rad = Math.min(rad, (30 - v.x) / ux);
    if (uy > 1e-6) rad = Math.min(rad, (H - 30 - v.y) / uy);
    if (uy < -1e-6) rad = Math.min(rad, (30 - v.y) / uy);
    rad = Math.max(rad, 60);
    pos[r] = { x: v.x + ux * rad, y: v.y + uy * rad };
  }
}

function relayoutLine(pos: Record<string, { x: number; y: number }>, group: string[], spec: FigureSpec) {
  const pts = group.filter((p, i) => pos[p] && group.indexOf(p) === i);
  if (pts.length < 2) return;
  const layout: FigureLayout = spec.layout ?? {};
  const idx = (name: string) => pts.indexOf(name);
  const first = pos[pts[0]], last = pos[pts[pts.length - 1]];
  let dx = last.x - first.x, dy = last.y - first.y;
  let dlen = Math.hypot(dx, dy);
  if (dlen < 1e-6) { dx = 1; dy = 0; dlen = 1; }
  dx /= dlen; dy /= dlen;
  // 用估读位置的投影做初始间隙（顺序以图例 pointOrders 为准）
  const roughS = pts.map(p => pos[p].x * dx + pos[p].y * dy);
  const g0: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const d = roughS[i + 1] - roughS[i];
    g0.push(d > 0.5 ? d : 1);
  }
  const n = pts.length;
  const eqs: Eq[] = [];
  // 中点
  for (const m of layout.midpoints ?? []) {
    if (!m?.of || m.of.length !== 2) continue;
    let ia = idx(m.of[0]), ib = idx(m.of[1]), im = idx(m.point);
    if (ia < 0 || ib < 0 || im < 0) continue;
    if (ia > ib) { const t = ia; ia = ib; ib = t; }
    if (im <= ia || im >= ib) continue;
    const c: number[] = new Array(n - 1).fill(0);
    addRange(c, ia, im, 1);
    addRange(c, im, ib, -1);
    eqs.push({ c, rhs: 0 });
  }
  const span = (a: string, b: string): [number, number] | null => {
    let ia = idx(a), ib = idx(b);
    if (ia < 0 || ib < 0 || ia === ib) return null;
    if (ia > ib) { const t = ia; ia = ib; ib = t; }
    return [ia, ib];
  };
  // 已知长度（只用于比例；最后统一缩放到合适大小）
  for (const l of layout.lengths ?? []) {
    if (!(typeof l?.len === 'number') || !(l.len > 0)) continue;
    const sp = span(l.a, l.b);
    if (!sp) continue;
    const c: number[] = new Array(n - 1).fill(0);
    addRange(c, sp[0], sp[1], 1);
    eqs.push({ c, rhs: l.len });
  }
  // 长度比例
  for (const lr of layout.lengthRatios ?? []) {
    const parts = lr?.parts;
    if (!parts || parts.length !== 2) continue;
    const r0 = Number(lr.ratio?.[0]), r1 = Number(lr.ratio?.[1]);
    if (!(r0 > 0) || !(r1 > 0)) continue;
    const s0 = span(parts[0]?.[0], parts[0]?.[1]);
    const s1 = span(parts[1]?.[0], parts[1]?.[1]);
    if (!s0 || !s1) continue;
    const c: number[] = new Array(n - 1).fill(0);
    addRange(c, s0[0], s0[1], r1);
    addRange(c, s1[0], s1[1], -r0);
    eqs.push({ c, rhs: 0 });
  }
  const gaps = eqs.length ? solveGaps(g0, eqs, 0.2) : g0;
  // 转成标量位置（从 0 起），再统一缩放/平移到合适大小
  const s: number[] = [0];
  for (let i = 0; i < gaps.length; i++) s.push(s[i] + gaps[i]);
  const total = s[s.length - 1] || 1;
  const cx = pts.reduce((acc, p) => acc + pos[p].x, 0) / pts.length;
  const cy = pts.reduce((acc, p) => acc + pos[p].y, 0) / pts.length;
  // 可用空间（沿 ±dir 方向到画布边界的距离）
  const avail = (ux: number, uy: number, ox: number, oy: number): number => {
    let t = Infinity;
    if (ux > 1e-6) t = Math.min(t, (W - 30 - ox) / ux);
    if (ux < -1e-6) t = Math.min(t, (30 - ox) / ux);
    if (uy > 1e-6) t = Math.min(t, (H - 30 - oy) / uy);
    if (uy < -1e-6) t = Math.min(t, (30 - oy) / uy);
    return Math.max(20, t);
  };
  const center = clamp(cx, 60, W - 60), centery = clamp(cy, 60, H - 60);
  const maxLen = Math.min(avail(dx, dy, center, centery), avail(-dx, -dy, center, centery));
  const target = clamp(maxLen * 1.6, 160, 460); // 尽量撑满但不过长
  const scale = Math.min(target / total, maxLen * 2 / total);
  const mid = total / 2;
  pts.forEach((p, i) => {
    const off = (s[i] - mid) * scale;
    pos[p] = { x: center + dx * off, y: centery + dy * off };
  });
}

/** 从图例里的射线元素自动推断每个顶点处射线的逆时针顺序（只在 layout.rayOrders 没给时兜底）。 */
function inferRayOrders(spec: FigureSpec, pos: Record<string, { x: number; y: number }>): Array<{ at: string; rays: string[] }> {
  const byAt: Record<string, string[]> = {};
  for (const el of spec.elements ?? []) {
    if (el.type !== 'ray' || !el.from || !el.through) continue;
    if (el.source && el.source !== 'printed') continue;
    if (!pos[el.from] || !pos[el.through]) continue;
    const arr = (byAt[el.from] ??= []);
    if (!arr.includes(el.through)) arr.push(el.through);
  }
  const out: Array<{ at: string; rays: string[] }> = [];
  for (const [at, rays] of Object.entries(byAt)) {
    if (rays.length < 2 || !pos[at]) continue;
    const v = pos[at];
    rays.sort((a, b) => mathAngleDeg(v, pos[a]) - mathAngleDeg(v, pos[b]));
    out.push({ at, rays });
  }
  return out;
}

/**
 * 按图例构型重新绘制：读取 spec.layout 的位置关系与已知角度/长度/平分线/中点约束，
 * 用本地几何约束求解重算各点坐标，返回新的 FigureSpec（不修改入参）。
 * 没有 layout 或没有任何可用约束时，只按图例射线推断顺序并原样返回坐标（不会乱动已有图形）。
 */
/**
 * 逐图重绘（重绘计划版）：当 layout.figures 给出了每张图的「基线上的点 + 公共顶点 + 从右到左的射线」时，
 * 完全不使用照片估读的坐标和连线关系：每张图分配独立槽位，基线水平，射线按约束算出的角度画在上方，
 * 图名与字母点标签重新摆放，多张图之间留出空隙。这样即使识图把点/线坐标估得偏到姥姥家，重绘图仍然和原图同构。
 */
function relayoutByPlans(spec: FigureSpec): FigureSpec {
  const layout = spec.layout ?? {};
  const plans = (layout.figures ?? []).filter(p => p && ((p.baseline?.length ?? 0) + (p.rays?.length ?? 0) + (p.points?.length ?? 0) > 0));
  const next: FigureSpec = { ...spec, points: [], elements: [], marks: [], texts: [] };
  if (!plans.length) return next;
  const marginX = 44, gap = 26, n = plans.length;
  const slotW = Math.min(400, (W - marginX * 2 - gap * (n - 1)) / n);
  const totalW = slotW * n + gap * (n - 1);
  const startX = (W - totalW) / 2;
  const baseY = 510;
  const pts: FigurePoint[] = [];
  const els: FigureElement[] = [];
  const marks: FigureMark[] = [];
  const texts: FigureText[] = [];
  const allRight: Array<[string, string, string]> = [];
  const usedIds = new Set<string>();
  const helperPrefix = '__plan_';
  const pushText = (text: string, x: number, y: number) => texts.push({ text, x: clamp(x / W, 0.01, 0.99), y: clamp(y / H, 0.01, 0.99), kind: 'name', source: 'printed', confidence: 0.99 });

  plans.forEach((plan, pi) => {
    const slotX0 = startX + pi * (slotW + gap), slotX1 = slotX0 + slotW;
    const cx = slotX0 + slotW / 2;
    const baseline = [...new Set((plan.baseline ?? []).filter(Boolean))];
    const planRays = [...new Set((plan.rays ?? []).filter(Boolean))].filter(r => !baseline.includes(r));
    const vertex = plan.vertex || baseline[0] || '';
    const allPts = new Set<string>([...(plan.points ?? []), ...baseline, ...planRays, ...(vertex ? [vertex] : [])]);
    // 不同图例可能用相同字母（如 图2 与 备用图 都有 M、O、N）：后面的图例用唯一内部 id，但标签仍显示原字母
    const gid: Record<string, string> = {};
    allPts.forEach(name => {
      let id = name;
      if (usedIds.has(id)) { let k = 2; while (usedIds.has(`${name}_${k}`)) k++; id = `${name}_${k}`; }
      usedIds.add(id); gid[name] = id;
    });
    const pos: Record<string, { x: number; y: number }> = {};
    // 基线点：水平排开（只有一个点 P 时放在槽位正中）
    if (baseline.length) {
      const bx0 = slotX0 + slotW * 0.14, bx1 = slotX1 - slotW * 0.14;
      baseline.forEach((name, i) => {
        pos[name] = { x: baseline.length === 1 ? cx : bx0 + (bx1 - bx0) * (i / (baseline.length - 1)), y: baseY };
      });
    }
    if (vertex && !pos[vertex]) pos[vertex] = { x: cx, y: baseY };
    const v = vertex ? pos[vertex] : { x: cx, y: baseY };
    const vi = baseline.indexOf(vertex);
    const rightBase = vi >= 0 && vi < baseline.length - 1 ? baseline[vi + 1] : '';
    const leftBase = vi > 0 ? baseline[vi - 1] : '';

    // 需要画的射线（计划里的 + 只出现在平分线/角度约束里、但确实是顶点处射线的）
    const drawnRays = new Set(planRays);
    const order: string[] = [];
    if (rightBase) order.push(rightBase);
    for (const r of planRays) if (!order.includes(r)) order.push(r);
    if (leftBase) order.push(leftBase);
    // 平分线射线若没写进 rays：按 from..to 之间插入顺序并画出来
    for (const b of layout.bisectors ?? []) {
      if (b.at !== vertex || !b.ray || b.ray === vertex || order.includes(b.ray)) continue;
      const fi = order.indexOf(b.from), ti = order.indexOf(b.to);
      if (fi < 0 || ti < 0) continue;
      const lo = Math.min(fi, ti), hi = Math.max(fi, ti);
      order.splice(Math.floor((lo + hi) / 2) + 1, 0, b.ray);
      drawnRays.add(b.ray);
    }
    const m = order.length;
    const idx = (name: string) => order.indexOf(name);
    const hasRB = !!rightBase, hasLB = !!leftBase;
    const base0 = hasRB ? 0 : (hasLB ? 45 : 25);
    // 初始角度：有左基线点（180°）时末条射线落在 180°；否则上方扇形默认展开
    const fanEnd = hasLB ? 180 : base0 + Math.min(120, Math.max(50, 38 * Math.max(1, drawnRays.size)));
    const initAng: number[] = [];
    if (m === 1) initAng.push(base0 + (hasRB || hasLB ? 60 : 45));
    else for (let i = 0; i < m; i++) initAng.push(base0 + (fanEnd - base0) * (i / (m - 1)));
    const g0: number[] = [];
    for (let i = 0; i < m - 1; i++) g0.push(Math.max(1, initAng[i + 1] - initAng[i]));

    const eqs: Eq[] = [];
    const rangeEq = (i: number, j: number, rhs: number, skip = false) => {
      let a = i, b = j;
      if (a > b) { const t = a; a = b; b = t; }
      if (skip || a === b) return;
      const c: number[] = new Array(Math.max(0, m - 1)).fill(0);
      addRange(c, a, b, 1);
      eqs.push({ c, rhs });
    };
    const addAngle = (A: string, O: string, B: string, deg: number) => {
      if (O !== vertex) return;
      const i = idx(A), j = idx(B);
      if (i < 0 || j < 0 || i === j) return;
      rangeEq(i, j, deg);
    };
    for (const ang of layout.angles ?? []) {
      if (ang?.at?.[1] === vertex && typeof ang.deg === 'number' && ang.deg > 0 && ang.deg < 360) addAngle(ang.at[0], ang.at[1], ang.at[2], ang.deg);
    }
    for (const ra of layout.rightAngles ?? []) if (ra?.[1] === vertex) addAngle(ra[0], ra[1], ra[2], 90);
    for (const b of layout.bisectors ?? []) {
      if (b.at !== vertex) continue;
      let fi = idx(b.from), ti = idx(b.to), ri = idx(b.ray);
      if (fi < 0 || ti < 0 || ri < 0) continue;
      if (fi > ti) { const t = fi; fi = ti; ti = t; }
      if (ri <= fi || ri >= ti) continue;
      const c: number[] = new Array(Math.max(0, m - 1)).fill(0);
      addRange(c, fi, ri, 1); addRange(c, ri, ti, -1);
      eqs.push({ c, rhs: 0 });
    }
    for (const ar of layout.angleRatios ?? []) {
      const parts = ar?.parts;
      if (!parts || parts.length !== 2) continue;
      const r0 = Number(ar.ratio?.[0]), r1 = Number(ar.ratio?.[1]);
      if (!(r0 > 0) || !(r1 > 0)) continue;
      const seg = (p: [string, string, string]): [number, number] | null => {
        if (p?.[1] !== vertex) return null;
        let i = idx(p[0]), j = idx(p[2]);
        if (i < 0 || j < 0 || i === j) return null;
        if (i > j) { const t = i; i = j; j = t; }
        return [i, j];
      };
      const s0 = seg(parts[0]), s1 = seg(parts[1]);
      if (!s0 || !s1) continue;
      const c: number[] = new Array(Math.max(0, m - 1)).fill(0);
      addRange(c, s0[0], s0[1], r1); addRange(c, s1[0], s1[1], -r0);
      eqs.push({ c, rhs: 0 });
    }
    // 有左基线点（如 OM 在左侧）时，最左射线固定在 180°
    if (hasLB && m >= 2) rangeEq(0, m - 1, 180 - base0);
    const gaps = (m >= 2 && eqs.length) ? solveGaps(g0, eqs, 0.5) : g0;
    if (m >= 2 && !eqs.length) {
      // 没有额外约束时：优先保持上面算好的均匀扇形（gaps 初值即可）
    }
    // 按角度定位射线端点（半径只影响长短，收进本图槽位内）
    let theta = m ? (hasRB ? 0 : base0) : 0;
    for (let i = 0; i < m; i++) {
      if (i > 0) theta += gaps[i - 1];
      const name = order[i];
      if (!name || !drawnRays.has(name) || baseline.includes(name)) continue;
      const rad = theta * DEG;
      const ux = Math.cos(rad), uy = -Math.sin(rad);
      let len = Math.min(slotW * 0.40, 330);
      if (ux > 1e-6) len = Math.min(len, (slotX1 - 14 - v.x) / ux);
      if (ux < -1e-6) len = Math.min(len, (v.x - slotX0 + 14) / (-ux));
      if (uy < -1e-6) len = Math.min(len, (v.y - 70) / (-uy));
      len = Math.max(len, 70);
      pos[name] = { x: v.x + ux * len, y: v.y + uy * len };
    }
    // 基线元素
    if (baseline.length >= 2) {
      const kind = plan.baselineKind === 'line' ? 'line' : 'segment';
      if (kind === 'line') els.push({ type: 'line', from: gid[baseline[0]], through: gid[baseline[baseline.length - 1]], source: 'printed' });
      else els.push({ type: 'segment', from: gid[baseline[0]], to: gid[baseline[baseline.length - 1]], source: 'printed' });
    } else if (baseline.length === 1) {
      // 直线只过顶点 P（如「点 P 在直线 l 上」）：加一个隐藏辅助点，用 line 元素穿过 P 画出水平直线
      const helper = `${helperPrefix}${pi}`;
      usedIds.add(helper);
      pts.push({ id: helper, x: clamp((slotX0 + 8) / W, 0.01, 0.99), y: baseY / H, hidden: true, source: 'printed' });
      pos[helper] = { x: slotX0 + 8, y: baseY };
      els.push({ type: 'line', from: helper, through: gid[baseline[0]], source: 'printed' });
    }
    // 射线元素
    for (const r of drawnRays) if (pos[r] && r !== vertex) els.push({ type: 'ray', from: gid[vertex], through: gid[r], source: 'printed' });
    // 直角记号（属于本图的）
    for (const ra of layout.rightAngles ?? []) {
      if (ra?.length === 3 && allPts.has(ra[0]) && allPts.has(ra[1]) && allPts.has(ra[2]) && pos[ra[0]] && pos[ra[1]] && pos[ra[2]]) {
        if (!allRight.some(x => x.join('') === ra.join(''))) allRight.push([ra[0], ra[1], ra[2]]);
      }
    }
    // 点与标签
    allPts.forEach(name => {
      const p = pos[name];
      if (!p) return;
      pts.push({ id: gid[name], x: clamp(p.x / W, 0.01, 0.99), y: clamp(p.y / H, 0.01, 0.99), label: name, source: 'printed', confidence: 0.99 });
      let lx = p.x, ly = p.y + 36;
      if (drawnRays.has(name) && name !== vertex) {
        const dx = p.x - v.x, dy = p.y - v.y, dl = Math.hypot(dx, dy) || 1;
        lx = p.x + (dx / dl) * 30; ly = p.y + (dy / dl) * 30 + 10;
      } else if (name === vertex) {
        lx = p.x - (baseline.length > 1 && vi > 0 ? 22 : 0); ly = p.y + 36;
      }
      lx = Math.min(slotX1 - 8, Math.max(slotX0 + 8, lx));
      ly = Math.min(H - 6, Math.max(16, ly));
      pushText(name, lx, ly);
    });
    if (plan.caption) pushText(plan.caption, cx, baseY + 92);
  });
  // 没被任何 plan 覆盖的旧点（非计划图的残余）不保留；直角记号统一补到 marks
  for (const r of allRight) marks.push({ kind: 'rightAngle', refs: [r.join('')], source: 'printed' });
  next.points = pts; next.elements = els; next.marks = marks; next.texts = texts;
  return next;
}

export function relayoutFigureSpec(spec: FigureSpec | null | undefined): FigureSpec | null {
  if (!spec) return null;
  const next: FigureSpec = { ...spec, points: (spec.points ?? []).map(p => ({ ...p })), elements: spec.elements?.map(e => ({ ...e })), marks: spec.marks?.map(m => ({ ...m })) };
  // 有逐图重绘计划时：优先完全按计划重排（不沿用照片估读坐标）
  if (next.layout?.figures?.length) return relayoutByPlans(next);
  const printed = next.points.filter(p => !p.source || p.source === 'printed');
  if (!printed.length) return next;
  const pos: Record<string, { x: number; y: number }> = {};
  for (const p of printed) pos[p.id] = { x: p.x * W, y: p.y * H };

  // 0) 补全缺失的射线端点：识图模型有时只给顶点 O 和「OA、OC、OB 三条射线」+ 图例顺序，漏写 A/B/C 坐标；
  //    按图例顺序把缺的端点补到顶点周围（只影响显示，不影响角度约束），避免图上只剩一个点。
  const layout = next.layout ?? {};
  const synthRayPoints = (at: string, order: string[]) => {
    const v = pos[at];
    const rays = (order ?? []).filter((r, i, a) => r && r !== at && a.indexOf(r) === i);
    if (!v || !rays.length) return;
    const n = rays.length;
    const span = n <= 1 ? 0 : 72, start = n <= 1 ? 45 : 12;
    rays.forEach((r, i) => {
      if (pos[r]) return;
      const ang = (start + (n <= 1 ? 0 : span * i / (n - 1))) * DEG;
      const rad = 300;
      const p = { x: clamp(v.x + Math.cos(ang) * rad, 30, W - 30), y: clamp(v.y - Math.sin(ang) * rad, 30, H - 30) };
      pos[r] = p;
      next.points.push({ id: r, x: p.x / W, y: p.y / H, label: r, source: 'printed' });
    });
  };
  for (const ro of layout.rayOrders ?? []) if (ro?.at && Array.isArray(ro.rays)) synthRayPoints(ro.at, ro.rays);
  // 没有 rayOrders 的顶点：按元素里出现的射线经过点顺序补
  const raysByAt: Record<string, string[]> = {};
  for (const el of next.elements ?? []) {
    if ((el.type === 'ray' || el.type === 'line') && el.from && el.through) (raysByAt[el.from] ??= []).push(el.through);
  }
  for (const [at, throughs] of Object.entries(raysByAt)) {
    if ((layout.rayOrders ?? []).some(ro => ro.at === at)) continue;
    synthRayPoints(at, throughs);
  }
  // 图例顺序里列出的射线如果缺了对应的 ray 元素，补上（否则画板不画这条射线、脚本引用 ray_OC 也会被校验器判为不存在）
  for (const ro of layout.rayOrders ?? []) {
    if (!ro?.at || !Array.isArray(ro.rays) || !pos[ro.at]) continue;
    next.elements ??= [];
    for (const r of ro.rays) {
      if (!r || r === ro.at || !pos[r]) continue;
      const exists = next.elements.some(el => (el.type === 'ray' || el.type === 'line') && el.from === ro.at && el.through === r);
      if (!exists) next.elements.push({ type: 'ray', from: ro.at, through: r, source: 'printed' });
    }
  }

  // 1) 角度构型：顶点处射线顺序 + 角度/比例/平分线/直角约束
  const orders = (layout.rayOrders && layout.rayOrders.length ? layout.rayOrders : inferRayOrders(next, pos));
  for (const rule of orders) {
    if (!rule || !rule.at || !Array.isArray(rule.rays)) continue;
    relayoutVertex(next, pos, rule);
  }

  // 2) 线段构型：共线点顺序 + 中点/长度/比例约束
  const groups = layout.pointOrders ?? [];
  // 同一组点被多次声明时合并
  const seen = new Set<string>();
  for (const g of groups) {
    if (!Array.isArray(g) || g.length < 2) continue;
    const key = g.join(',');
    if (seen.has(key)) continue;
    seen.add(key);
    relayoutLine(pos, g, next);
  }

  // 3) 把新坐标写回点（归一化到 0..1）
  for (const p of next.points) {
    const v = pos[p.id];
    if (!v) continue;
    p.x = clamp(v.x / W, 0.02, 0.98);
    p.y = clamp(v.y / H, 0.02, 0.98);
  }

  // 4) 直角记号：图例构型里声明的直角补上记号（已有的不重复）
  const addRight = (A: string, O: string, B: string) => {
    if (!pos[A] || !pos[O] || !pos[B]) return;
    const ref = `${A}${O}${B}`;
    const marks: FigureMark[] = (next.marks ??= []);
    if (marks.some(m => m.kind === 'rightAngle' && (m.refs ?? []).some(r => r.replace(/^arc_/, '') === ref))) return;
    marks.push({ kind: 'rightAngle', refs: [ref], source: 'printed' });
  };
  for (const ra of layout.rightAngles ?? []) if (ra?.length === 3) addRight(ra[0], ra[1], ra[2]);
  return next;
}

/**
 * 从题目文字（题干 + 条件）里解析出明确的几何关系，补进图例构型（layout）。
 * 这样即使识图模型漏填 layout 的某些项，只要题干写了「∠AOB=90°」「OC 在 ∠AOB 内部」「OM 平分 ∠AOC」「M 是 AB 的中点」「AB=6cm」，
 * 重绘时也能按这些公式/条件精确画图。
 */
export function enrichFigureLayout(spec: FigureSpec | null | undefined, text: string): FigureSpec | null {
  if (!spec) return null;
  const next: FigureSpec = { ...spec, points: (spec.points ?? []).map(p => ({ ...p })) };
  const names = new Set(next.points.filter(p => !p.source || p.source === 'printed').map(p => p.id));
  const L: FigureLayout = {
    ...(spec.layout ?? {}),
    notes: [...(spec.layout?.notes ?? [])],
    rayOrders: (spec.layout?.rayOrders ?? []).map(r => ({ ...r, rays: [...(r.rays ?? [])] })),
    angles: (spec.layout?.angles ?? []).map(a => ({ ...a })),
    angleRatios: (spec.layout?.angleRatios ?? []).map(a => ({ ratio: [...a.ratio] as [number, number], parts: (a.parts ?? []).map(p => [...p] as [string, string, string]) })),
    bisectors: (spec.layout?.bisectors ?? []).map(b => ({ ...b })),
    rightAngles: (spec.layout?.rightAngles ?? []).map(r => [...r]),
    pointOrders: (spec.layout?.pointOrders ?? []).map(g => [...g]),
    midpoints: (spec.layout?.midpoints ?? []).map(m => ({ ...m, of: [...m.of] as [string, string] })),
    lengths: (spec.layout?.lengths ?? []).map(l => ({ ...l })),
    lengthRatios: (spec.layout?.lengthRatios ?? []).map(l => ({ ...l, parts: l.parts?.map(p => [...p]) as Array<[string, string]> })),
  };
  const src = text ?? '';
  const has3 = (a: string, b: string, c: string) => names.has(a) && names.has(b) && names.has(c);
  // 角：∠AOC = 2∠BOC（倍数/相等关系）
  for (const m of src.matchAll(/∠\s*([A-Z])([A-Z])([A-Z])\s*=\s*(\d+(?:\.\d+)?)\s*∠\s*([A-Z])([A-Z])([A-Z])/g)) {
    const [, a, o, b, n, c, o2, d] = m;
    if (o !== o2 || !has3(a, o, b) || !has3(c, o, d)) continue;
    const ratio: [number, number] = [Number(n) || 1, 1];
    if (!L.angleRatios!.some(r => r.parts?.[0]?.join('') === `${a}${o}${b}` && r.parts?.[1]?.join('') === `${c}${o}${d}` && r.ratio[0] === ratio[0] && r.ratio[1] === ratio[1])) {
      L.angleRatios!.push({ parts: [[a, o, b], [c, o, d]], ratio });
    }
  }
  // 角：∠AOB = 90°
  for (const m of src.matchAll(/∠\s*([A-Z])([A-Z])([A-Z])\s*=\s*(\d+(?:\.\d+)?)\s*(?:°|度)/g)) {
    const [, a, o, b, degS] = m;
    if (!has3(a, o, b)) continue;
    const deg = Number(degS);
    if (!(deg > 0 && deg < 360)) continue;
    if (!L.angles!.some(x => x.at?.[0] === a && x.at?.[1] === o && x.at?.[2] === b && x.deg === deg)) L.angles!.push({ at: [a, o, b], deg });
    if (Math.abs(deg - 90) < 1e-9 && !L.rightAngles!.some(x => x.join('') === `${a}${o}${b}`)) L.rightAngles!.push([a, o, b]);
  }
  // 角平分线：OM 平分 ∠AOC / OM 是 ∠AOC 的平分线
  const addBis = (ray: string, at: string, ang: string) => {
    if (!names.has(ray) || !has3(ang[0], ang[1], ang[2]) || ang[1] !== at) return;
    if (!L.bisectors!.some(b => b.at === at && b.ray === ray && b.from === ang[0] && b.to === ang[2])) {
      L.bisectors!.push({ at, ray, from: ang[0], to: ang[2] });
    }
  };
  // 「OM 平分 ∠AOC」：第一个字母 O 是顶点，第二个字母 M 是角平分线经过的点
  for (const m of src.matchAll(/([A-Z])([A-Z])\s*平分\s*∠?\s*([A-Z])([A-Z])([A-Z])/g)) addBis(m[2], m[1], m[3] + m[4] + m[5]);
  for (const m of src.matchAll(/([A-Z])([A-Z])\s*是\s*∠?\s*([A-Z])([A-Z])([A-Z])\s*的?平分线/g)) addBis(m[2], m[1], m[3] + m[4] + m[5]);
  // 中点：M 是 AB 的中点 / AB 的中点是 M
  const addMid = (pt: string, a: string, b: string) => {
    if (!has3(pt, a, b) || pt === a || pt === b) return;
    if (!L.midpoints!.some(m => m.point === pt && m.of[0] === a && m.of[1] === b)) L.midpoints!.push({ point: pt, of: [a, b] });
    if (!L.pointOrders!.some(g => g.includes(a) && g.includes(pt) && g.includes(b))) L.pointOrders!.push([a, pt, b]);
  };
  for (const m of src.matchAll(/([A-Z])\s*是\s*(?:线段)?\s*([A-Z])([A-Z])\s*的?\s*中点/g)) addMid(m[1], m[2], m[3]);
  for (const m of src.matchAll(/(?:线段)?\s*([A-Z])([A-Z])\s*的中点\s*(?:是|为)\s*([A-Z])/g)) addMid(m[3], m[1], m[2]);
  // 线段长度比例：AB:BC = 2:1（先于单条长度解析，避免把 "AB:BC=2" 误当成长度）
  for (const m of src.matchAll(/(^|[^A-Z∠])([A-Z])([A-Z])\s*:\s*([A-Z])([A-Z])\s*=\s*(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/g)) {
    const [, , a, b, c, d, r0s, r1s] = m;
    if (a === c && b === d) continue;
    if (![a, b, c, d].every(x => names.has(x))) continue;
    const r0 = Number(r0s), r1 = Number(r1s);
    if (!(r0 > 0) || !(r1 > 0)) continue;
    if (!L.lengthRatios!.some(l => l.parts?.[0]?.join('') === `${a}${b}` && l.parts?.[1]?.join('') === `${c}${d}` && l.ratio[0] === r0 && l.ratio[1] === r1)) {
      L.lengthRatios!.push({ parts: [[a, b], [c, d]], ratio: [r0, r1] });
    }
  }
  // 线段长度：AB = 6cm（避免匹配 ∠AOB=90° 中的 "OB="）
  for (const m of src.matchAll(/(^|[^A-Z∠a-z])([A-Z])([A-Z])\s*=\s*(\d+(?:\.\d+)?)\s*(?:cm|厘米|mm|毫米|米|m(?![a-z]))?/g)) {
    const [, , a, b, lenS] = m;
    if (a === b || !names.has(a) || !names.has(b)) continue;
    const len = Number(lenS);
    if (!(len > 0)) continue;
    if (!L.lengths!.some(l => l.a === a && l.b === b && l.len === len)) L.lengths!.push({ a, b, len });
  }
  // 「射线 OC 在 ∠AOB 内部 / 外部」：图例构型缺失时按文字补射线顺序
  for (const m of src.matchAll(/(?:射线)?\s*([A-Z])\s*在\s*∠\s*([A-Z])([A-Z])([A-Z])\s*的?\s*(内部|外部|内|外)/g)) {
    const [, x, a, o, b, where] = m;
    if (!has3(a, o, b) || !names.has(x)) continue;
    const inside = where.startsWith('内');
    const note = `射线 ${o}${x} 在 ∠${a}${o}${b} ${inside ? '内部' : '外部'}`;
    if (!L.notes!.includes(note)) L.notes!.push(note);
    if (!L.rayOrders!.some(r => r.at === o)) {
      L.rayOrders!.push({ at: o, rays: inside ? [a, x, b] : [a, b, x] });
    }
  }
  next.layout = L;
  return next;
}

/**
 * 图元公式（工程模式/调试可见）：把当前图形按「公式」列出来——
 * 每个顶点的射线方向角、相邻射线夹出的角、已知角度、每条线段两端点与长度公式。
 */
export function figureFormulaLines(spec: FigureSpec | null | undefined): string[] {
  if (!spec) return [];
  const scene = sceneFromSpec(spec);
  const out: string[] = [];
  const fmt = (n: number) => (Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1));
  // 顶点：按射线类型元素分组
  const byVertex: Record<string, Array<{ to: string; rad: number }>> = {};
  for (const r of scene.rays) {
    if (r.type !== 'ray' && r.type !== 'line') continue;
    const o = scene.pos[r.from], p = scene.pos[r.to];
    if (!o || !p) continue;
    const rad = (Math.atan2(-(p.y - o.y), p.x - o.x) / DEG + 360) % 360;
    (byVertex[r.from] ??= []).push({ to: r.to, rad });
  }
  for (const [v, arr] of Object.entries(byVertex)) {
    if (arr.length < 1) continue;
    arr.sort((a, b) => a.rad - b.rad);
    // 以图例构型里该顶点的第一条射线为基准（没有则取最靠近 0° 的那条），从它开始逆时针列方向角
    const first = (spec.layout?.rayOrders ?? []).find(r => r.at === v)?.rays?.[0];
    const bi = first ? arr.findIndex(a => a.to === first) : 0;
    if (bi > 0) arr.push(...arr.splice(0, bi));
    const base = arr[0].rad;
    const rel = arr.map(a => ({ to: a.to, deg: (a.rad - base + 360) % 360 }));
    out.push(`顶点 ${v}：射线方向角 θ(${v}${rel[0].to}) = 0°；` + rel.slice(1).map(r => `θ(${v}${r.to}) = ${fmt(r.deg)}°`).join('；'));
    if (rel.length >= 2) {
      const angles: string[] = [];
      for (let i = 0; i < rel.length - 1; i++) angles.push(`∠${rel[i].to}${v}${rel[i + 1].to} = ${fmt(rel[i + 1].deg - rel[i].deg)}°`);
      angles.push(`∠${rel[0].to}${v}${rel[rel.length - 1].to} = ${fmt(rel[rel.length - 1].deg - rel[0].deg)}°`);
      out.push(`  相邻射线夹角：${angles.join('，')}`);
    }
  }
  for (const r of scene.rays) {
    if (r.type !== 'segment') continue;
    const a = scene.pos[r.from], b = scene.pos[r.to];
    if (!a || !b) continue;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    out.push(`线段 ${r.from}${r.to}：${r.from}(${fmt(a.x)}, ${fmt(a.y)})、${r.to}(${fmt(b.x)}, ${fmt(b.y)})；|${r.from}${r.to}| = √((${r.to}x−${r.from}x)²+(${r.to}y−${r.from}y)²) = ${fmt(len)} px`);
  }
  // 已知角度（来自图例构型/题干）
  const known = (spec.layout?.angles ?? []).filter(a => a?.at?.length === 3 && typeof a.deg === 'number').map(a => `∠${a.at.join('')} = ${a.deg}°`);
  if (known.length) out.push(`已知角公式：${[...new Set(known)].join('，')}`);
  for (const b of spec.layout?.bisectors ?? []) out.push(`平分线公式：θ(${b.at}${b.ray}) = (θ(${b.at}${b.from}) + θ(${b.at}${b.to})) / 2`);
  for (const l of spec.layout?.lengths ?? []) if (l?.a && l?.b && typeof l.len === 'number') out.push(`已知长度公式：|${l.a}${l.b}| = ${l.len}`);
  const degs = scene.arcs.map(a => ({ key: angleDeg(scene.pos[a.at[0]], scene.pos[a.at[1]], scene.pos[a.at[2]]), name: a.at.join('') }));
  if (degs.length) out.push(`图中角弧：${degs.map(d => `∠${d.name} = ${fmt(d.key)}°`).join('，')}`);
  return out;
}

/** 把图例构型转成给讲解模型看的文字说明（判定分类讨论、选择构型用）。 */
export function figureLayoutNotes(spec: FigureSpec | null | undefined): string[] {
  const layout = spec?.layout;
  if (!layout) return [];
  const out: string[] = [];
  for (const s of layout.notes ?? []) if (s && s.trim()) out.push(s.trim());
  for (const ro of layout.rayOrders ?? []) {
    const rays = (ro.rays ?? []).filter(Boolean);
    if (!ro.at || rays.length < 2) continue;
    const names = [`${ro.at}${rays[0]}`, ...rays.slice(1).map(r => `${ro.at}${r}`)].join(' → ');
    let extra = '';
    if (rays.length === 3) {
      const [a, m, b] = rays;
      extra = `（即射线 ${ro.at}${m} 在 ∠${a}${ro.at}${b} 内部）`;
    } else if (rays.length > 3) {
      extra = `（相邻射线依次为 ${rays.slice(0, -1).map((r, i) => `∠${r}${ro.at}${rays[i + 1]}`).join('、')}；最外两条是 ${ro.at}${rays[0]} 与 ${ro.at}${rays[rays.length - 1]}）`;
    }
    out.push(`在顶点 ${ro.at} 处，射线按逆时针顺序为 ${names}${extra}`);
  }
  for (const a of layout.angles ?? []) {
    if (a?.at?.length === 3 && typeof a.deg === 'number' && a.deg > 0) out.push(`∠${a.at[0]}${a.at[1]}${a.at[2]} = ${a.deg}°`);
  }
  for (const ra of layout.rightAngles ?? []) if (ra?.length === 3) out.push(`∠${ra[0]}${ra[1]}${ra[2]} = 90°（直角）`);
  for (const b of layout.bisectors ?? []) if (b?.at && b.ray && b.from && b.to) out.push(`${b.at}${b.ray} 平分 ∠${b.from}${b.at}${b.to}`);
  for (const ar of layout.angleRatios ?? []) {
    const p = ar?.parts;
    if (p?.length === 2 && p[0]?.length === 3 && p[1]?.length === 3) out.push(`∠${p[0].join('')} : ∠${p[1].join('')} = ${ar.ratio?.[0]} : ${ar.ratio?.[1]}`);
  }
  for (const g of layout.pointOrders ?? []) if (Array.isArray(g) && g.length >= 2) out.push(`${g.join('、')} 依次在同一条直线上`);
  for (const m of layout.midpoints ?? []) if (m?.point && m.of?.length === 2) out.push(`${m.point} 是线段 ${m.of[0]}${m.of[1]} 的中点`);
  for (const l of layout.lengths ?? []) if (l?.a && l?.b && typeof l.len === 'number' && l.len > 0) out.push(`${l.a}${l.b} = ${l.len}`);
  for (const lr of layout.lengthRatios ?? []) {
    const p = lr?.parts;
    if (p?.length === 2 && p[0]?.length === 2 && p[1]?.length === 2) out.push(`${p[0].join('')} : ${p[1].join('')} = ${lr.ratio?.[0]} : ${lr.ratio?.[1]}`);
  }
  return [...new Set(out)];
}
