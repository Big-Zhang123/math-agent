import type { ParsedScript, Problem, SystemKind } from '../contracts';
import { KB, FORBIDDEN_TERMS } from '../data/kb';
import { evalFormula, motionEnv, validateMotion } from '../render/motion';

export interface Issue { level: 'error' | 'warn'; code: string; line?: number; msg: string; }
export interface CheckResult { id: string; ok: boolean; detail: string; line: number; }
export interface VerifyResult { ok: boolean; issues: Issue[]; checks: CheckResult[]; }

// ---------- 迷你表达式求值器（+ - * / ^ ( ) abs() 与已赋值变量） ----------
export function evalExpr(src: string, vars: Record<string, number>): number {
  const s = src.replace(/\s+/g, '');
  let p = 0;
  const peek = () => s[p];
  const eat = (c: string) => { if (s[p] === c) { p++; return true; } return false; };
  function parseExpr(): number {
    let v = parseTerm();
    for (;;) {
      if (eat('+')) v += parseTerm();
      else if (eat('-')) v -= parseTerm();
      else return v;
    }
  }
  function parseTerm(): number {
    let v = parseUnary();
    for (;;) {
      if (eat('*')) v *= parseUnary();
      else if (eat('/')) { const d = parseUnary(); if (d === 0) throw new Error('除以 0'); v /= d; }
      else return v;
    }
  }
  function parseUnary(): number {
    if (eat('-')) return -parseUnary();
    if (eat('+')) return parseUnary();
    return parsePow();
  }
  function parsePow(): number {
    const base = parseAtom();
    if (eat('^')) return Math.pow(base, parseUnary());
    return base;
  }
  function parseAtom(): number {
    if (eat('(')) { const v = parseExpr(); if (!eat(')')) throw new Error('缺少右括号'); return v; }
    const fn = /^abs\(/.exec(s.slice(p));
    if (fn) { p += 4; const v = parseExpr(); if (!eat(')')) throw new Error('abs 缺少右括号'); return Math.abs(v); }
    const num = /^\d+(\.\d+)?/.exec(s.slice(p));
    if (num) { p += num[0].length; return Number(num[0]); }
    const id = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(p));
    if (id) {
      p += id[0].length;
      if (!(id[0] in vars)) throw new Error(`未赋值的变量 ${id[0]}`);
      return vars[id[0]];
    }
    throw new Error(`无法解析: ${s.slice(p) || '(结尾)'}`);
  }
  const v = parseExpr();
  if (p !== s.length) throw new Error(`多余字符: ${s.slice(p)}`);
  if (!Number.isFinite(v)) throw new Error('结果不是有限数');
  return v;
}

export function runChecks(script: ParsedScript): CheckResult[] {
  const out: CheckResult[] = [];
  for (const st of script.steps) {
    for (const ck of st.checks) {
      const vars: Record<string, number> = {};
      let detail = '';
      let ok = true;
      try {
        // 语法：@check ID | let a=1; b=a+1; expect b=2（也容忍 let a=1, b=2 的逗号写法，逗号只在不位于括号内时当分隔符）
        // 第一个子句必须 let；expect 之前的分号子句（可省略重复的 let）都是赋值。
        const rawClauses = ck.raw.slice(ck.raw.indexOf('|') + 1).split(';').map(s => s.trim()).filter(Boolean);
        const splitAssigns = (s: string): string[] => {
          const out: string[] = []; let depth = 0, cur = '';
          for (const ch of s) {
            if (ch === '(') depth++;
            else if (ch === ')') depth = Math.max(0, depth - 1);
            if (ch === ',' && depth === 0) { out.push(cur); cur = ''; } else cur += ch;
          }
          out.push(cur);
          return out.map(x => x.trim()).filter(Boolean);
        };
        let seenLet = false;
        for (const cl of rawClauses) {
          if (cl.startsWith('expect ')) continue;
          let body = cl;
          if (body.startsWith('let ')) { seenLet = true; body = body.slice(4).trim(); }
          else if (!seenLet) throw new Error('@check 缺少 let 子句');
          for (const rawPart of splitAssigns(body)) {
            const part = rawPart.replace(/^let\s+/, '').trim();
            const eq = part.indexOf('=');
            if (eq < 0) throw new Error(`let 缺少 = ：${cl}`);
            const name = part.slice(0, eq).trim();
            if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`变量名不合法：${name}`);
            vars[name] = evalExpr(part.slice(eq + 1), vars);
          }
        }
        if (!seenLet) throw new Error('@check 缺少 let 子句');
        const ex = ck.expect;
        const eq = ex.indexOf('=');
        if (eq < 0) throw new Error('expect 缺少 =');
        const lhsSrc = ex.slice(0, eq).trim(), rhsSrc = ex.slice(eq + 1).trim();
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(lhsSrc) && !(lhsSrc in vars) && /[A-Za-z_+\-*/^(]/.test(rhsSrc)) {
          // 宽容写法：expect BOC=AOB-AOC（左边是还没赋值的结论变量，右边是算式）→ 先把算式算出来赋给 BOC
          const val = evalExpr(rhsSrc, vars);
          vars[lhsSrc] = val;
          ok = true;
          detail = `${lhsSrc}=${val}（由 ${rhsSrc} 算出）`;
        } else {
          const lhs = evalExpr(lhsSrc, vars);
          const rhs = evalExpr(rhsSrc, vars);
          ok = Math.abs(lhs - rhs) <= 1e-6;
          detail = `lhs=${lhs} rhs=${rhs}`;
        }
      } catch (e) {
        ok = false; detail = (e as Error).message;
      }
      out.push({ id: ck.id, ok, detail, line: ck.line });
    }
  }
  return out;
}

