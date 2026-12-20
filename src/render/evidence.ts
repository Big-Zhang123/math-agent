// 证据关联：把「当前推导 / 思路动画」和「图上的角、线段、点」以及「题干里的条件」连起来。
// - 当前步骤：@focus fig=…、∵ 里的 fig:…、@fig 的 arc/label/pulse/… 目标 → 展开成图上相关元素（角 → 两条边 + 顶点 + 弧）
// - 思路卡 @ghost：fig= 显式列出，或从 arc/split/arrow/… 与旁白里的角名自动推断；cond= 显式列出，或按角名/关键词匹配条件原文
import type { FigureSpec, GhostCard, Problem, Step } from '../contracts';
import { sceneFromSpec, angleKeyFromAt, type Scene } from './scene';

const stripFig = (id: string) => id.trim().replace(/^fig:/, '');

function parseRayTok(tok: string): { v: string; p: string } | null {
  if (tok.length === 1) return { v: 'O', p: tok };
  if (tok.length === 2) return { v: tok[0], p: tok[1] };
  return null;
}

function extentIds(scene: Scene, raw: string): string[] {
  const out: string[] = [];
  for (const t of scene.texts) if (t.text.trim() === raw) out.push(t.id);
  return out;
}

/** 把一组图元 id（角弧 / 射线 / 线段 / 点）展开成图上所有要一起高亮的元素 id。 */
export function expandFigureEvidence(ids: string[], spec: FigureSpec | null | undefined): Set<string> {
  const scene = sceneFromSpec(spec);
  const out = new Set<string>();
  const addPoint = (name: string) => {
    if (scene.idSet.has(`pt_${name}`)) out.add(`pt_${name}`);
    for (const id of extentIds(scene, name)) out.add(id);
  };
  const addRay = (v: string, p: string) => {
    for (const r of scene.rays) {
      if (r.type !== 'ray' && r.type !== 'line') continue;
      if ((r.from === v && r.to === p) || (r.from === p && r.to === v && r.type === 'line')) {
        out.add(r.id); addPoint(v); addPoint(p);
      }
    }
  };
  const addSeg = (a: string, b: string) => {
    for (const r of scene.rays) {
      if (r.type !== 'segment') continue;
      if ((r.from === a && r.to === b) || (r.from === b && r.to === a)) {
        out.add(r.id); addPoint(a); addPoint(b);
      }
    }
    for (const m of scene.marks) {
      if (m.kind === 'equalTick' && (m.refs ?? []).some(x => x.replace(/^seg_/, '') === `${a}${b}` || x.replace(/^seg_/, '') === `${b}${a}`)) out.add(m.id);
    }
  };
  const addAngle = (x: string, v: string, y: string) => {
    const key = angleKeyFromAt([x, v, y]);
    for (const a of scene.arcs) if (angleKeyFromAt(a.at) === key) out.add(a.id);
    for (const m of scene.marks) {
      if (m.kind === 'rightAngle' && m.refs?.length === 3 && angleKeyFromAt(m.refs as [string, string, string]) === key) out.add(m.id);
      if (m.kind === 'equalArc' && (m.refs ?? []).some(r => r.replace(/^arc_/, '') === `${x}${v}${y}` || r.replace(/^arc_/, '') === `${y}${v}${x}`)) out.add(m.id);
    }
    addPoint(x); addPoint(v); addPoint(y);
    addRay(v, x); addRay(v, y);
    addSeg(v, x); addSeg(v, y);
  };

  for (const raw0 of ids) {
    const id = stripFig(raw0 ?? '');
    if (!id) continue;
    let m: RegExpExecArray | null;
    if ((m = /^arc_([A-Za-z])([A-Za-z])([A-Za-z])$/.exec(id))) { out.add(id); addAngle(m[1], m[2], m[3]); continue; }
    if ((m = /^ray_([A-Za-z])([A-Za-z])$/.exec(id))) { out.add(id); addRay(m[1], m[2]); addRay(m[2], m[1]); addPoint(m[1]); addPoint(m[2]); continue; }
    if ((m = /^seg_([A-Za-z])([A-Za-z])$/.exec(id))) { out.add(id); addSeg(m[1], m[2]); continue; }
    if ((m = /^bisector_([A-Za-z])([A-Za-z])$/.exec(id))) { addRay(m[1], m[2]); continue; }
    if ((m = /^pt_([A-Za-z])$/.exec(id))) { out.add(id); addPoint(m[1]); continue; }
    if ((m = /^right_([A-Za-z])([A-Za-z])([A-Za-z])$/.exec(id))) { out.add(id); addAngle(m[1], m[2], m[3]); continue; }
    if ((m = /^tick_([A-Za-z])([A-Za-z])$/.exec(id))) { out.add(id); addSeg(m[1], m[2]); continue; }
    if ((m = /^equalArc_([A-Za-z])([A-Za-z])([A-Za-z])$/.exec(id))) { out.add(id); addAngle(m[1], m[2], m[3]); continue; }
    if (/^[A-Za-z]$/.test(id)) { addPoint(id); continue; }
    // 宽容写法：不带前缀的 OM（射线/线段）、AOB（角）
    if (/^[A-Za-z]{2}$/.test(id)) { addRay(id[0], id[1]); addSeg(id[0], id[1]); continue; }
    if (/^[A-Za-z]{3}$/.test(id)) { addAngle(id[0], id[1], id[2]); continue; }
    if (scene.idSet.has(id)) out.add(id);
  }
  return out;
}

