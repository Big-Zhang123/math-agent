import type { MotionSpec } from '../contracts';
import type { Vec } from './scene';

// 动态几何公式引擎：
//   - 坐标与画布 viewBox 同一套单位（x∈[0,1000]，y∈[0,760]），所以公式算出来的位置就是真实几何位置；
//   - 变量：t（时间）＋ @param 常量；函数：sin/cos/tan（角度制）、asin/acos/atan、sqrt/abs/min/max/pow/floor/ceil/round/log/exp；
//   - 给出 @move point 的 x(t)、y(t) 公式，线段与角引用这些点（或原图静态点），在任意 t 下状态唯一确定。

interface Token { t: 'num' | 'id' | 'op' | 'lp' | 'rp' | 'comma'; v: string; }

function tokenize(src: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  const s = src.trim();
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[0-9.]/.test(c)) {
      let j = i;
      while (j < s.length && /[0-9.]/.test(s[j])) j++;
      const raw = s.slice(i, j);
      if (!/^(\d+\.?\d*|\.\d+)$/.test(raw)) throw new Error(`数字写法不对：${raw}`);
      out.push({ t: 'num', v: raw }); i = j; continue;
    }
    if (/[A-Za-z_\u03b1-\u03c9]/.test(c)) {
      let j = i;
      while (j < s.length && /[A-Za-z0-9_\u03b1-\u03c9]/.test(s[j])) j++;
      out.push({ t: 'id', v: s.slice(i, j) }); i = j; continue;
    }
    if ('+-*/^'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    if (c === '(') { out.push({ t: 'lp', v: c }); i++; continue; }
    if (c === ')') { out.push({ t: 'rp', v: c }); i++; continue; }
    if (c === ',' || c === '，') { out.push({ t: 'comma', v: ',' }); i++; continue; }
    throw new Error(`公式里有不认识的符号：${c}`);
  }
  return out;
}

function callFn(name: string, args: number[]): number {
  const need = (n: number) => { if (args.length !== n) throw new Error(`函数 ${name} 需要 ${n} 个参数`); };
  const deg = Math.PI / 180;
  switch (name.toLowerCase()) {
    case 'sin': need(1); return Math.sin(args[0] * deg);
    case 'cos': need(1); return Math.cos(args[0] * deg);
    case 'tan': need(1); return Math.tan(args[0] * deg);
    case 'asin': need(1); return Math.asin(args[0]) / deg;
    case 'acos': need(1); return Math.acos(args[0]) / deg;
    case 'atan': need(1); return Math.atan(args[0]) / deg;
    case 'sqrt': need(1); if (args[0] < 0) throw new Error('sqrt 的参数不能是负数'); return Math.sqrt(args[0]);
    case 'abs': need(1); return Math.abs(args[0]);
    case 'floor': need(1); return Math.floor(args[0]);
    case 'ceil': need(1); return Math.ceil(args[0]);
    case 'round': need(1); return Math.round(args[0]);
    case 'log': need(1); if (args[0] <= 0) throw new Error('log 的参数必须大于 0'); return Math.log10(args[0]);
    case 'ln': need(1); if (args[0] <= 0) throw new Error('ln 的参数必须大于 0'); return Math.log(args[0]);
    case 'exp': need(1); return Math.exp(args[0]);
    case 'min': if (!args.length) throw new Error('min 至少需要 1 个参数'); return Math.min(...args);
    case 'max': if (!args.length) throw new Error('max 至少需要 1 个参数'); return Math.max(...args);
    case 'pow': need(2); return Math.pow(args[0], args[1]);
    default: throw new Error(`不支持的函数 ${name}`);
  }
}

