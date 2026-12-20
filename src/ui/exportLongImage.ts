import type { Condition, ParsedScript, Problem, Step } from '../contracts';
import type { SolvedScript } from '../ai/pipeline';
import { allowedKnowledge, knowledgeName } from '../time';
import { plainMath } from './mathText';

// 导出「步骤长图」：不引第三方截图库，直接用 Canvas 2D 重排文字 + 把画板 SVG（终态）序列化成图片画进去。
// 纯本机完成，不联网；file:// 下也可用（blob 下载）。

const W = 900;
const PAD = 48;
const INK = '#1d1d1f';
const MUTED = '#6e6e73';
const FAINT = '#8e8e93';
const GIVEN = '#b7791f';
const DERIVED = '#c2410c';
const LINE = '#e5e5ea';
const SOFT = '#f7f7f8';
const OK = '#2f7d4f';
const FONT = '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "Segoe UI", sans-serif';

const SYS_LABEL: Record<string, string> = { angle: '角度系统', segment: '线段系统', number: '数理系统' };

/** 把渲染中的 SVG 连同计算后的样式（描边/填充/字号/字体）冻结成一份独立 SVG，再转成 data URL 供 drawImage。 */
export function freezeSvg(orig: SVGSVGElement, targetW: number): { url: string; width: number; height: number } | null {
  const vb = (orig.getAttribute('viewBox') ?? '0 0 560 380').split(/[\s,]+/).map(Number);
  const vw = vb[2] || 560, vh = vb[3] || 380;
  const h = Math.round(targetW * vh / vw);
  const clone = orig.cloneNode(true) as SVGSVGElement;
  const srcEls = orig.querySelectorAll('*');
  const dstEls = clone.querySelectorAll('*');
  const props = [
    'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'stroke-opacity',
    'fill', 'fill-opacity', 'opacity', 'font-size', 'font-family', 'font-weight', 'font-style',
    'text-anchor', 'dominant-baseline', 'letter-spacing', 'paint-order',
  ];
  clone.removeAttribute('class');
  for (let i = 0; i < dstEls.length; i++) {
    const st = getComputedStyle(srcEls[i]);
    const el = dstEls[i] as SVGElement;
    el.removeAttribute('class');
    for (const p of props) {
      const v = st.getPropertyValue(p);
      if (v) el.style.setProperty(p, v);
    }
  }
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(targetW));
  clone.setAttribute('height', String(h));
  clone.style.setProperty('background', '#ffffff');
  const xml = new XMLSerializer().serializeToString(clone);
  return { url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(xml)}`, width: targetW, height: h };
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('图形序列化失败'));
    img.src = url;
  });
}

function refLabel(ref: string, condMap: Record<string, Condition>): string {
  if (ref.startsWith('K_') || ref.startsWith('M_')) return knowledgeName(ref);
  if (ref.startsWith('fig:')) return `图·${ref.slice(4)}`;
  if (/^S\d+$/.test(ref)) return `第 ${ref.slice(1)} 步`;
  if (/^C\d+$/.test(ref)) return condMap[ref]?.quote || condMap[ref]?.text || ref;
  return ref;
}

function splitTokens(text: string): string[] {
  const out: string[] = [];
  const re = /[A-Za-z0-9_.+\-×÷=<>/^%°]+|\s+|[\s\S]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push(m[0]);
  return out;
}

const NO_LINE_START = /^[，。、；：？！）】」”’》〉,.;:?!)\]}]$/;

class Sheet {
  y = PAD;
  constructor(private ctx: CanvasRenderingContext2D, private draw: boolean) {}

  font(size: number, weight: number | string = 400) {
    this.ctx.font = `${weight} ${size}px ${FONT}`;
  }

  wrap(text: string, maxW: number, size: number, weight: number | string = 400): string[] {
    this.font(size, weight);
    const lines: string[] = [];
    let cur = '';
    const pushChar = (ch: string) => {
      if (cur && this.ctx.measureText(cur + ch).width > maxW) {
        if (NO_LINE_START.test(ch)) { cur += ch; return; }
        lines.push(cur.trimEnd());
        cur = ch === ' ' ? '' : ch;
      } else cur += ch;
    };
    for (const tok of splitTokens(text)) {
      if (this.ctx.measureText(cur + tok).width <= maxW) { cur += tok; continue; }
      if (tok.length > 1 && this.ctx.measureText(tok).width > maxW) {
        for (const ch of tok) pushChar(ch);
      } else if (NO_LINE_START.test(tok)) cur += tok;
      else {
        if (cur.trim()) lines.push(cur.trimEnd());
        cur = tok.trim() === '' ? '' : tok;
      }
    }
    if (cur.trim() || lines.length === 0) lines.push(cur.trimEnd());
    return lines;
  }

  /** 画一段自动换行的文字，返回占用高度（不自动增加 y 以外的副作用）。 */
  text(text: string, x: number, maxW: number, size: number, weight: number | string, color: string, lineH: number, align: 'left' | 'right' | 'center' = 'left', maxRight = W - PAD): number {
    const lines = this.wrap(text, maxW, size, weight);
    this.font(size, weight);
    this.ctx.fillStyle = color;
    this.ctx.textAlign = align === 'left' ? 'left' : align === 'right' ? 'right' : 'center';
    this.ctx.textBaseline = 'alphabetic';
    for (const ln of lines) {
      if (this.draw) this.ctx.fillText(ln, align === 'right' ? maxRight : align === 'center' ? x + maxW / 2 : x, this.y + size);
      this.y += lineH;
    }
    this.ctx.textAlign = 'left';
    return lines.length * lineH;
  }

  hairline(gapBefore = 0) {
    this.y += gapBefore;
    if (this.draw) {
      this.ctx.strokeStyle = LINE; this.ctx.lineWidth = 1;
      this.ctx.beginPath(); this.ctx.moveTo(PAD, this.y + 0.5); this.ctx.lineTo(W - PAD, this.y + 0.5); this.ctx.stroke();
    }
    this.y += 1;
  }

  roundRect(x: number, y: number, w: number, h: number, r: number, fill: string, stroke?: string) {
    if (!this.draw) return;
    const c = this.ctx;
    c.beginPath();
    c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
    c.fillStyle = fill; c.fill();
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = 1; c.stroke(); }
  }
}

function refsLine(r: { refs: string[]; text: string }, condMap: Record<string, Condition>): string {
  return r.refs.map(ref => refLabel(ref, condMap)).join('  ·  ');
}

function paint(ctx: CanvasRenderingContext2D, draw: boolean, p: {
  problem: Problem; sol: SolvedScript; script: ParsedScript; today: string; enrollYear: number; fig: HTMLImageElement | null; engineering?: boolean;
}): number {
  const { problem, sol, script, today, enrollYear, fig, engineering = false } = p;
  const condMap = Object.fromEntries(problem.conditions.map(c => [c.id, c])) as Record<string, Condition>;
  const s = new Sheet(ctx, draw);
  const inner = W - PAD * 2;

  // 顶部品牌行
  s.font(13, 700); ctx.fillStyle = FAINT;
  if (draw) { ctx.textAlign = 'left'; ctx.fillText('数学解题 Agent', PAD, s.y + 13); }
  s.font(12, 400); ctx.fillStyle = FAINT;
  if (draw && engineering) { ctx.textAlign = 'right'; ctx.fillText(`${today} · 已学范围 ${allowedKnowledge(today, enrollYear).length} 条`, W - PAD, s.y + 13); }
  ctx.textAlign = 'left';
  s.y += 30;

  // 标题
  s.y += s.text(`${SYS_LABEL[problem.system] ?? '数学'} · ${sol.name}`, PAD, inner, 24, 700, INK, 34);
  const sub = [sol.caseName && sol.caseName !== '-' ? `情况：${sol.caseName}` : '', `易懂 ${'★'.repeat(Math.max(1, Math.min(3, sol.ease)))}`].filter(Boolean).join(' · ');
  if (sub) s.y += s.text(sub, PAD, inner, 13, 500, MUTED, 20) + 4;

  // 题目
  s.y += 8;
  s.y += s.text('题目', PAD, inner, 13, 700, FAINT, 20);
  s.y += s.text(plainMath(problem.stem), PAD, inner, 17, 500, INK, 29) + 6;

  // 图形
  if (fig) {
    s.y += 12;
    const fw = 700, fh = Math.round(fw * fig.height / fig.width);
    if (draw) ctx.drawImage(fig, (W - fw) / 2, s.y, fw, fh);
    s.y += fh + 12;
    s.y += s.text('同一种颜色的弧和度数属于同一个角；实线 = 题目已知，虚线 = 推导新增', PAD, inner, 12.5, 400, MUTED, 19, 'center') + 4;
  } else if (problem.system === 'number') {
    s.y += 8;
    s.roundRect(PAD, s.y, inner, 40, 10, SOFT, LINE);
    s.font(13.5, 500); ctx.fillStyle = MUTED;
    if (draw) { ctx.textAlign = 'center'; ctx.fillText('数理系统：只做分步推导，不画图', W / 2, s.y + 25); ctx.textAlign = 'left'; }
    s.y += 40;
  }

  // 思路
  const idea = sol.easeNote || script.meta.easeNote;
  if (idea) {
    s.y += 12;
    s.roundRect(PAD, s.y, inner, 4, 2, '#fdba74');
    s.y += 14;
    s.y += s.text(`思路：${plainMath(idea)}`, PAD, inner, 15, 500, INK, 26) + 4;
  }

  // 步骤
  const steps: Step[] = script.steps;
  const refW = inner - 38;
  const symBadge = (sym: string, top: number, kind: 'because' | 'therefore') => {
    const bg = kind === 'because' ? '#fdf6e9' : '#fdf1ea';
    const bd = kind === 'because' ? '#ecd9b0' : '#f1d2c2';
    const fg = kind === 'because' ? '#8a5a12' : DERIVED;
    s.roundRect(PAD, top, 24, 24, 7, bg, bd);
    ctx.font = '700 15px "Cambria Math", "Times New Roman", "Segoe UI Symbol", serif';
    ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if (draw) ctx.fillText(sym, PAD + 12, top + 13);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  };
  steps.forEach((step, i) => {
    s.hairline(14);
    s.y += 18;
    const tag = step.kind === 'conclude' ? ' · 结论' : step.kind === 'recall' ? ' · 已知回顾' : '';
    s.y += s.text(`步骤 ${i + 1} / ${steps.length}${tag}`, PAD, inner, 14.5, 700, INK, 24) + 8;

    // ∵ 依据
    step.reasons.forEach(r => {
      symBadge('∵', s.y, 'because');
      const rx = PAD + 38;
      if (r.refs.length) {
        s.y += s.text(refsLine(r, condMap), rx, refW, 12.5, 600, GIVEN, 20) + 2;
      }
      if (r.text) {
        s.y += s.text(plainMath(r.text), rx, refW, 15.5, 400, INK, 27) + 2;
      }
      s.y += 6;
    });

    // ∴ 结论
    {
      symBadge('∴', s.y, 'therefore');
      const rx = PAD + 38;
      step.conclusions.forEach(c => {
        s.y += s.text(plainMath(c.text), rx, refW, 16.5, 600, INK, 29) + 3;
      });
      step.notes.forEach(n => {
        s.y += s.text(plainMath(n), rx, refW, 14, 400, MUTED, 24) + 2;
      });
      s.y += 3;
    }

    // 图上新增（仅工程模式）
    if (engineering && step.figOps.length && problem.system !== 'number') {
      const ops = step.figOps.map(o => `${o.op}${o.args.text ? ` “${o.args.text}”` : ''}`).join('；');
      s.y += s.text(`图上新增：${ops}`, PAD + 38, refW, 12.5, 400, MUTED, 20) + 4;
    }

    // 复算（仅工程模式）
    if (engineering) step.checks.forEach(ck => {
      const res = sol.verify.checks.find(c => c.line === ck.line || c.id === ck.id);
      const code = ck.raw.replace(/^@check\s+\S+\s*\|\s*/, '');
      const badge = res ? (res.ok ? '复算通过' : '复算失败') : '复算';
      const bx = PAD + 38;
      s.font(12, 700); ctx.fillStyle = res && !res.ok ? '#c0392b' : OK;
      const bw = ctx.measureText(badge).width + 16;
      s.roundRect(bx, s.y + 1, bw, 21, 6, res && !res.ok ? '#fdecea' : '#eaf5ee');
      s.font(12, 700); ctx.fillStyle = res && !res.ok ? '#c0392b' : OK;
      if (draw) { ctx.textAlign = 'left'; ctx.fillText(badge, bx + 8, s.y + 16); }
      s.y += s.text(code, bx + bw + 8, refW - bw - 8, 12.5, 400, MUTED, 24) + 2;
    });

    // 答
    if (step.kind === 'conclude' && script.meta.answer) {
      s.y += 8;
      const lines = s.wrap(`答  ${plainMath(script.meta.answer)}`, inner - 36, 17, 700);
      const bh = lines.length * 30 + 22;
      const top = s.y;
      s.roundRect(PAD, top, inner, bh, 10, SOFT, LINE);
      s.y = top + 11;
      s.text(`答  ${plainMath(script.meta.answer)}`, PAD + 18, inner - 36, 17, 700, INK, 30);
      s.y = top + bh;
    }
  });

  // 页脚
  s.hairline(22);
  s.y += 14;
  s.y += s.text('自动讲解可能有误，请以教材和老师为准。每一步的依据都写在 ∵ 后面，可回到原题逐一核对。', PAD, inner, 12.5, 400, MUTED, 20);
  s.y += s.text(engineering ? `由「数学解题 Agent」在本机生成 · ${today} · 工程模式` : '由「数学解题 Agent」在本机生成', PAD, inner, 12, 400, FAINT, 19);
  s.y += PAD;
  return Math.ceil(s.y);
}

function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function exportLongImage(opts: {
  problem: Problem; sol: SolvedScript; today: string; enrollYear: number; svg: SVGSVGElement | null; engineering?: boolean;
}): Promise<void> {
  const { problem, sol, today, enrollYear, svg, engineering = false } = opts;
  let fig: HTMLImageElement | null = null;
  if (svg && problem.system !== 'number') {
    const frozen = freezeSvg(svg, 700);
    if (frozen) {
      try { fig = await loadImage(frozen.url); } catch { fig = null; }
    }
  }
  const script = sol.script;
  const probe = document.createElement('canvas').getContext('2d');
  if (!probe) throw new Error('当前浏览器不支持 Canvas');
  const height = paint(probe, false, { problem, sol, script, today, enrollYear, fig, engineering });

  const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
  const canvas = document.createElement('canvas');
  canvas.width = W * dpr; canvas.height = height * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前浏览器不支持 Canvas');
  ctx.scale(dpr, dpr);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, height);
  paint(ctx, true, { problem, sol, script, today, enrollYear, fig, engineering });

  const blob = await new Promise<Blob | null>(res => canvas.toBlob(res, 'image/png'));
  if (!blob) throw new Error('生成长图失败（图片可能过大）');
  const safe = (sol.name || '解法').replace(/[\\/:*?"<>|\s]+/g, '');
  downloadBlob(blob, `数学解题-${today}-${safe}.png`);
}
