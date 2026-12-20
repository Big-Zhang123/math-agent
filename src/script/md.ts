import type { CheckDecl, FigureOp, GhostCard, MotionAngleDef, MotionPointDef, MotionSegmentDef, MotionSpec, MotionTime, ParsedScript, ScriptMeta, Step } from '../contracts';

// MathScript-MD 解析器（方案 §6 / 附录 B）
// 一行一义；错误带行号，供回灌修复。

const RE_META = /^@meta\b(.*)$/;
const RE_GHOST = /^@ghost\s+(\S+)\s+"([^"]*)"\s*(.*)$/;
const RE_STEP = /^###\s+S(\d+)(?:\s+:(\w+))?\s*$/;
const RE_BECAUSE = /^∵\s*(.*)$/;
const RE_SO = /^∴\s*(.*)$/;
const RE_FOCUS = /^@focus\b(.*)$/;
const RE_FIG = /^@fig\b(.*)$/;
const RE_CHECK = /^@check\s+(\S+)\s*\|\s*(.*)$/;
const RE_QED = /^@qed\s*$/;
const RE_TIME = /^@time\s+(-?\d+(?:\.\d+)?)\s*\.\.\s*(-?\d+(?:\.\d+)?)(?:\s+step=([\d.]+))?(?:\s+unit=(\S+))?$/;
const RE_PARAM = /^@param\s+(\w+)\s*=\s*(.+)$/;
const RE_MOVE = /^@move\s+(point|segment|angle)\s+(\S+)\s*(.*)$/;

function parseKV(rest: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /(\w+)=("([^"]*)"|([^\s]+))/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(rest))) out[m[1]] = m[3] !== undefined ? m[3] : m[4];
  return out;
}

function splitList(v: string | undefined): string[] {
  if (!v) return [];
  return v.split(',').map(s => s.trim()).filter(Boolean);
}

function parseFigOps(rest: string, line: number): FigureOp[] {
  return rest.split(';').map(s => s.trim()).filter(Boolean).map(raw => {
    const tokens = raw.match(/"[^"]*"|\S+/g) ?? [];
    const args: Record<string, string> = {};
    const op = tokens.shift() ?? '';
    for (const tk of tokens) {
      const eq = tk.indexOf('=');
      if (eq > 0) args[tk.slice(0, eq)] = tk.slice(eq + 1).replace(/^"|"$/g, '');
      else if (op === 'merge' || op === 'pulse' || op === 'highlight' || op === 'reveal' || op === 'hide') {
        // 位置参数：id 列表（支持逗号分隔）
        args.ids = args.ids ? `${args.ids},${tk}` : tk;
      } else if (op === 'label') {
        args[tk] = 'true';
      } else if (!args.target) args.target = tk;
      else args.extra = (args.extra ? args.extra + ',' : '') + tk;
    }
    // @fig arc arc_MON text="45°" marks=1 tone=derived
    if (op === 'arc' && args.target) args.arc = args.target;
    return { op, args, raw, line };
  });
}