/** 计算一个公式；vars 为已赋值的变量（至少包含 t 和已定义参数）。 */
export function evalFormula(src: string, vars: Record<string, number>): number {
  const tokens = tokenize(src);
  if (!tokens.length) throw new Error('公式是空的');
  let p = 0;
  const peek = () => tokens[p];
  const take = () => tokens[p++];

  function primary(): number {
    const tk = take();
    if (!tk) throw new Error('公式不完整');
    if (tk.t === 'num') return Number(tk.v);
    if (tk.t === 'lp') {
      const v = expr();
      if (take()?.t !== 'rp') throw new Error('括号没有配对');
      return v;
    }
    if (tk.t === 'id') {
      const name = tk.v;
      if (peek()?.t === 'lp') {
        take();
        const args: number[] = [];
        if (peek()?.t !== 'rp') {
          args.push(expr());
          while (peek()?.t === 'comma') { take(); args.push(expr()); }
        }
        if (take()?.t !== 'rp') throw new Error(`函数 ${name} 的括号没有配对`);
        return callFn(name, args);
      }
      if (Object.prototype.hasOwnProperty.call(vars, name)) return vars[name];
      const low = name.toLowerCase();
      if (low === 'pi' || name === 'π') return Math.PI;
      if (low === 'e') return Math.E;
      throw new Error(`公式里有未知变量 ${name}`);
    }
    throw new Error(`公式里有多余的符号 ${tk.v}`);
  }
  function unary(): number {
    const tk = peek();
    if (tk?.t === 'op' && (tk.v === '+' || tk.v === '-')) {
      take();
      const v = unary();
      return tk.v === '-' ? -v : v;
    }
    return power();
  }
  function power(): number {
    const base = primary();
    if (peek()?.t === 'op' && peek().v === '^') {
      take();
      const exp = unary();
      return Math.pow(base, exp);
    }
    return base;
  }
  function term(): number {
    let v = unary();
    while (peek()?.t === 'op' && (peek().v === '*' || peek().v === '/')) {
      const op = take().v;
      const r = unary();
      if (op === '/') { if (Math.abs(r) < 1e-12) throw new Error('公式里除以了 0'); v /= r; } else v *= r;
    }
    return v;
  }
  function expr(): number {
    let v = term();
    while (peek()?.t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = take().v;
      const r = term();
      v = op === '+' ? v + r : v - r;
    }
    return v;
  }
  const value = expr();
  if (p !== tokens.length) throw new Error(`公式里有多余内容：${tokens.slice(p).map(t => t.v).join(' ')}`);
  if (!Number.isFinite(value)) throw new Error('公式算出来不是有限数值');
  return value;
}

/** 求某一时刻 t 的全部变量值：t、pi、e、@param 常量。 */
export function motionEnv(motion: MotionSpec, t: number): Record<string, number> {
  const env: Record<string, number> = { t, pi: Math.PI, PI: Math.PI, e: Math.E };
  for (const [name, expr] of Object.entries(motion.params)) {
    try { env[name] = evalFormula(expr, env); }
    catch (e) { throw new Error(`@param ${name} 的公式有误：${(e as Error).message}`); }
  }
  return env;
}

export interface MotionPointState { id: string; x: number; y: number; label: string; isOverride: boolean; }
export interface MotionSegmentState { id: string; from: string; to: string; a: Vec; b: Vec; }
export interface MotionAngleState {
  id: string; at: Vec; a: Vec; b: Vec; a1: number; a2: number; deg: number; radius: number; text: string;
}
export interface MotionState {
  t: number;
  points: MotionPointState[];
  segments: MotionSegmentState[];
  angles: MotionAngleState[];
  errors: string[];
}

