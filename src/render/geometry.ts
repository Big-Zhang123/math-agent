// 基础几何运算：用解析方式求交点、角平分线、裁剪，避免“凭坐标目测”的误差。

export interface Vec { x: number; y: number; }

export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a: Vec, k: number): Vec => ({ x: a.x * k, y: a.y * k });
export const len = (v: Vec): number => Math.hypot(v.x, v.y);
export const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);
export const norm = (v: Vec): Vec => { const l = len(v) || 1; return { x: v.x / l, y: v.y / l }; };
export const midpoint = (a: Vec, b: Vec): Vec => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

/** ∠AOB 的角平分线方向（单位向量）：把两条边的单位方向相加，不依赖坐标比例。 */
export function angleBisectorDir(o: Vec, a: Vec, b: Vec): Vec {
  const u = norm(sub(a, o)), v = norm(sub(b, o));
  const s = add(u, v);
  if (len(s) < 1e-9) return { x: -u.y, y: u.x }; // 平角：取垂线方向
  return norm(s);
}

/** ∠AOB 的角平分线上、距顶点 O 为 r 的点。 */
export function angleBisectorPoint(o: Vec, a: Vec, b: Vec, r: number): Vec {
  return add(o, mul(angleBisectorDir(o, a, b), r));
}

/** 两条直线（点 + 方向）的交点；平行/重合返回 null。 */
export function lineIntersection(p: Vec, dp: Vec, q: Vec, dq: Vec): { point: Vec; t: number; s: number } | null {
  const den = dp.x * dq.y - dp.y * dq.x;
  if (Math.abs(den) < 1e-10) return null;
  const dx = q.x - p.x, dy = q.y - p.y;
  const t = (dx * dq.y - dy * dq.x) / den;
  const s = (dx * dp.y - dy * dp.x) / den;
  return { point: add(p, mul(dp, t)), t, s };
}

/** 直线 PQ 与 RS 的交点。 */
export function lineThroughIntersection(p: Vec, q: Vec, r: Vec, s: Vec): Vec | null {
  const hit = lineIntersection(p, sub(q, p), r, sub(s, r));
  return hit ? hit.point : null;
}

export interface RectBox { x0: number; y0: number; x1: number; y1: number; }

/** 把无限直线（过 a、b 两点）裁剪到任意矩形内，返回两端点；完全在外返回 null。 */
export function clipLineToRect(a: Vec, b: Vec, rect: RectBox): [Vec, Vec] | null {
  const d = sub(b, a);
  let t0 = -Infinity, t1 = Infinity;
  const axis = (o: number, dd: number, lo: number, hi: number): boolean => {
    if (Math.abs(dd) < 1e-12) return o >= lo && o <= hi;
    let u = (lo - o) / dd, v = (hi - o) / dd;
    if (u > v) [u, v] = [v, u];
    t0 = Math.max(t0, u); t1 = Math.min(t1, v);
    return t0 <= t1;
  };
  if (!axis(a.x, d.x, rect.x0, rect.x1) || !axis(a.y, d.y, rect.y0, rect.y1)) return null;
  return [add(a, mul(d, t0)), add(a, mul(d, t1))];
}

/** 把无限直线（过 a、b 两点）裁剪到画布盒 [pad, w-pad]×[pad, h-pad] 内，返回两端点。 */
export function clipLineToBox(a: Vec, b: Vec, w: number, h: number, pad = 10): [Vec, Vec] | null {
  return clipLineToRect(a, b, { x0: pad, y0: pad, x1: w - pad, y1: h - pad });
}

/** 把射线（从 origin 指向 through 的方向）裁剪到任意矩形内，返回终点；起点保持 origin。 */
export function clipRayToRect(origin: Vec, through: Vec, rect: RectBox): Vec | null {
  const d = sub(through, origin);
  if (len(d) < 1e-12) return null;
  let tmin = 0, tmax = Infinity;
  const axis = (o: number, dd: number, lo: number, hi: number): boolean => {
    if (Math.abs(dd) < 1e-12) return o >= lo && o <= hi;
    let u = (lo - o) / dd, v = (hi - o) / dd;
    if (u > v) [u, v] = [v, u];
    tmin = Math.max(tmin, u); tmax = Math.min(tmax, v);
    return tmin <= tmax;
  };
  if (!axis(origin.x, d.x, rect.x0, rect.x1) || !axis(origin.y, d.y, rect.y0, rect.y1)) return null;
  return add(origin, mul(d, tmax));
}

/** 把射线（从 origin 指向 through 的方向）裁剪到画布盒内，返回终点；起点保持 origin。 */
export function clipRayToBox(origin: Vec, through: Vec, w: number, h: number, pad = 10): Vec | null {
  return clipRayToRect(origin, through, { x0: pad, y0: pad, x1: w - pad, y1: h - pad });
}