export function parseScript(md: string): ParsedScript {
  const errors: ParsedScript['errors'] = [];
  const meta: ScriptMeta = { title: '', group: '', ease: 2, easeNote: '', knowledge: [], caseName: '-', answer: '' };
  const ghosts: GhostCard[] = [];
  const steps: Step[] = [];
  let section: 'none' | 'idea' | 'steps' | 'motion' = 'none';
  let cur: Step | null = null;
  let lastSid = 0;
  let inMathBlock = false;
  // ## 运动（动态点/线段/角的公式）
  let sawMotion = false;
  let motionStartLine = 0;
  let motionTime: MotionTime | null = null;
  const motionParams: Record<string, string> = {};
  const motionPoints: MotionPointDef[] = [];
  const motionSegments: MotionSegmentDef[] = [];
  const motionAngles: MotionAngleDef[] = [];

  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const ln = i + 1;
    if (!line) continue;

    if (inMathBlock) {
      const end = line.indexOf('$$');
      if (end >= 0) inMathBlock = false;
      if (cur) cur.conclusions.push({ text: line, line: ln });
      else errors.push({ line: ln, msg: '公式块不在任何步骤内' });
      continue;
    }
    if (line.startsWith('```')) continue; // 宽容：围栏不参与解析

    // 标题
    const h1 = line.match(/^#\s+(.*)$/);
    if (h1) { meta.title = h1[1].trim(); continue; }
    if (line === '## 思路' || line === '## 思路动画') { section = 'idea'; continue; }
    if (line === '## 运动' || line === '## 动态演示' || line === '## 运动演示') { section = 'motion'; continue; }
    if (line === '## 步骤' || line === '## 讲解') { section = 'steps'; continue; }
    if (line.startsWith('## ')) { section = 'steps'; continue; }

    let m: RegExpExecArray | null;
    if ((m = RE_META.exec(line))) {
      const kv = parseKV(m[1]);
      meta.group = kv.group ?? meta.group;
      meta.ease = Number(kv.ease ?? meta.ease) || 2;
      meta.easeNote = kv.easeNote ?? meta.easeNote;
      meta.knowledge = splitList(kv.knowledge);
      meta.caseName = kv.case ?? meta.caseName;
      meta.answer = kv.answer ?? meta.answer;
      continue;
    }

    // ---- ## 运动：@time / @param / @move ----
    if (/^@(time|param|move)\b/.test(line)) {
      if (section !== 'motion') errors.push({ line: ln, msg: '@time / @param / @move 只能写在「## 运动」下' });
      if (!motionStartLine) motionStartLine = ln;
      sawMotion = true;
      let mm: RegExpExecArray | null;
      if ((mm = RE_TIME.exec(line))) {
        const min = Number(mm[1]), max = Number(mm[2]);
        const unit = mm[4] || 's';
        if (!(max > min)) errors.push({ line: ln, msg: '@time 需要 min..max，且 max > min' });
        const step = mm[3] ? Number(mm[3]) : Math.max(0.01, (max - min) / 200);
        motionTime = { min, max, step: step > 0 ? step : 0.05, unit, line: ln };
      } else if ((mm = RE_PARAM.exec(line))) {
        const name = mm[1];
        if (name === 't' || name === 'pi' || name === 'PI') errors.push({ line: ln, msg: `@param 不能覆盖内置变量 ${name}` });
        else motionParams[name] = mm[2].trim();
      } else if ((mm = RE_MOVE.exec(line))) {
        const kind = mm[1], id = mm[2], kv = parseKV(mm[3]);
        if (kind === 'point') {
          if (!kv.x || !kv.y) errors.push({ line: ln, msg: '@move point 需要 x="公式" y="公式"' });
          else motionPoints.push({ id, x: kv.x, y: kv.y, label: kv.label || id, line: ln });
        } else if (kind === 'segment') {
          if (!kv.from || !kv.to) errors.push({ line: ln, msg: '@move segment 需要 from="点" to="点"' });
          else motionSegments.push({ id, from: kv.from, to: kv.to, line: ln });
        } else if (kind === 'angle') {
          if (!kv.at || !kv.from || !kv.to) errors.push({ line: ln, msg: '@move angle 需要 at="顶点" from="点" to="点"' });
          else motionAngles.push({ id, at: kv.at, from: kv.from, to: kv.to, label: kv.label, line: ln });
        }
      } else {
        errors.push({ line: ln, msg: `未知的运动指令：${line.split(/\s/)[0]}` });
      }
      continue;
    }

    if ((m = RE_GHOST.exec(line))) {
      if (section !== 'idea') errors.push({ line: ln, msg: '@ghost 只能出现在「## 思路」下' });
      // @ghost G1 "旁白" fig=ray_OA,arc_AOC cond=C1,C2 arc OA>OC "∠AOC" ; split AOC:2
      // fig= / cond=(或 refs=) 是证据关联字段，其余 token 仍是思路动画的绘图 op
      const fig: string[] = [], conds: string[] = [];
      let rest = m[3] ?? '';
      rest = rest.replace(/(^|\s)(fig|cond|refs)=([^\s;]+)/g, (_all, _sp, k: string, v: string) => {
        const arr = v.split(',').map(s => s.trim().replace(/^fig:/, '')).filter(Boolean);
        if (k === 'fig') fig.push(...arr); else conds.push(...arr);
        return ' ';
      });
      const ops = rest.split(';').map(s => s.trim()).filter(Boolean);
      ghosts.push({ id: m[1], caption: m[2], ops, fig: [...new Set(fig)], conds: [...new Set(conds)], line: ln });
      continue;
    }

    if ((m = RE_STEP.exec(line))) {
      if (section !== 'steps') errors.push({ line: ln, msg: '### S# 只能出现在「## 步骤」下' });
      const n = Number(m[1]);
      if (n !== lastSid + 1) errors.push({ line: ln, msg: `步骤编号必须从 S1 递增：期望 S${lastSid + 1}，实际 S${n}` });
      lastSid = n;
      cur = {
        sid: `S${n}`, kind: (m[2] as Step['kind']) || undefined,
        reasons: [], conclusions: [], figOps: [], checks: [], notes: [], line: ln,
      };
      steps.push(cur);
      continue;
    }

    if ((m = RE_BECAUSE.exec(line))) {
      if (!cur) { errors.push({ line: ln, msg: '∵ 不在任何步骤内' }); continue; }
      const body = m[1].trim();
      const bar = body.indexOf('|');
      const refs = splitList(bar >= 0 ? body.slice(0, bar) : body);
      const text = bar >= 0 ? body.slice(bar + 1).trim() : '';
      if (!refs.length) errors.push({ line: ln, msg: '∵ 后缺少引用（C#/S#/K_*/M_*/fig:）' });
      cur.reasons.push({ refs, text, line: ln });
      continue;
    }

    if ((m = RE_SO.exec(line))) {
      if (!cur) { errors.push({ line: ln, msg: '∴ 不在任何步骤内' }); continue; }
      let body = m[1].trim();
      // 行内 $$...$$ 拆成独立公式行
      const formula = body.match(/^\$\$(.+)\$\$$/);
      if (formula) body = `$$${formula[1]}$$`;
      if (body.startsWith('$$') && !body.endsWith('$$')) inMathBlock = true;
      cur.conclusions.push({ text: body, line: ln });
      continue;
    }

    if ((m = RE_FOCUS.exec(line))) {
      if (!cur) { errors.push({ line: ln, msg: '@focus 不在任何步骤内' }); continue; }
      const kv = parseKV(m[1]);
      cur.focus = { conds: splitList(kv.cond), steps: [], fig: splitList(kv.fig), line: ln };
      // cond 里允许混写 S#（同时高亮步骤）
      const all = cur.focus.conds;
      cur.focus.conds = all.filter(x => !/^S\d+$/.test(x));
      cur.focus.steps = all.filter(x => /^S\d+$/.test(x));
      continue;
    }

    if ((m = RE_FIG.exec(line))) {
      if (!cur) { errors.push({ line: ln, msg: '@fig 不在任何步骤内' }); continue; }
      cur.figOps.push(...parseFigOps(m[1], ln));
      continue;
    }

    if ((m = RE_CHECK.exec(line))) {
      if (!cur) { errors.push({ line: ln, msg: '@check 不在任何步骤内' }); continue; }
      const clauses = m[2].split(';').map(s => s.trim()).filter(Boolean);
      const lets = clauses.filter(c => c.startsWith('let ')).map(c => c.slice(4).trim());
      const exp = clauses.find(c => c.startsWith('expect '));
      if (!exp) errors.push({ line: ln, msg: '@check 缺少 expect 子句' });
      const decl: CheckDecl = { id: m[1], lets, expect: exp ? exp.slice(7).trim() : '', raw: line, line: ln };
      cur.checks.push(decl);
      continue;
    }

    if (RE_QED.test(line)) {
      if (cur) cur.kind = 'conclude';
      continue;
    }

    if (line.startsWith('@')) {
      errors.push({ line: ln, msg: `未知指令：${line.split(/\s/)[0]}` });
      continue;
    }

    // 普通文字行
    if (cur) cur.notes.push(line);
    else if (section === 'idea' && ghosts.length) ghosts[ghosts.length - 1].caption += ` ${line}`;
  }

  // 每步的 Markdown 原文（工程模式展示）：从 "### S#" 到下一步/下一个 "## " 之前
  const srcLines = md.replace(/\r\n?/g, '\n').split('\n');
  for (let si = 0; si < steps.length; si++) {
    const start = steps[si].line - 1;
    let end = si + 1 < steps.length ? steps[si + 1].line - 1 : srcLines.length;
    for (let k = start + 1; k < end; k++) {
      if (/^##\s/.test(srcLines[k].trim())) { end = k; break; }
    }
    steps[si].raw = srcLines.slice(start, end).join('\n').replace(/\s+$/, '');
  }

  if (!meta.title) errors.push({ line: 1, msg: '缺少标题行（# 解法…）' });
  if (steps.length === 0) errors.push({ line: 1, msg: '没有任何步骤（## 步骤 / ### S1 …）' });
  if (inMathBlock) errors.push({ line: lines.length, msg: '$$ 公式块未闭合' });

  let motion: MotionSpec | undefined;
  if (sawMotion) {
    if (!motionPoints.length && !motionSegments.length && !motionAngles.length) {
      errors.push({ line: motionStartLine || 1, msg: '「## 运动」里没有任何 @move（point / segment / angle）' });
    }
    if (!motionTime) {
      errors.push({ line: motionStartLine || 1, msg: '「## 运动」缺少 @time min..max（例如 @time 0..12 step=0.05 unit=s）' });
      motionTime = { min: 0, max: 10, step: 0.05, unit: 's', line: motionStartLine || 1 };
    }
    motion = { time: motionTime, params: motionParams, points: motionPoints, segments: motionSegments, angles: motionAngles };
  }
  return { meta, ghosts, steps, errors, motion };
}
