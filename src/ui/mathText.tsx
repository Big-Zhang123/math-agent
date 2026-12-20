import type { ComponentChildren, VNode } from 'preact';

// 轻量数学排版：$…$ 行内、$$…$$ 独立行。支持 \frac{}{}、上标 ^、下标 _、常用符号与 \text{}。
// （不引入 KaTeX 之类的重依赖，保证单 HTML 体积小、file:// 离线可用。）

const SYMBOLS: Record<string, string> = {
  times: '×', cdot: '·', div: '÷', angle: '∠', triangle: '△', circ: '°', degree: '°',
  parallel: '∥', perp: '⊥', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠',
  approx: '≈', pm: '±', because: '∵', therefore: '∴', Rightarrow: '⇒', rightarrow: '→',
  leftarrow: '←', leftrightarrow: '↔', pi: 'π', alpha: 'α', beta: 'β', gamma: 'γ', theta: 'θ',
  odot: '⊙', square: '□', cong: '≌', sim: '∽', infty: '∞', in: '∈', cup: '∪', cap: '∩',
  quad: ' ', qquad: '  ',
};
const SKIP = new Set(['left', 'right', 'displaystyle', 'limits', 'nolimits', 'big', 'Big', 'bigl', 'bigr']);

/** tex[i] === '{'：返回花括号内文本与闭合后的下标 */
function readGroup(tex: string, i: number): [string, number] {
  let depth = 0; const start = i + 1;
  for (let j = i; j < tex.length; j++) {
    if (tex[j] === '{') depth++;
    else if (tex[j] === '}') { depth--; if (depth === 0) return [tex.slice(start, j), j + 1]; }
  }
  return [tex.slice(start), tex.length];
}

/** 命令参数：{...} 或单个 token（\cmd 或一个字符） */
function readArg(tex: string, i: number): [string, number] {
  while (tex[i] === ' ') i++;
  if (tex[i] === '{') return readGroup(tex, i);
  if (tex[i] === '\\') {
    const m = /^\\([A-Za-z]+|[,;! ])/.exec(tex.slice(i));
    if (m) return [m[0], i + m[0].length];
  }
  return [tex[i] ?? '', i + 1];
}

function renderTex(tex: string, keyPrefix = 'm'): ComponentChildren[] {
  const out: ComponentChildren[] = [];
  let buf = ''; let i = 0; let k = 0;
  const flush = () => { if (buf) { out.push(buf); buf = ''; } };
  while (i < tex.length) {
    const c = tex[i];
    if (c === '\\') {
      const m = /^\\([A-Za-z]+|[,;! ])/.exec(tex.slice(i));
      if (!m) { i++; continue; }
      const cmd = m[1];
      i += m[0].length;
      if (cmd === 'frac' || cmd === 'dfrac' || cmd === 'tfrac') {
        const [a, i2] = readArg(tex, i);
        const [b, i3] = readArg(tex, i2);
        i = i3; flush();
        const id = ++k;
        out.push(
          <span class="frac" key={`${keyPrefix}f${id}`}>
            <span class="num">{renderTex(a, `${keyPrefix}f${id}n`)}</span>
            <span class="den">{renderTex(b, `${keyPrefix}f${id}d`)}</span>
          </span>,
        );
      } else if (cmd === 'text' || cmd === 'mathrm' || cmd === 'mathbf' || cmd === 'operatorname') {
        const [a, i2] = readArg(tex, i); i = i2; buf += a;
      } else if (cmd === 'sqrt') {
        const [a, i2] = readArg(tex, i); i = i2; flush();
        out.push(<span key={`${keyPrefix}r${++k}`}>√({renderTex(a, `${keyPrefix}r${k}`)})</span>);
      } else if (SKIP.has(cmd)) {
        /* 忽略排版修饰 */
      } else if (cmd === ',' || cmd === ';' || cmd === '!' || cmd === ' ' || cmd === ':') {
        /* 细空格：这里用紧凑排版，不加空格 */
      } else if (SYMBOLS[cmd] !== undefined) {
        buf += SYMBOLS[cmd];
      } else {
        buf += cmd; // 未知命令：直接显示命令名，避免整段公式消失
      }
      continue;
    }
    if (c === '^' || c === '_') {
      const [a, i2] = readArg(tex, i + 1);
      i = i2; flush();
      const id = ++k;
      out.push(c === '^'
        ? <sup key={`${keyPrefix}u${id}`}>{renderTex(a, `${keyPrefix}u${id}`)}</sup>
        : <sub key={`${keyPrefix}d${id}`}>{renderTex(a, `${keyPrefix}d${id}`)}</sub>);
      continue;
    }
    if (c === '{') { const [a, i2] = readGroup(tex, i); i = i2; buf += a; continue; }
    if (c === '}') { i++; continue; }
    // 普通空格在公式里没有意义，直接丢弃；中文文字仍原样保留
    if (c === ' ' || c === '\t' || c === '\n') { i++; continue; }
    buf += c; i++;
  }
  flush();
  return out;
}

function texToPlain(tex: string): string {
  return tex
    .replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, '($1)/($2)')
    .replace(/\\(?:times|cdot)/g, '×').replace(/\\div/g, '÷').replace(/\\angle/g, '∠')
    .replace(/\\triangle/g, '△').replace(/\\circ/g, '°').replace(/\^\{?([0-9]+)\}?/g, '^$1')
    .replace(/\\[,;!]/g, '').replace(/\\left|\\right/g, '').replace(/[{}]/g, '').replace(/\s+/g, '');
}

type Part = string | { math: string; block: boolean };

function splitParts(text: string): Part[] {
  const parts: Part[] = [];
  const re = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
  let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    if (m[1] !== undefined) parts.push({ math: m[1], block: true });
    else parts.push({ math: m[2], block: false });
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

export function MathText({ text, class: cls }: { text: string; class?: string }): VNode {
  const parts = splitParts(text ?? '');
  return (
    <span class={cls}>
      {parts.map((p, i) => {
        if (typeof p === 'string') return p;
        if (p.block) {
          return <span key={i} class="math-block" role="math">{renderTex(p.math, `b${i}`)}</span>;
        }
        return <span key={i} class="math-inline" role="math">{renderTex(p.math, `i${i}`)}</span>;
      })}
    </span>
  );
}

export function plainMath(text: string): string {
  return splitParts(text ?? '').map(p => (typeof p === 'string' ? p : texToPlain(p.math))).join('');
}
