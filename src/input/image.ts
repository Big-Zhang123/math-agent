// 取图、压缩、本地清晰度预检、净化视图（方案 §7.4 / §7.6）
import type { LocalQuality } from '../ai/pipeline';

export interface LoadedImage {
  dataUrl: string;
  width: number;
  height: number;
  name?: string;
  size?: number;
}

async function blobToBitmap(blob: Blob): Promise<{ src: CanvasImageSource; w: number; h: number; close: () => void }> {
  if ('createImageBitmap' in window) {
    try {
      const bmp = await createImageBitmap(blob, { imageOrientation: 'from-image' } as ImageBitmapOptions);
      return { src: bmp, w: bmp.width, h: bmp.height, close: () => bmp.close() };
    } catch { /* fall through */ }
  }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('图片解码失败')); img.src = url; });
    return { src: img, w: img.naturalWidth, h: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (e) { URL.revokeObjectURL(url); throw e; }
}

export function isImageFile(f: File): boolean {
  if (f.type.startsWith('image/')) return true;
  return /\.(jpe?g|png|webp|gif|bmp|heic|heif)$/i.test(f.name);
}

/** 压缩到长边 ≤1600px，JPEG 0.88；返回 dataURL。 */
export async function fileToDataUrl(file: Blob, maxEdge = 1600, quality = 0.88, crop?: { x: number; y: number; w: number; h: number }): Promise<LoadedImage> {
  const { src, w, h, close } = await blobToBitmap(file);
  try {
    let sw = w, sh = h, sx = 0, sy = 0;
    if (crop && crop.w > 10 && crop.h > 10) { sx = crop.x; sy = crop.y; sw = crop.w; sh = crop.h; }
    const scale = Math.min(1, maxEdge / Math.max(sw, sh));
    const dw = Math.max(1, Math.round(sw * scale)), dh = Math.max(1, Math.round(sh * scale));
    const c = document.createElement('canvas');
    c.width = dw; c.height = dh;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, dw, dh);
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, dw, dh);
    const dataUrl = c.toDataURL('image/jpeg', quality);
    return { dataUrl, width: dw, height: dh, name: (file as File).name, size: file.size };
  } finally { close(); }
}

/** 本地清晰度预检（Q1）：只在"明显糊/暗/太小"时 hintLevel='soft'，不阻断。 */
export async function localQualityCheck(dataUrl: string, origW = 0, origH = 0): Promise<LocalQuality> {
  const img = new Image();
  await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('img')); img.src = dataUrl; });
  const W = 360;
  const scale = Math.min(1, W / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(8, Math.round(img.naturalWidth * scale)), h = Math.max(8, Math.round(img.naturalHeight * scale));
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const gray = new Float32Array(w * h);
  let sum = 0, over = 0, under = 0;
  for (let i = 0, p = 0; i < d.length; i += 4, p++) {
    const g = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    gray[p] = g; sum += g;
    if (g > 245) over++;
    if (g < 40) under++;
  }
  const n = w * h;
  const brightness = sum / n;
  const overexposedRatio = over / n;
  // 拉普拉斯方差（只看中间 90% 区域，避开白边）
  let lapSum = 0, lapSq = 0, cnt = 0;
  const x0 = Math.floor(w * 0.05), x1 = Math.ceil(w * 0.95), y0 = Math.floor(h * 0.05), y1 = Math.ceil(h * 0.95);
  for (let y = Math.max(1, y0); y < Math.min(h - 1, y1); y++) {
    for (let x = Math.max(1, x0); x < Math.min(w - 1, x1); x++) {
      const p = y * w + x;
      const lap = gray[p - 1] + gray[p + 1] + gray[p - w] + gray[p + w] - 4 * gray[p];
      lapSum += lap; lapSq += lap * lap; cnt++;
    }
  }
  const mean = cnt ? lapSum / cnt : 0;
  const blurScore = Math.round((cnt ? lapSq / cnt - mean * mean : 0) * 100) / 100;
  const longEdge = Math.max(origW || img.naturalWidth, origH || img.naturalHeight, img.naturalWidth, img.naturalHeight);
  const reasons: string[] = [];
  if (blurScore < 22) reasons.push('照片有点糊');
  if (brightness < 62) reasons.push('照片偏暗');
  if (overexposedRatio > 0.55) reasons.push('画面偏亮/有反光');
  if (longEdge < 700) reasons.push('照片太小，字可能看不清');
  return { hintLevel: reasons.length ? 'soft' : 'none', reasons, blurScore, brightness: Math.round(brightness), longEdge };
}

/** 净化视图（C2，启发式，仅作第二张输入图）：灰度 + 对比度拉伸 + 弱化浅灰/彩色像素。 */
export async function makeCleanView(dataUrl: string): Promise<string | null> {
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('img')); img.src = dataUrl; });
    const maxE = 1280;
    const s = Math.min(1, maxE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);
    const im = ctx.getImageData(0, 0, w, h);
    const d = im.data;
    // 找暗像素分位（印刷墨色估计）
    const hist = new Uint32Array(256); let total = 0;
    for (let i = 0; i < d.length; i += 4) {
      const g = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
      hist[g]++; total++;
    }
    let acc = 0, lo = 40;
    for (let g = 0; g < 256; g++) { acc += hist[g]; if (acc >= total * 0.012) { lo = g; break; } }
    const hi = 215;
    let ink = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const sat = mx - mn;
      let v = ((gray - lo) / Math.max(1, hi - lo)) * 255;
      v = Math.max(0, Math.min(255, v));
      // 高饱和彩色（彩笔）→ 推白
      if (sat > 55 && gray > 70) v = 255;
      // 浅灰（铅笔）→ 推白
      if (gray > 130 && gray < 205 && sat < 40) v = Math.min(255, v + 90);
      if (v < 180) ink++;
      d[i] = d[i + 1] = d[i + 2] = v;
    }
    const inkRatio = ink / (w * h);
    if (inkRatio > 0.45) return null; // 阈值把整页弄黑了，丢弃
    return c.toDataURL('image/jpeg', 0.86);
  } catch { return null; }
}

export function loadFileAsImage(file: File, role?: string): Promise<LoadedImage & { role?: string }> {
  return fileToDataUrl(file).then(r => ({ ...r, role }));
}

/** 读取数据到剪贴板粘贴 */
export async function filesFromClipboard(e: ClipboardEvent): Promise<File[]> {
  const items = e.clipboardData?.items ?? [];
  const out: File[] = [];
  for (const it of Array.from(items)) {
    if (it.kind === 'file' && it.type.startsWith('image/')) {
      const f = it.getAsFile(); if (f) out.push(f);
    }
  }
  return out;
}