/** 当前步骤关联的图上证据：@focus fig + ∵ 里的 fig: + 本步 @fig 指令涉及的元素。 */
export function figIdsForStep(step: Step | null | undefined, spec: FigureSpec | null | undefined): string[] {
  if (!step) return [];
  const raw: string[] = [];
  if (step.focus) raw.push(...step.focus.fig);
  for (const r of step.reasons) for (const ref of r.refs) if (ref.startsWith('fig:')) raw.push(ref.slice(4));
  for (const op of step.figOps) {
    const a = op.args;
    if (op.op === 'arc') raw.push(a.arc ?? a.target ?? '');
    else if (op.op === 'label') raw.push(a.anchor ?? '');
    else if (op.op === 'tick') raw.push(a.target ?? '');
    else if (op.op === 'badge') raw.push(a.point ?? '');
    else if (['pulse', 'highlight', 'split', 'hide', 'reveal'].includes(op.op)) raw.push(...(a.ids ?? a.target ?? '').split(','));
    else if (a.target) raw.push(a.target);
  }
  return [...expandFigureEvidence(raw.filter(Boolean), spec)];
}

/** 思路卡关联的图上元素：显式 fig= 优先，另从 arc/split/arrow/brace/move 与旁白里的角名推断。 */
export function ghostFigIds(card: GhostCard | null | undefined, spec: FigureSpec | null | undefined): string[] {
  if (!card) return [];
  const raw: string[] = [...(card.fig ?? [])];
  const addArcName = (name: string) => {
    if (name.includes('>')) {
      const [a, b] = name.split('>');
      const ra = parseRayTok(a ?? ''), rb = parseRayTok(b ?? '');
      if (ra && rb) { raw.push(`arc_${ra.p}${ra.v}${rb.p}`); raw.push(`ray_${ra.v}${ra.p}`, `ray_${rb.v}${rb.p}`); }
    } else if (name.length === 3) {
      raw.push(`arc_${name}`, `ray_${name[1]}${name[0]}`, `ray_${name[1]}${name[2]}`);
    }
  };
  // 显式写了 fig= 就以它为准（它是作者指定的证据范围）；没写时才从绘图 op 与旁白里的角名推断
  if (!(card.fig && card.fig.length)) {
    for (const o of card.ops) {
      const tokens = o.match(/"[^"]*"|\S+/g) ?? [];
      const op = tokens[0];
      if (op === 'arc' && tokens[1]) addArcName(tokens[1]);
      else if (op === 'split' && tokens[1]) addArcName(tokens[1].split(':')[0]);
      else if ((op === 'arrow' || op === 'brace' || op === 'move') && tokens[1]) {
        const [a, b] = tokens[1].split('->');
        const pa = (a ?? '').trim(), pb = (b ?? '').trim();
        if (pa && pb) raw.push(`seg_${pa}${pb}`, `pt_${pa}`, `pt_${pb}`);
      } else if ((op === 'highlight' || op === 'dim') && tokens[1]) {
        raw.push(...tokens.slice(1).join(' ').split(',').map(s => s.trim().replace(/^fig:/, '')).filter(Boolean));
      }
    }
    for (const m of card.caption.matchAll(/∠\s*([A-Z]{3})/g)) addArcName(m[1]);
  }
  return [...expandFigureEvidence(raw.filter(Boolean), spec)];
}