/** 把 t 代入全部公式，得到该时刻所有动态点、线段、角的状态（含角度数与弧的圆心角）。 */
export function evalMotion(motion: MotionSpec, t: number, basePos: Record<string, Vec>): MotionState {
  const errors: string[] = [];
  const state: MotionState = { t, points: [], segments: [], angles: [], errors };
  let env: Record<string, number>;
  try { env = motionEnv(motion, t); }
  catch (e) { errors.push((e as Error).message); return state; }
  const pos: Record<string, Vec> = { ...basePos };
  const overrideIds = new Set<string>();
  for (const mp of motion.points) {
    try {
      const x = evalFormula(mp.x, env), y = evalFormula(mp.y, env);
      if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('算出来不是有限数值');
      pos[mp.id] = { x, y };
      if (Object.prototype.hasOwnProperty.call(basePos, mp.id)) overrideIds.add(mp.id);
      state.points.push({ id: mp.id, x, y, label: mp.label, isOverride: overrideIds.has(mp.id) });
    } catch (e) {
      errors.push(`动点 ${mp.id} 的公式有误：${(e as Error).message}`);
    }
  }
  for (const ms of motion.segments) {
    const a = pos[ms.from], b = pos[ms.to];
    if (!a || !b) { errors.push(`动态线段 ${ms.id} 引用了不存在的点 ${!a ? ms.from : ms.to}`); continue; }
    state.segments.push({ id: ms.id, from: ms.from, to: ms.to, a, b });
  }
  for (const ma of motion.angles) {
    const at = pos[ma.at], a = pos[ma.from], b = pos[ma.to];
    if (!at || !a || !b) { errors.push(`动态角 ${ma.id} 引用了不存在的点 ${!at ? ma.at : !a ? ma.from : ma.to}`); continue; }
    let a1 = Math.atan2(a.y - at.y, a.x - at.x);
    let a2 = Math.atan2(b.y - at.y, b.x - at.x);
    let diff = a2 - a1;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    const lenA = Math.hypot(a.x - at.x, a.y - at.y), lenB = Math.hypot(b.x - at.x, b.y - at.y);
    if (lenA < 1e-9 || lenB < 1e-9) { errors.push(`动态角 ${ma.id} 的边长为 0，角度无意义`); continue; }
    // 允许 0°（两条边重合，例如运动刚开始）与 180°；弧可能缩成一个点，但度数标签仍然显示
    const radius = Math.max(46, Math.min(82, Math.min(lenA, lenB) * 0.22));
    const deg = Math.abs(diff) * 180 / Math.PI;
    const name = ma.label || (/^[A-Za-z]{3}$/.test(ma.id) ? `∠${ma.id}` : ma.id);
    state.angles.push({ id: ma.id, at, a, b, a1, a2: a1 + diff, deg, radius, text: `${name} = ${deg.toFixed(1)}°` });
  }
  return state;
}

/** 把整段时间内动点的轨迹取若干采样点（用于画板自动取景，保证运动过程不出画）。 */
export function motionTrail(motion: MotionSpec, samples = 24): Vec[] {
  const out: Vec[] = [];
  if (!motion.points.length) return out;
  const { min, max } = motion.time;
  for (let i = 0; i <= samples; i++) {
    const t = min + (max - min) * i / samples;
    let env: Record<string, number>;
    try { env = motionEnv(motion, t); } catch { continue; }
    for (const mp of motion.points) {
      try {
        const x = evalFormula(mp.x, env), y = evalFormula(mp.y, env);
        if (Number.isFinite(x) && Number.isFinite(y)) out.push({ x, y });
      } catch { /* 校验器会报错 */ }
    }
  }
  return out;
}

/** 校验运动定义：公式能否求值、变量是否存在、结果是否落在画布附近、线段/角引用的点是否存在。 */
export function validateMotion(motion: MotionSpec, scenePointIds: Set<string>): string[] {
  const errs: string[] = [];
  const { min, max } = motion.time;
  if (!(max > min)) errs.push('@time 需要 min..max，且 max > min');
  const pointIds = new Set<string>();
  for (const mp of motion.points) {
    if (pointIds.has(mp.id)) errs.push(`@move point 重复定义了点 ${mp.id}`);
    pointIds.add(mp.id);
  }
  const hasPoint = (id: string) => pointIds.has(id) || scenePointIds.has(`pt_${id}`) || scenePointIds.has(id);
  const samples = [min, (min + max) / 2, max];
  for (const t of samples) {
    let env: Record<string, number>;
    try { env = motionEnv(motion, t); }
    catch (e) { errs.push(`t = ${t}：${(e as Error).message}`); continue; }
    for (const mp of motion.points) {
      try {
        const x = evalFormula(mp.x, env), y = evalFormula(mp.y, env);
        if (x < -300 || x > 1300 || y < -300 || y > 1060) errs.push(`动点 ${mp.id} 在 t = ${t} 时跑到画布外很远（x=${x.toFixed(1)}, y=${y.toFixed(1)}）`);
      } catch (e) { errs.push(`动点 ${mp.id} 在 t = ${t} 时：${(e as Error).message}`); }
    }
  }
  for (const ms of motion.segments) {
    if (!hasPoint(ms.from)) errs.push(`动态线段 ${ms.id} 引用了不存在的点 ${ms.from}`);
    if (!hasPoint(ms.to)) errs.push(`动态线段 ${ms.id} 引用了不存在的点 ${ms.to}`);
  }
  for (const ma of motion.angles) {
    for (const id of [ma.at, ma.from, ma.to]) {
      if (!hasPoint(id)) errs.push(`动态角 ${ma.id} 引用了不存在的点 ${id}`);
    }
  }
  return errs;
}