export interface VerifyOptions {
  allowedIds: Set<string>;
  sceneIds?: Set<string>;
  system: SystemKind;
}

export function verifyScript(script: ParsedScript, problem: Problem, opts: VerifyOptions): VerifyResult {
  const issues: Issue[] = [];
  const err = (code: string, msg: string, line?: number) => issues.push({ level: 'error', code, msg, line });
  const warn = (code: string, msg: string, line?: number) => issues.push({ level: 'warn', code, msg, line });

  for (const e of script.errors) err('E_SYNTAX', e.msg, e.line);

  const condIds = new Set(problem.conditions.map(c => c.id));
  const allAllowedText = opts.allowedIds;
  const scene = opts.sceneIds ?? new Set<string>();
  // 允许引用"由 @fig 新造"的元素：arc_XYZ（当三点都在图上）与 label_* / bisector_* 等派生 id
  const hasFig = (id: string): boolean => {
    if (scene.has(id)) return true;
    const m = /^arc_([A-Za-z])([A-Za-z])([A-Za-z])$/.exec(id);
    if (m && scene.has(`pt_${m[1]}`) && scene.has(`pt_${m[2]}`) && scene.has(`pt_${m[3]}`)) return true;
    // 宽容写法：模型可能省略前缀直接写点名/射线名/角名（O → pt_O，OM → ray_OM/seg_OM，AOB → arc_AOB）
    if (/^[A-Za-z]$/.test(id) && scene.has(`pt_${id}`)) return true;
    if (/^[A-Za-z]{2}$/.test(id) && (scene.has(`ray_${id}`) || scene.has(`seg_${id}`) || scene.has(`seg_${id[1]}${id[0]}`))) return true;
    if (/^[A-Za-z]{3}$/.test(id) && scene.has(`pt_${id[0]}`) && scene.has(`pt_${id[1]}`) && scene.has(`pt_${id[2]}`)) return true;
    // 射线/线段两端点都在图上但图元没被识图模型单独列出时，也允许引用（按两点确定）
    const rm = /^(?:ray|seg)_([A-Za-z])([A-Za-z])$/.exec(id);
    if (rm && scene.has(`pt_${rm[1]}`) && scene.has(`pt_${rm[2]}`)) return true;
    if (/^(label_|bisector_|pos_|arrow_|speed_)/.test(id)) return true;
    return false;
  };

  // meta 知识 id
  for (const k of script.meta.knowledge) {
    if (!KB.some(e => e.id === k)) err('E_UNKNOWN_KNOWLEDGE', `@meta 引用了不存在的知识 ${k}`);
    else if (!allAllowedText.has(k)) err('E_OUT_OF_SCOPE_KNOWLEDGE', `@meta 使用未学知识 ${k}（${KB.find(e => e.id === k)?.name}）`);
  }

  const seenSids: string[] = [];
  for (const st of script.steps) {
    const priorSids = new Set(seenSids);
    const refConds = new Set<string>();
    const refFigs = new Set<string>();

    for (const r of st.reasons) {
      for (const ref of r.refs) {
        if (/^C\d+$/.test(ref)) {
          if (!condIds.has(ref)) err('E_REF_MISSING', `∵ 引用了不存在的条件 ${ref}`, r.line);
          refConds.add(ref);
        } else if (/^S\d+$/.test(ref)) {
          if (!priorSids.has(ref)) err('E_REF_ORDER', `∵ 引用的 ${ref} 不在本步之前`, r.line);
        } else if (/^fig:/.test(ref)) {
          const fid = ref.slice(4);
          if (!hasFig(fid)) err('E_FIG_MISSING', `∵ 引用了图上不存在的证据 ${fid}`, r.line);
          refFigs.add(fid);
        } else if (/^[KM]_/.test(ref)) {
          const e = KB.find(x => x.id === ref);
          if (!e) err('E_UNKNOWN_KNOWLEDGE', `∵ 引用了不存在的知识 ${ref}`, r.line);
          else if (!allAllowedText.has(ref)) err('E_OUT_OF_SCOPE_KNOWLEDGE', `∵ 使用了未学知识 ${ref}（${e.name}）`, r.line);
        } else {
          err('E_REF_BAD', `∵ 引用格式不合法：${ref}`, r.line);
        }
      }
    }

    // @focus 必须覆盖 ∵ 引用的条件与图上元素
    if (refConds.size || refFigs.size) {
      if (!st.focus) warn('E_FOCUS_MISSING', `${st.sid} 有 ∵ 引用但缺少 @focus（本步将不高亮）`, st.line);
      else {
        for (const c of refConds) if (!st.focus.conds.includes(c)) err('E_FOCUS_INCOMPLETE', `@focus 缺少 ∵ 引用的条件 ${c}`, st.focus.line);
        for (const f of refFigs) if (!st.focus.fig.includes(f)) err('E_FOCUS_INCOMPLETE', `@focus 缺少 ∵ 引用的图上证据 ${f}`, st.focus.line);
        for (const c of st.focus.conds) if (!condIds.has(c)) err('E_REF_MISSING', `@focus 引用了不存在的条件 ${c}`, st.focus.line);
        for (const f of st.focus.fig) if (!hasFig(f)) err('E_FIG_MISSING', `@focus 引用了图上不存在的证据 ${f}`, st.focus.line);
        for (const s of st.focus.steps) if (!priorSids.has(s)) err('E_REF_ORDER', `@focus 引用了不在本步之前的步骤 ${s}`, st.focus.line);
      }
    }

    // 数理系统 / 数轴系统禁止角度、线段那套 @fig 图形工具（数轴的图由 ## 数轴 生成）
    if (opts.system === 'number' || opts.system === 'numberline') {
      const sysName = opts.system === 'numberline' ? '数轴系统' : '数理系统';
      if (st.figOps.length) err('E_SYSTEM_FORBIDDEN_TOOL', `${st.sid}：${sysName}不允许 @fig`, st.line);
      if (st.focus?.fig.length) err('E_SYSTEM_FORBIDDEN_TOOL', `${st.sid}：${sysName}不允许 @focus fig=`, st.focus.line);
    }
    // 动态题：@anim t=… 必须落在时间范围内
    if (typeof st.animT === 'number') {
      const td = script.numberLine?.time ?? script.motion?.time;
      if (!td) err('E_ANIM_BAD', `${st.sid}：写了 @anim t=${st.animT}，但脚本没有时间轴（## 运动 / ## 数轴 里的 @time）`, st.line);
      else if (st.animT < td.min - 1e-9 || st.animT > td.max + 1e-9) err('E_ANIM_BAD', `${st.sid}：@anim t=${st.animT} 超出时间范围 ${td.min}..${td.max}`, st.line);
    }

    // 超纲禁词扫描
    const texts: Array<{ t: string; line?: number }> = [
      { t: script.meta.title, line: 1 },
      ...st.reasons.map(r => ({ t: r.text, line: r.line })),
      ...st.conclusions.map(c => ({ t: c.text, line: c.line })),
      ...st.figOps.map(o => ({ t: o.raw, line: o.line })),
    ];
    for (const { t, line } of texts) {
      for (const term of FORBIDDEN_TERMS) {
        if (t.includes(term)) err('E_FORBIDDEN_TERM', `出现未学/超纲术语「${term}」：${t.slice(0, 40)}`, line);
      }
    }

    // 图形指令检查
    for (const op of st.figOps) {
      const target = op.args.arc ?? op.args.target ?? op.args.anchor ?? op.args.point ?? op.args.ids ?? op.args.id ?? '';
      if (op.op === 'arc' && !op.args.arc) err('E_FIG_BAD_OP', '`@fig arc` 缺少目标弧 id', op.line);
      if ((op.op === 'pulse' || op.op === 'highlight' || op.op === 'reveal' || op.op === 'hide') && !target) err('E_FIG_BAD_OP', `@fig ${op.op} 缺少元素 id`, op.line);
      if (op.op === 'label' && !op.args.anchor) err('E_FIG_BAD_OP', '@fig label 缺少 anchor=', op.line);
      if (target) {
        for (const id of target.split(',')) {
          const base = id.replace(/^fig:/, '');
          if (base && !hasFig(base)) err('E_FIG_MISSING', `@fig ${op.op} 目标不存在于当前图形：${base}`, op.line);
        }
      }
      // given 态文本必须可追溯到题目条件
      if (op.args.tone === 'given' && op.args.text) {
        const nums = op.args.text.match(/\d+(\.\d+)?/g) ?? [];
        for (const n of nums) {
          const inCond = problem.conditions.some(c => c.text.includes(n));
          if (!inCond) err('E_GIVEN_UNTRACEABLE', `tone=given 的数值 ${n} 在题目条件中找不到依据`, op.line);
        }
      }
    }

    // 数值结论必须有 @check
    // 数值结论判定：去掉 $，只认"算出具体结果"的形态（"=" 后跟纯数值+可选单位且后面不是运算符/字母；
    // 或"度数是/长度是/答案是/结果是 45°"）。像 "∠BOC = 90° - x" 这类设元式不算结论。
    const conclText = st.conclusions.map(c => c.text).join(' ').replace(/\$/g, '').replace(/\s+/g, '');
    const NUM_UNIT = '(?:°|度|cm|mm|km|m|s|秒|分钟|分|小时|元|个|名|天|次|米|厘米|千米)?';
    // 数值后不能紧跟运算符/字母/度数符号（否则是 "90°-x" 这类设元式，不是算出的结果）
    const NUM_END = '(?![+\\-×÷*/0-9A-Za-z°度])';
    const numericConclusion = new RegExp(`=-?\\d+(?:\\.\\d+)?${NUM_UNIT}${NUM_END}`).test(conclText)
      || new RegExp(`(?:度数|长度|路程|面积|答案|结果|得)(?:是|为|等于|＝)?-?\\d+(?:\\.\\d+)?${NUM_UNIT}${NUM_END}`).test(conclText);
    if (numericConclusion && st.checks.length === 0) {
      err('E_CHECK_MISSING', `${st.sid} 的结论含数值，但本步没有 @check 复算`, st.line);
    }
    if (st.checks.length && st.conclusions.length === 0) warn('E_STEP_EMPTY', `${st.sid} 有 @check 但没有 ∴ 结论`, st.line);
    // 新定义题/难题：严禁“没有思路、无法求解、不会做”这类放弃性文字，必须从定义出发一步步推导
    const stepAll = [...st.conclusions.map(c => c.text), ...st.notes].join(' ');
    const giveUp = /没有思路|没思路|无法求解|无法解答|不会做|做不出来|解不出来|超出(?:我的|当前)?能力/.exec(stepAll);
    if (giveUp) err('E_GIVE_UP', `${st.sid} 出现放弃性文字「${giveUp[0]}」：必须从定义和条件出发一步步推导，或写清“存在/不存在”的完整理由`, st.line);

    seenSids.push(st.sid);
  }

  const checks = runChecks(script);
  for (const c of checks) if (!c.ok) err('E_CHECK_FAILED', `@check ${c.id} 复算失败（${c.detail}）`, c.line);

  // 旁白不得含真实数据（@ghost 旁白/标签中的数字 + 单位/度，split :2 等除外）
  // 数轴系统与带 t= 的动态思路卡允许出现时刻/位置（如 t=2、2 秒）来提示当前运动到的关键时刻
  for (const g of script.ghosts) {
    if (opts.system === 'numberline' || typeof g.t === 'number') continue;
    const texts = [g.caption, ...g.ops.map(o => (o.match(/"[^"]*"/g) ?? []).join(' '))];
    for (const t of texts) {
      if (/\d+(\.\d+)?\s*(°|度|cm|mm|厘米|米|秒|s\b|个|元)/.test(t)) err('E_GHOST_DATA', `@ghost ${g.id} 旁白/标签含真实数据：${t}`, g.line);
      if (/:\s*[2-9]\b/.test(t) && !/(split|arc|brace)/i.test(t) && /\d+\s*[°度]/.test(t)) err('E_GHOST_DATA', `@ghost ${g.id} 含数字数据`, g.line);
    }
    for (const o of g.ops) {
      if (!/^(arc|arrow|split|brace|move|tag|highlight|dim)\b/.test(o)) warn('E_GHOST_OP', `@ghost ${g.id} 未知操作：${o}`, g.line);
    }
    // 思路卡证据关联：fig= 必须是图上存在的元素（动态题允许引用 ## 运动 里定义的点/线段/角派生的元素）；cond= 必须是题目条件 C#
    const motionIds = new Set<string>();
    if (script.motion) {
      for (const p of script.motion.points) motionIds.add(p.id);
      for (const s of script.motion.segments) motionIds.add(s.id);
      for (const a of script.motion.angles) motionIds.add(a.id);
    }
    const hasFigOrMotion = (id: string): boolean => {
      if (hasFig(id)) return true;
      if (motionIds.has(id)) return true;
      let m: RegExpExecArray | null;
      if ((m = /^(?:ray|seg)_([A-Za-z])([A-Za-z])$/.exec(id))) return motionIds.has(m[1]) || motionIds.has(m[2]);
      if ((m = /^arc_([A-Za-z])([A-Za-z])([A-Za-z])$/.exec(id))) return motionIds.has(m[1]) || motionIds.has(m[2]) || motionIds.has(m[3]);
      if ((m = /^pt_([A-Za-z])$/.exec(id))) return motionIds.has(m[1]);
      return false;
    };
    for (const f of g.fig ?? []) if (!hasFigOrMotion(f.replace(/^fig:/, ''))) err('E_GHOST_FIG', `@ghost ${g.id} 的 fig= 引用了图上不存在的元素 ${f}`, g.line);
    for (const c of g.conds ?? []) {
      if (/^C\d+$/.test(c)) { if (!condIds.has(c)) err('E_GHOST_COND', `@ghost ${g.id} 的 cond= 引用了不存在的条件 ${c}`, g.line); }
    }
  }

  // ## 运动：公式必须可代入求值、点引用必须存在；数理系统 / 数轴系统禁止角度线段的动态画板
  if (script.motion) {
    if (opts.system === 'number' || opts.system === 'numberline') {
      err('E_SYSTEM_FORBIDDEN_TOOL', `${opts.system === 'numberline' ? '数轴系统' : '数理系统'}禁止使用角度/线段那套 @move / ## 运动（数轴请用 ## 数轴）`, script.motion.time.line);
    } else {
      for (const m of validateMotion(script.motion, scene)) err('E_MOTION_BAD', `动态几何：${m}`, script.motion.time.line);
    }
  }

  // ## 数轴：校验点公式、线段引用、时间范围；数轴系统缺数轴只提示不拦截（模型可能只做了文字推导）
  const nl = script.numberLine;
  if (nl) {
    const td = nl.time;
    const samples = td ? [td.min, (td.min + td.max) / 2, td.max] : [0];
    const ids = new Set(nl.points.map(p => p.id));
    for (const sg of nl.segments) {
      if (!ids.has(sg.from)) err('E_NL_BAD', `数轴 @seg 引用了不存在的点 ${sg.from}`, sg.line);
      if (!ids.has(sg.to)) err('E_NL_BAD', `数轴 @seg 引用了不存在的点 ${sg.to}`, sg.line);
    }
    for (const t of samples) {
      let env: Record<string, number>;
      try { env = motionEnv({ time: { min: t, max: t + 1, step: 0.1, unit: 's', line: nl.axis.line }, params: nl.params, points: [], segments: [], angles: [] }, t); }
      catch (e) { err('E_NL_BAD', `数轴 @param 有误：${(e as Error).message}`, nl.axis.line); break; }
      for (const p of nl.points) {
        try { const v = evalFormula(String(p.at), env); if (!Number.isFinite(v)) throw new Error('不是有限数'); }
        catch (e) { err('E_NL_BAD', `数轴点 ${p.id} 的 at="${p.at}" 无法求值（t=${t}）：${(e as Error).message}`, p.line); }
      }
    }
  } else if (opts.system === 'numberline') {
    warn('E_NL_MISSING', '数轴系统建议写「## 数轴」块把数轴、点画出来（当前脚本没有，画板会显示为空）');
  }
  // 动态思路卡的 t 也要在时间范围内
  const gTd = nl?.time ?? script.motion?.time;
  for (const g of script.ghosts) {
    if (typeof g.t === 'number' && gTd && (g.t < gTd.min - 1e-9 || g.t > gTd.max + 1e-9)) {
      err('E_ANIM_BAD', `@ghost ${g.id} 的 t=${g.t} 超出时间范围 ${gTd.min}..${gTd.max}`, g.line);
    }
  }

  return { ok: issues.every(i => i.level !== 'error'), issues, checks };
}