/** 思路卡关联的题目条件：显式 cond= 优先；否则按旁白/op 里的角名、线段名与关键词（平分/中点）匹配条件原文。 */
export function ghostCondIds(card: GhostCard | null | undefined, problem: Pick<Problem, 'conditions'> | null | undefined): Set<string> {
  const out = new Set<string>();
  if (!card || !problem) return out;
  const valid = new Set(problem.conditions.map(c => c.id));
  const explicit = (card.conds ?? []).filter(id => /^C\d+$/.test(id));
  if (explicit.length) { for (const id of explicit) if (valid.has(id)) out.add(id); return out; }
  const names = new Set<string>();
  const addName = (n: string) => { if (n.length >= 2) names.add(n); };
  for (const m of card.caption.matchAll(/∠\s*([A-Z]{3})/g)) { addName(m[1]); addName(`∠${m[1]}`); }
  const addArcName = (name: string) => {
    if (name.includes('>')) {
      const [a, b] = name.split('>');
      const ra = parseRayTok(a ?? ''), rb = parseRayTok(b ?? '');
      if (ra && rb) { addName(`${ra.p}${ra.v}${rb.p}`); addName(`∠${ra.p}${ra.v}${rb.p}`); }
    } else if (name.length === 3) { addName(name); addName(`∠${name}`); } else addName(name);
  };
  for (const o of card.ops) {
    const tokens = o.match(/"[^"]*"|\S+/g) ?? [];
    if ((tokens[0] === 'arc' || tokens[0] === 'split') && tokens[1]) addArcName(tokens[1].split(':')[0]);
    if ((tokens[0] === 'arrow' || tokens[0] === 'brace' || tokens[0] === 'move') && tokens[1]) {
      for (const p of tokens[1].split('->')) addName(p.trim());
    }
  }
  const kw: string[] = [];
  if (/平分/.test(card.caption)) kw.push('平分');
  if (/中点/.test(card.caption)) kw.push('中点');
  for (const c of problem.conditions) {
    const t = c.text ?? '';
    if ([...names].some(n => n && t.includes(n))) out.add(c.id);
    else if (kw.some(k => t.includes(k))) out.add(c.id);
  }
  return out;
}

/**
 * 思路卡「依据」里给用户看的图元名称：不暴露引擎内部 id（pt_X / label_5 / ray_XX 等），
 * 统一翻译成对应的角（∠AOC）或线段（AB）；有角时优先只列角，线段题只列线段，都没有才退回到射线名。
 */
export function ghostEvidenceChips(card: GhostCard | null | undefined, spec: FigureSpec | null | undefined): string[] {
  if (!card) return [];
  const angles = new Set<string>();
  const segs = new Set<string>();
  const rays = new Set<string>();
  const addAngle = (name: string) => { if (/^[A-Za-z]{3}$/.test(name)) angles.add(`∠${name}`); };
  const addArcName = (name: string) => {
    if (name.includes('>')) {
      const [a, b] = name.split('>');
      const ra = parseRayTok(a ?? ''), rb = parseRayTok(b ?? '');
      if (ra && rb) addAngle(`${ra.p}${ra.v}${rb.p}`);
    } else addAngle(name);
  };
  const consider = (raw: string) => {
    const id = stripFig(raw ?? '');
    let m: RegExpExecArray | null;
    if ((m = /^arc_([A-Za-z]{3})$/.exec(id))) { addAngle(m[1]); return; }
    if ((m = /^seg_([A-Za-z]{2})$/.exec(id))) { segs.add(m[1]); return; }
    if ((m = /^ray_([A-Za-z]{2})$/.exec(id))) { rays.add(m[1]); return; }
    // pt_XX / label_XX / 其他引擎内部 id 一律不展示
  };
  for (const f of card.fig ?? []) consider(f);
  for (const o of card.ops) {
    const tokens = o.match(/"[^"]*"|\S+/g) ?? [];
    const op = tokens[0];
    if ((op === 'arc' || op === 'split') && tokens[1]) addArcName(tokens[1].split(':')[0]);
    else if ((op === 'arrow' || op === 'brace' || op === 'move') && tokens[1]) {
      const [a, b] = tokens[1].split(/->|>/);
      if (a && b) segs.add(`${a.trim()}${b.trim()}`);
    } else if ((op === 'highlight' || op === 'dim') && tokens[1]) {
      for (const t of tokens.slice(1).join(' ').split(',')) consider(t);
    }
  }
  for (const m of card.caption.matchAll(/∠\s*([A-Za-z]{3})/g)) addAngle(m[1]);
  // 只给了两条共顶点的射线（如 ray_OA、ray_OC）而没写角：翻译成它们夹出的角
  if (!angles.size && rays.size === 2) {
    const arr = [...rays];
    const a = arr[0], b = arr[1];
    if (a[0] === b[0]) addAngle(`${a[1]}${a[0]}${b[1]}`);
  }
  if (angles.size) return [...angles];
  if (segs.size) return [...segs];
  return [...rays];
}

/** 图上元素 id 的人话名字（给思路卡证据标签用）：arc_AOC → ∠AOC，seg_AB → AB，ray_OA → OA。 */
export function evidenceLabel(id: string): string {
  const s = stripFig(id);
  let m: RegExpExecArray | null;
  if ((m = /^arc_([A-Za-z]{3})$/.exec(s))) return `∠${m[1]}`;
  if ((m = /^seg_([A-Za-z]{2})$/.exec(s))) return m[1];
  if ((m = /^ray_([A-Za-z]{2})$/.exec(s))) return m[1];
  if ((m = /^pt_([A-Za-z])$/.exec(s))) return m[1];
  if ((m = /^right_([A-Za-z]{3})$/.exec(s))) return `直角∠${m[1]}`;
  if ((m = /^tick_([A-Za-z]{2})$/.exec(s))) return `${m[1]}（等长）`;
  return s;
}
