import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { AppConfig, Condition, FigureOp, GateResult, MotionSpec, OCRResult, ParsedScript, Problem, ProviderDef, Step, SystemKind } from '../contracts';
import { SUBJECT_LABEL } from '../contracts';
import {
  DEFAULT_CFG, DEFAULT_PROGRESS, DEFAULT_USAGE, DEMO_MD, DEMO_MD_2, DEMO_MOTION_MD, DEMO_MOTION_OCR, DEMO_MOTION_PROBLEM, DEMO_NL_PROBLEM, DEMO_NL_MD_1, DEMO_NL_MD_2, DEMO_NL_MD_3, DEMO_NL_MD_4, DEMO_OCR, DEMO_OCR_NOT_MATH, DEMO_PROBLEM, FREE_QUOTA, PROVIDERS,
  bumpUsage, clearHistory, loadCfg, loadHistory, loadProgress, loadUsage, pushHistory, saveCfg, saveHistory, saveProgress, todayStr,
  type HistoryItem, type ProgressCfg, type UsageCfg,
} from '../store';
import {
  buildDataPayload, downloadBackup, ensureWritePermission, getStoredHandle, mergeCfgKeepLocal, mergeHistories, parseDataPayload, pickOpenDataFile, pickSaveDataFile,
  queryWritePermission, readBackupFile, readHandleText, setStoredHandle, supportsFileSystemAccess, writeHandleText, type DataPayload,
} from '../persist';
import { getGradeInfo, allowedKnowledge, knowledgeName, learnedDate } from '../time';
import { fileToDataUrl, isImageFile, localQualityCheck, makeCleanView, type LoadedImage } from '../input/image';
import { gate, buildProblem, recognize, runtimeFor, solveProblem, type LocalQuality, type SolvedScript } from '../ai/pipeline';
import { listModels, probeText, type AiError } from '../ai/client';
import { buildModelReport, recommendModels, type ModelFit, type ModelReport } from '../ai/modelFit';
import { keyFor, pickFreeProvider } from '../ai/freePool';
import { Figure } from './Figure';
import { NumberLine } from './NumberLine';
import { DefinitionBoard, DefinitionText } from './DefinitionView';
import { detectDefinition } from '../definition';
import { angleColorMap } from '../render/scene';
import { MathText, plainMath } from './mathText';
import { exportLongImage } from './exportLongImage';
import { isDesktopOS } from '../platform';
import { figureFormulaLines } from '../render/layout';
import { figIdsForStep, ghostCondIds, ghostEvidenceChips, ghostFigIds } from '../render/evidence';

/** 本机 Ollama 不需要真实 Key，自动填占位值（Ollama 会忽略 Authorization） */
const LOCAL_KEY = 'ollama';

type View = 'home' | 'preview' | 'working' | 'retake' | 'reject' | 'confirm' | 'solving' | 'result';

export type DeviceKind = 'phone' | 'tablet' | 'desktop';

/** 三大类设备：手机（含横屏/iPhone/Android）、平板（iPad/Android 平板/触屏中尺寸）、电脑。 */
function detectDevice(): DeviceKind {
  const w = window.innerWidth || 1024;
  const h = window.innerHeight || 768;
  const shortSide = Math.min(w, h);
  const coarse = typeof window.matchMedia === 'function'
    && (window.matchMedia('(pointer: coarse)').matches || window.matchMedia('(hover: none)').matches);
  if (coarse) return shortSide < 600 ? 'phone' : 'tablet';
  if (w <= 600) return 'phone';
  if (w <= 1024) return 'tablet';
  return 'desktop';
}

function useDeviceKind(): DeviceKind {
  const [kind, setKind] = useState<DeviceKind>(() => (typeof window === 'undefined' ? 'desktop' : detectDevice()));
  useEffect(() => {
    const update = () => setKind(detectDevice());
    update();
    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    const mq = window.matchMedia ? window.matchMedia('(pointer: coarse)') : null;
    mq?.addEventListener?.('change', update);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      mq?.removeEventListener?.('change', update);
    };
  }, []);
  useEffect(() => {
    document.documentElement.dataset.device = kind;
    document.body.dataset.device = kind;
  }, [kind]);
  return kind;
}

interface LoadedItem { id: string; file: File; name: string; dataUrl: string; quality?: LocalQuality; }

const SYS_LABEL: Record<SystemKind, string> = { angle: '角度系统', segment: '线段系统', numberline: '数轴系统', number: '数理系统' };

function errText(e: { hint?: string; message?: string } | null | undefined): string {
  if (!e) return '';
  return e.hint || e.message || '出错了';
}

// ---- 题目原文高亮：不单独列 C1/C2，只在本步用到时把题干里对应的话标出来 ----
interface StemSeg { text: string; cids: string[]; }

function rangeOf(stem: string, needle: string): [number, number] | null {
  if (!needle) return null;
  const direct = stem.indexOf(needle);
  if (direct >= 0) return [direct, direct + needle.length];
  // OCR 的 quote 可能省略/多出空格：去空白后匹配，并映射回原文位置
  const compact = needle.replace(/\s+/g, '');
  if (!compact) return null;
  let norm = '';
  const map: number[] = [];
  for (let i = 0; i < stem.length; i++) {
    if (/\s/.test(stem[i])) continue;
    norm += stem[i];
    map.push(i);
  }
  const j = norm.indexOf(compact);
  if (j < 0) return null;
  return [map[j], map[j + compact.length - 1] + 1];
}

/** 把题干切成若干段；每段记下覆盖它的条件 id（允许条件文字互相重叠）。 */
function stemSegments(stem: string, conditions: Condition[]): StemSeg[] {
  const ranges: Array<{ s: number; e: number; cid: string }> = [];
  for (const c of conditions) {
    for (const needle of [c.quote ?? '', c.text ?? '']) {
      const r = rangeOf(stem, needle);
      if (r && r[1] > r[0]) { ranges.push({ s: r[0], e: r[1], cid: c.id }); break; }
    }
  }
  const cuts = new Set<number>([0, stem.length]);
  for (const r of ranges) { cuts.add(r.s); cuts.add(r.e); }
  const sorted = [...cuts].filter(x => x >= 0 && x <= stem.length).sort((a, b) => a - b);
  const out: StemSeg[] = [];
  for (let i = 0; i < sorted.length - 1; i++) {
    const s = sorted[i], e = sorted[i + 1];
    if (e <= s) continue;
    const cids = [...new Set(ranges.filter(r => r.s <= s && r.e >= e).map(r => r.cid))];
    const prev = out[out.length - 1];
    if (prev && prev.cids.join(',') === cids.join(',')) prev.text += stem.slice(s, e);
    else out.push({ text: stem.slice(s, e), cids });
  }
  return out;
}

/** 工程模式里展示的动态公式（与 MathScript-MD 的 ## 运动 一致）。 */
function motionFormulaText(m: MotionSpec): string {
  const lines = [`@time ${m.time.min}..${m.time.max} step=${m.time.step} unit=${m.time.unit}`];
  for (const [k, v] of Object.entries(m.params)) lines.push(`@param ${k} = ${v}`);
  for (const p of m.points) lines.push(`@move point ${p.id}  x(t) = ${p.x}  y(t) = ${p.y}  (label=${p.label})`);
  for (const s of m.segments) lines.push(`@move segment ${s.id}  from ${s.from}(t)  to ${s.to}(t)`);
  for (const a of m.angles) lines.push(`@move angle ${a.id}  at ${a.at}(t), between ${a.from}(t) and ${a.to}(t)  // 度数由坐标实时算出`);
  return lines.join('\n');
}

/** ∵ 里的引用：条件直接显示题目原话，不再显示 C1/C2。 */
function refDisplay(ref: string, condMap: Record<string, Condition>): string {
  if (ref.startsWith('K_') || ref.startsWith('M_')) return knowledgeName(ref);
  if (ref.startsWith('fig:')) return `图·${ref.slice(4)}`;
  if (/^S\d+$/.test(ref)) return `第 ${ref.slice(1)} 步`;
  if (/^C\d+$/.test(ref)) return condMap[ref]?.quote || condMap[ref]?.text || ref;
  return ref;
}

export function App() {
  const device = useDeviceKind();
  // 只有电脑（Windows / Linux / macOS）才显示 Ollama 选项
  const desktopOS = useMemo(() => isDesktopOS(), []);
  const [cfg, setCfg] = useState<AppConfig>(() => loadCfg());
  const uiScale = Math.min(1.25, Math.max(0.85, Number(cfg.uiScale) || 1));
  // 界面大小：整体缩放（CSS zoom），设置后立即生效并保存在本机配置
  useEffect(() => {
    document.documentElement.style.zoom = uiScale === 1 ? '' : String(uiScale);
    document.documentElement.dataset.uiScale = String(uiScale);
  }, [uiScale]);
  const [progress, setProgress] = useState<ProgressCfg>(() => loadProgress());
  const [usage, setUsage] = useState<UsageCfg>(() => loadUsage());
  const [history, setHistory] = useState<HistoryItem[]>(() => loadHistory());
  // 本机数据文件：桌面 Chromium 自动读写 JSON 文件（Key/模型/历史）；其他浏览器用导出/导入备份
  const [fsHandle, setFsHandle] = useState<FileSystemFileHandle | null>(null);
  const [fsState, setFsState] = useState<'off' | 'connected' | 'needs-permission'>('off');
  const [fsSavedAt, setFsSavedAt] = useState<number>(0);
  const [fsBusy, setFsBusy] = useState(false);
  const fsReadyRef = useRef(false);
  const fsTimerRef = useRef<number | null>(null);
  const fsSupports = useMemo(() => supportsFileSystemAccess(), []);
  const fsFileName = fsHandle?.name ?? '';
  const [view, setView] = useState<View>(() => (loadCfg().onboarded ? 'home' : 'home'));
  const [showOnboard, setShowOnboard] = useState<boolean>(() => !loadCfg().onboarded);
  const [showSettings, setShowSettings] = useState(false);

  const [loaded, setLoaded] = useState<LoadedImage | null>(null);
  const [quality, setQuality] = useState<LocalQuality | null>(null);
  const [cleanView, setCleanView] = useState<string | null>(null);
  const [ocr, setOcr] = useState<OCRResult | null>(null);
  const [gateRes, setGateRes] = useState<GateResult | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [solutions, setSolutions] = useState<SolvedScript[] | null>(null);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<{ title: string; detail: string } | null>(null);
  const [retakeCount, setRetakeCount] = useState(0);
  const [pending, setPending] = useState<{ kind: 'key'; providerId: string; then: 'recognize' | 'solve' } | null>(null);
  const [activeProvider, setActiveProvider] = useState<string | undefined>(undefined);
  const [folderList, setFolderList] = useState<LoadedItem[] | null>(null);
  const [folderSel, setFolderSel] = useState<Set<string>>(new Set());
  const [manualOpen, setManualOpen] = useState(false);
  const [manualText, setManualText] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);

  const camRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dirRef = useRef<HTMLInputElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const today = todayStr(progress);
  const enrollYear = progress.enrollYear;
  const grade = useMemo(() => getGradeInfo(new Date(today + 'T12:00:00'), enrollYear), [today, enrollYear]);
  const allowed = useMemo(() => allowedKnowledge(today, enrollYear), [today, enrollYear]);

  const updateCfg = useCallback((patch: Partial<AppConfig>) => {
    setCfg(prev => { const next = { ...prev, ...patch }; saveCfg(next); return next; });
  }, []);
  const updateProgress = useCallback((patch: Partial<ProgressCfg>) => {
    setProgress(prev => { const next = { ...prev, ...patch }; saveProgress(next); return next; });
  }, []);

  // 把数据文件/备份里的 Key、模型、历史写回应用状态与浏览器本地存档。
  // 合并而不是覆盖：本机之前填好的 Key/模型、做过的题（历史记录）都会保留（历史按 id 去重合并、按时间倒序、上限 50 条）。
  const applyDataPayload = useCallback((p: DataPayload): boolean => {
    const hasCfg = !!p.cfg && typeof p.cfg === 'object' && Object.keys(p.cfg).length > 0;
    const hasHist = Array.isArray(p.history) && p.history.length > 0;
    if (!hasCfg && !hasHist) return false;
    const localCfg = loadCfg();
    const localHist = loadHistory();
    if (hasCfg) {
      const next = mergeCfgKeepLocal({ ...DEFAULT_CFG, ...localCfg, freePool: localCfg.freePool?.length ? localCfg.freePool : FREE_QUOTA.pool }, p.cfg);
      saveCfg(next); setCfg(next);
      if (next.onboarded) setShowOnboard(false);
    }
    if (hasHist) {
      const merged = mergeHistories(localHist, p.history);
      saveHistory(merged); setHistory(merged);
    }
    return true;
  }, []);

  // 启动：尽量请求持久化存储；若之前选过数据文件且仍有权限，自动读回 Key 与历史
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try { await (navigator as any).storage?.persist?.(); } catch { /* ignore */ }
      try {
        if (!fsSupports) { fsReadyRef.current = true; return; }
        const h = await getStoredHandle();
        if (!h || cancelled) { fsReadyRef.current = true; return; }
        setFsHandle(h);
        const perm = await queryWritePermission(h as any);
        if (perm === 'granted') {
          try {
            const txt = await readHandleText(h as any);
            const p = txt.trim() ? parseDataPayload(txt) : null;
            if (p) applyDataPayload(p);
            if (!cancelled) setFsState('connected');
          } catch { if (!cancelled) setFsState('needs-permission'); }
        } else if (!cancelled) setFsState('needs-permission');
      } catch { if (!cancelled) setFsState('off'); }
      fsReadyRef.current = true;
    })();
    return () => { cancelled = true; };
  }, [applyDataPayload, fsSupports]);

  // 已连接数据文件时：Key / 模型 / 历史一有变化就自动写入（防抖 500ms）
  useEffect(() => {
    if (!fsReadyRef.current || !fsHandle || fsState !== 'connected') return;
    if (fsTimerRef.current) clearTimeout(fsTimerRef.current);
    fsTimerRef.current = window.setTimeout(async () => {
      try {
        const perm = await queryWritePermission(fsHandle as any);
        if (perm !== 'granted') { setFsState('needs-permission'); return; }
        const ok = await writeHandleText(fsHandle as any, JSON.stringify(buildDataPayload(cfg, history), null, 2));
        if (ok) setFsSavedAt(Date.now());
      } catch { /* 写入失败保留本地存档，下次变化再试 */ }
    }, 500);
    return () => { if (fsTimerRef.current) clearTimeout(fsTimerRef.current); };
  }, [cfg, history, fsHandle, fsState]);

  const fsWriteNow = async (h: FileSystemFileHandle, nextCfg: AppConfig = cfg, nextHistory: HistoryItem[] = history) => {
    try {
      const ok = await writeHandleText(h as any, JSON.stringify(buildDataPayload(nextCfg, nextHistory), null, 2));
      if (ok) setFsSavedAt(Date.now());
      return ok;
    } catch { return false; }
  };
  const onPickSaveFile = useCallback(async () => {
    if (!fsSupports) return;
    setFsBusy(true);
    try {
      const h = await pickSaveDataFile();
      setFsHandle(h); setFsState('connected');
      await fsWriteNow(h);
    } catch (e) { if ((e as { name?: string })?.name !== 'AbortError') alert(`选择数据文件失败：${(e as Error)?.message ?? e}`); }
    setFsBusy(false);
  }, [cfg, history, fsSupports]);
  const onPickOpenFile = useCallback(async () => {
    if (!fsSupports) return;
    setFsBusy(true);
    try {
      const h = await pickOpenDataFile();
      const txt = await readHandleText(h);
      const p = parseDataPayload(txt);
      if (!p) { alert('这个文件不是 math-agent 的数据文件或备份，无法读取。'); setFsBusy(false); return; }
      applyDataPayload(p);
      setFsHandle(h);
      const ok = await ensureWritePermission(h);
      setFsState(ok ? 'connected' : 'needs-permission');
      // 合并后的配置与历史会由自动写入 effect 写回文件（不在这里用旧 state 覆盖）
    } catch (e) { if ((e as { name?: string })?.name !== 'AbortError') alert(`打开数据文件失败：${(e as Error)?.message ?? e}`); }
    setFsBusy(false);
  }, [applyDataPayload, fsSupports]);
  const onReconnectFile = useCallback(async () => {
    if (!fsHandle) return;
    const ok = await ensureWritePermission(fsHandle);
    if (!ok) { alert('没有拿到这个数据文件的读写权限，请再点一次「重新授权并读取」并在浏览器弹窗里选择允许。'); return; }
    try {
      const txt = await readHandleText(fsHandle);
      const p = txt.trim() ? parseDataPayload(txt) : null;
      if (p) applyDataPayload(p);
      setFsState('connected');
    } catch (e) { alert(`读取数据文件失败：${(e as Error)?.message ?? e}`); }
  }, [applyDataPayload, fsHandle]);
  const onExportBackup = useCallback(() => {
    downloadBackup(buildDataPayload(cfg, history));
  }, [cfg, history]);
  const onImportBackup = useCallback(async (file: File) => {
    try {
      const txt = await readBackupFile(file);
      const p = parseDataPayload(txt);
      if (!p) { alert('这个文件不是 math-agent 的备份文件，无法读取。'); return; }
      const ok = applyDataPayload(p);
      if (!ok) alert('备份文件里没有可用的配置或历史记录。');
    } catch (e) { alert(`导入备份失败：${(e as Error)?.message ?? e}`); }
  }, [applyDataPayload]);
  const onDetachFile = useCallback(() => {
    setStoredHandle(null);
    setFsHandle(null); setFsState('off'); setFsSavedAt(0);
  }, []);

  const providerOf = (id: string): ProviderDef => PROVIDERS.find(p => p.id === id) ?? PROVIDERS[0];
  const curRuntime = () => runtimeFor(cfg, PROVIDERS, activeProvider);

  // ---------- 图片入口 ----------
  const acceptImage = useCallback(async (file: File | Blob, name?: string) => {
    try {
      const img = await fileToDataUrl(file);
      img.name = name ?? img.name;
      const q = await localQualityCheck(img.dataUrl, img.width, img.height);
      setLoaded(img); setQuality(q); setCleanView(null); setError(null); setView('preview');
    } catch (e) {
      setError({ title: '这张图片打不开', detail: '可能是格式不支持（如 HEIC）。请换成 JPG/PNG 或重新拍一张。' });
    }
  }, []);

  const onFilesPicked = useCallback(async (files: FileList | File[] | null) => {
    if (!files) return;
    const imgs = Array.from(files).filter(isImageFile);
    if (!imgs.length) { setError({ title: '没有找到图片', detail: '请选择 JPG / PNG / WebP 格式的题目照片。' }); return; }
    imgs.sort((a, b) => b.lastModified - a.lastModified);
    await acceptImage(imgs[0], imgs[0].name);
  }, [acceptImage]);

  const onFolderPicked = useCallback(async (files: FileList | null) => {
    if (!files) return;
    const imgs = Array.from(files).filter(isImageFile).slice(0, 120);
    const items: LoadedItem[] = [];
    for (const f of imgs.slice(0, 40)) {
      try {
        const img = await fileToDataUrl(f, 480, 0.7);
        items.push({ id: `${f.name}-${f.lastModified}-${items.length}`, file: f, name: (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name, dataUrl: img.dataUrl });
      } catch { /* skip unreadable */ }
    }
    if (!items.length) { setError({ title: '这个文件夹里没有图片', detail: '请选择包含题目照片的文件夹，或直接选择图片文件。' }); return; }
    items.sort((a, b) => b.file.lastModified - a.file.lastModified);
    setFolderList(items); setFolderSel(new Set());
  }, []);

  // 拖拽（文件或文件夹）
  useEffect(() => {
    const readEntries = (reader: FileSystemDirectoryReader): Promise<FileSystemEntry[]> =>
      new Promise(res => reader.readEntries(e => res(e as FileSystemEntry[]), () => res([])));
    const collect = async (entry: FileSystemEntry, depth: number, out: File[]): Promise<void> => {
      if (out.length >= 60 || depth > 3) return;
      if (entry.isFile) {
        await new Promise<void>(res => (entry as FileSystemFileEntry).file(f => { out.push(f); res(); }, () => res()));
      } else if (entry.isDirectory) {
        const reader = (entry as FileSystemDirectoryEntry).createReader();
        for (let i = 0; i < 8; i++) {
          const batch = await readEntries(reader);
          if (!batch.length) break;
          for (const e of batch) await collect(e, depth + 1, out);
        }
      }
    };
    const onPaste = async (e: ClipboardEvent) => {
      const items = Array.from(e.clipboardData?.items ?? []);
      const f = items.find(it => it.kind === 'file' && it.type.startsWith('image/'))?.getAsFile();
      if (f) { e.preventDefault(); await acceptImage(f, f.name || '粘贴的图片'); }
    };
    const onDrop = async (e: DragEvent) => {
      e.preventDefault();
      const dt = e.dataTransfer; if (!dt) return;
      const files: File[] = [];
      const entries: FileSystemEntry[] = [];
      for (const it of Array.from(dt.items ?? [])) {
        const en = (it as DataTransferItem & { webkitGetAsEntry?: () => FileSystemEntry | null }).webkitGetAsEntry?.();
        if (en) entries.push(en);
      }
      if (entries.length) {
        for (const en of entries) await collect(en, 0, files);
        const imgs = files.filter(isImageFile);
        if (imgs.length > 1) {
          const items: LoadedItem[] = [];
          for (const f of imgs.slice(0, 40)) {
            try { const img = await fileToDataUrl(f, 480, 0.7); items.push({ id: `${f.name}-${items.length}`, file: f, name: f.name, dataUrl: img.dataUrl }); } catch { /* */ }
          }
          if (items.length) { setFolderList(items); setFolderSel(new Set()); return; }
        }
        if (imgs.length === 1) { await acceptImage(imgs[0], imgs[0].name); return; }
      }
      if (dt.files?.length) await onFilesPicked(dt.files);
    };
    window.addEventListener('paste', onPaste);
    window.addEventListener('dragover', (e) => e.preventDefault());
    window.addEventListener('drop', onDrop);
    return () => { window.removeEventListener('paste', onPaste); window.removeEventListener('drop', onDrop); };
  }, [acceptImage, onFilesPicked]);

  // ---------- 识别 ----------
  const resolveRuntimeForCall = useCallback(async (): Promise<{ ok: true; providerId: string } | { ok: false; pendingKey?: string; error?: string }> => {
    if (cfg.mode === 'freeQuota') {
      if (activeProvider && keyFor(cfg, activeProvider)) return { ok: true, providerId: activeProvider };
      const pick = await pickFreeProvider(cfg, PROVIDERS, { skip: [], ignoreCache: false });
      if (pick.kind === 'provider') {
        setActiveProvider(pick.providerId);
        updateCfg({ lastGoodProvider: pick.providerId });
        return { ok: true, providerId: pick.providerId };
      }
      if (pick.kind === 'needsKey') return { ok: false, pendingKey: pick.providerId };
      const reasons = pick.reasons.filter(r => r.reason !== 'CACHED' && r.reason !== 'NO_MODEL');
      const details = reasons.map(r => `${providerOf(r.providerId).displayName}：${r.reason}`).join('；');
      if (reasons.length && reasons.every(r => r.reason === 'CORS')) {
        return { ok: false, error: `这个浏览器 / 文件打开方式下，免费额度厂商都暂时连不上（跨域被拒）。\n可以换一家填自己的 Key，或换 Chrome / Edge 打开本文件。\n${details}` };
      }
      return { ok: false, error: `免费额度厂商这次都没连上：\n${details || '（还没有可用的 Key）'}\n可以到设置里看额度、换一家厂商，或再点一次「换一家随缘」。` };
    }
    const rt = runtimeFor(cfg, PROVIDERS);
    if (!rt || (!rt.apiKey && !rt.provider.noKey)) return { ok: false, error: '还没有填 API Key：请到设置里选择厂商并粘贴你的 Key。' };
    if (!rt.visionModel && !rt.reasoningModel) return { ok: false, error: '还没有选择模型：请到设置里拉取模型列表或手动填写模型名。' };
    return { ok: true, providerId: cfg.providerId };
  }, [cfg, activeProvider, updateCfg]);

  const doRecognize = useCallback(async () => {
    if (!loaded) return;
    setError(null); setView('working'); setStatus('正在准备取图…');
    const res = await resolveRuntimeForCall();
    if (!res.ok) {
      if (res.pendingKey) { setPending({ kind: 'key', providerId: res.pendingKey, then: 'recognize' }); setView('preview'); return; }
      setError({ title: '还没法调用 AI', detail: res.error ?? '' }); setView('preview'); return;
    }
    const rt = runtimeFor(cfg, PROVIDERS, res.providerId)!;
    setStatus('正在识别题目、过滤图上手写涂画、判断学科…');
    const ctrl = new AbortController(); abortRef.current = ctrl;
    const clean = cleanView ?? await makeCleanView(loaded.dataUrl);
    if (clean && !cleanView) setCleanView(clean);
    const r = await recognize(rt, loaded.dataUrl, clean, ctrl.signal);
    if (r.usage) setUsage(u => bumpUsage(u, res.providerId, r.usage?.input ?? 0, r.usage?.output ?? 0));
    if (!r.ok) {
      setError({ title: '识别失败', detail: errText(r.error) }); setView('preview'); return;
    }
    const ocrRes = r.ocr!; setOcr(ocrRes);
    const g = gate(ocrRes, quality ?? { hintLevel: 'none', reasons: [], blurScore: 0, brightness: 128, longEdge: 1600 }, retakeCount, ocrRes.stem ?? '');
    setGateRes(g);
    if (g.verdict === 'reject' || g.verdict === 'unclear') { setView('reject'); return; }
    if (g.verdict === 'retake') { setRetakeCount(c => c + 1); setView('retake'); return; }
    const prob = buildProblem(ocrRes); setProblem(prob); setRetakeCount(0); setView('confirm');
  }, [loaded, cfg, activeProvider, cleanView, quality, retakeCount, resolveRuntimeForCall]);

  const doSolve = useCallback(async (prob: Problem) => {
    setError(null); setView('solving'); setStatus('正在规划解法并生成讲解脚本…');
    const res = await resolveRuntimeForCall();
    if (!res.ok) {
      if (res.pendingKey) { setPending({ kind: 'key', providerId: res.pendingKey, then: 'solve' }); setView('confirm'); return; }
      setError({ title: '还没法调用 AI', detail: res.error ?? '' }); setView('confirm'); return;
    }
    const rt = runtimeFor(cfg, PROVIDERS, res.providerId)!;
    const ctrl = new AbortController(); abortRef.current = ctrl;
    const r = await solveProblem(rt, prob, today, enrollYear, ctrl.signal);
    if (r.usage) setUsage(u => bumpUsage(u, res.providerId, r.usage?.input ?? 0, r.usage?.output ?? 0));
    if (!r.ok || !r.solutions) {
      setError({ title: '讲解生成失败', detail: errText(r.error) }); setView('confirm'); return;
    }
    const good = r.solutions.filter(s => s.verify.ok);
    setSolutions(good);
    setView('result');
    const item: HistoryItem = {
      id: `${Date.now()}`, ts: Date.now(), stem: prob.stem, system: prob.system,
      answer: good[0]?.answer ?? '', problem: prob,
      solutions: good.map(s => ({ name: s.name, group: s.group, ease: s.ease, easeNote: s.easeNote, caseName: s.caseName, answer: s.answer, md: s.md })),
    };
    setHistory(pushHistory(item));
  }, [cfg, activeProvider, today, enrollYear, resolveRuntimeForCall]);

  const onKeySaved = useCallback((providerId: string, key: string, vision: string, reasoning: string, baseUrl?: string) => {
    const next: AppConfig = {
      ...cfg,
      mode: cfg.mode === 'freeQuota' ? 'freeQuota' : cfg.mode,
      keys: { ...(cfg.keys ?? {}), [providerId]: key },
      models: { ...(cfg.models ?? {}), [providerId]: { vision, reasoning: reasoning || vision } },
      baseUrls: baseUrl ? { ...(cfg.baseUrls ?? {}), [providerId]: baseUrl } : cfg.baseUrls,
      triedProviders: { ...(cfg.triedProviders ?? {}), [providerId]: { reason: '', at: 0 } },
    };
    saveCfg(next); setCfg(next);
    const then = pending?.then;
    setPending(null);
    if (cfg.mode === 'freeQuota') setActiveProvider(providerId);
    // 延迟到 state 生效后继续
    setTimeout(() => {
      if (then === 'recognize') doRecognize();
      else if (then === 'solve' && problem) doSolve(problem);
    }, 30);
  }, [cfg, pending, problem, doRecognize, doSolve]);

  const goHome = () => { abortRef.current?.abort(); setView('home'); setLoaded(null); setQuality(null); setCleanView(null); setOcr(null); setGateRes(null); setProblem(null); setSolutions(null); setError(null); setRetakeCount(0); setPending(null); setActiveProvider(undefined); };

  const onDemo = () => {
    setLoaded(null); setQuality(null); setOcr(DEMO_OCR);
    const prob = { ...DEMO_PROBLEM, figureSpec: DEMO_OCR.figureSpec };
    setProblem(prob);
    // 用本地校验器跑一下两份示例脚本
    import('../script/md').then(async ({ parseScript }) => {
      const { verifyScript } = await import('../script/verify');
      const { sceneIdsFor } = await import('../render/scene');
      const ids = new Set(allowed.map(a => a.id)); const scene = sceneIdsFor(prob.figureSpec);
      const mk = (md: string) => { const script = parseScript(md); return { script, verify: verifyScript(script, prob, { allowedIds: ids, sceneIds: scene, system: 'angle' }) }; };
      const a = mk(DEMO_MD); const b = mk(DEMO_MD_2);
      const toSol = (name: string, group: string, ease: number, easeNote: string, answer: string, x: ReturnType<typeof mk>): SolvedScript => ({
        name, group, ease, easeNote, caseName: '-', answer, md: '', script: x.script, verify: x.verify, sceneIds: scene,
      });
      const sols = [toSol('解法一 · 整体法', '整体法', 1, a.script.meta.easeNote, '∠MON=45°', a), toSol('解法二 · 设元法', '设元法', 2, b.script.meta.easeNote, '∠MON=45°', b)];
      setSolutions(sols); setView('result');
    });
  };

  const onDemoMotion = () => {
    // 动态示例：数轴系统「数轴上的半生线段」——4 个解法（第(1)问 / 第(2)①问 / 第(2)②问 m=4 / m=16），翻页驱动数轴上的实时动画
    setLoaded(null); setQuality(null); setOcr(null);
    const prob = { ...DEMO_NL_PROBLEM };
    setProblem(prob);
    import('../script/md').then(async ({ parseScript }) => {
      const { verifyScript } = await import('../script/verify');
      const ids = new Set(allowed.map(a => a.id)); const scene = new Set<string>();
      const sols: SolvedScript[] = [DEMO_NL_MD_1, DEMO_NL_MD_2, DEMO_NL_MD_3, DEMO_NL_MD_4].map(md => {
        const script = parseScript(md);
        const verify = verifyScript(script, prob, { allowedIds: ids, sceneIds: scene, system: 'numberline' });
        return {
          name: script.meta.title, group: script.meta.group, ease: script.meta.ease, easeNote: script.meta.easeNote,
          caseName: script.meta.caseName, answer: script.meta.answer, md, script, verify, sceneIds: scene,
        };
      });
      setSolutions(sols); setView('result');
    });
  };

  const showOnboardNow = showOnboard || !cfg.onboarded;
  const configured = cfg.mode === 'freeQuota' || !!cfg.apiKey;

  return (
    <div class="app">
      <header class="topbar">
        <button class="brand" onClick={goHome} title="回到首页">
          <span class="brand-mark" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5V6a2 2 0 0 1 2-2h13v16H6.5A2.5 2.5 0 0 0 4 22" /><path d="M8 7h7M8 11h5" /></svg>
          </span>
          <span class="brand-text"><b>数学解题 Agent</b></span>
        </button>
        <div class="top-actions">
          <button class="chip-btn" onClick={() => setHistoryOpen(v => !v)} title="本机历史">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5M12 7v5l3 2" /></svg>
            历史
          </button>
          <button class="icon-btn" onClick={() => setShowSettings(true)} title="设置" aria-label="设置">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" /></svg>
          </button>
        </div>
      </header>

      {historyOpen && (
        <div class="sheet-backdrop" onClick={() => setHistoryOpen(false)}>
          <aside class="sheet" onClick={e => e.stopPropagation()}>
            <div class="sheet-head"><h3>最近做过的题</h3><button class="text-btn" onClick={() => setHistoryOpen(false)}>关闭</button></div>
            {history.length === 0 && <p class="muted">还没有记录。做过的题会存在这台设备上（最多 50 条）。</p>}
            {history.map(h => (
              <div class="hist-item" key={h.id}>
                <button class="hist-main" onClick={() => {
                  setProblem(h.problem); setOcr(null);
                  import('../script/md').then(async ({ parseScript }) => {
                    const { verifyScript } = await import('../script/verify');
                    const { sceneIdsFor } = await import('../render/scene');
                    const ids = new Set(allowed.map(a => a.id)); const scene = sceneIdsFor(h.problem.figureSpec);
                    const sols: SolvedScript[] = h.solutions.map(s => { const script = parseScript(s.md); return { ...s, md: s.md, script, verify: verifyScript(script, h.problem, { allowedIds: ids, sceneIds: scene, system: h.problem.system }), sceneIds: scene }; });
                    setSolutions(sols); setHistoryOpen(false); setView('result');
                  });
                }}>
                  <span class="hist-sys">{SYS_LABEL[h.system]}</span>
                  <span class="hist-stem">{h.stem.slice(0, 70)}{h.stem.length > 70 ? '…' : ''}</span>
                  <small>{new Date(h.ts).toLocaleString()}</small>
                </button>
              </div>
            ))}
            {history.length > 0 && (
              <div class="sheet-foot">
                <button class="text-btn danger" onClick={() => { clearHistory(); setHistory([]); }}>清空本机历史</button>
              </div>
            )}
          </aside>
        </div>
      )}

      <main class="main">
        {error && (
          <div class="banner error" role="alert">
            <div><b>{error.title}</b><p>{error.detail}</p></div>
            <button class="text-btn" onClick={() => setError(null)}>知道了</button>
          </div>
        )}

        {view === 'home' && (
          <section class={`home device-${device}`}>
            {!configured && (
              <div class="nudge card">
                <p>点这里选厂商并填自己的 Key</p>
                <button class="btn primary sm" onClick={() => { setShowOnboard(true); }}>去选厂商</button>
              </div>
            )}

            <div class="capture-grid">
              <button class="capture-card primary" onClick={() => camRef.current?.click()}>
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" /><circle cx="12" cy="13" r="3.5" /></svg>
                <span><b>拍照讲题</b><small>打开相机拍下题目</small></span>
              </button>
              <button class="capture-card" onClick={() => fileRef.current?.click()}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="m21 15-4.5-4.5L7 20" /></svg>
                <span><b>{device === 'phone' ? '从相册选图' : '从相册 / 选择图片'}</b><small>从相册里选一张题图</small></span>
              </button>
              {device !== 'phone' && (
                <button class="capture-card" onClick={() => dirRef.current?.click()}>
                  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /></svg>
                  <span><b>选择文件夹</b><small>从文件夹里找题目照片</small></span>
                </button>
              )}
              <button class="capture-card" onClick={() => setManualOpen(v => !v)}>
                <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7V5h16v2M9 19h6M12 5v14" /></svg>
                <span><b>手动输入题目</b><small>直接打字输入题目</small></span>
              </button>
            </div>
            {device !== 'phone' && <p class="drop-hint">也可拖入图片，或按 Ctrl+V 粘贴</p>}

            {manualOpen && (
              <div class="card manual-card">
                <label class="lbl">题目文字</label>
                <textarea class="input" rows={4} placeholder="输入题目文字，例如 2x + 1 = 7" value={manualText} onInput={e => setManualText((e.target as HTMLTextAreaElement).value)} />
                <div class="row-end">
                  <button class="btn primary sm" disabled={!manualText.trim()} onClick={() => {
                    const stem = manualText.trim();
                    setProblem({ stem, conditions: [{ id: 'C1', text: stem, quote: stem, kind: 'given', source: 'text' }], subQuestions: [{ id: 'Q1', label: '', text: stem, quote: stem, figureMode: 'deriveOwn', usesGivenFigure: false }], system: 'number', hasFigure: false, figureSpec: null, figureMode: 'deriveOwn' });
                    setOcr(null); setView('confirm');
                  }}>下一步</button>
                </div>
              </div>
            )}

            <div class="card demo-card">
              <div class="row-gap">
                <button class="btn sm" onClick={onDemo}>看示例题</button>
                <button class="btn ghost sm" onClick={onDemoMotion}>看动态演示</button>
                <button class="btn ghost sm" onClick={() => {
                  setOcr(DEMO_OCR_NOT_MATH);
                  setGateRes({ verdict: 'reject', subject: 'chinese', confidence: 0.97, layer: 'L1', reason: DEMO_OCR_NOT_MATH.subjectReason!, evidence: DEMO_OCR_NOT_MATH.subjectEvidence! });
                  setView('reject');
                }}>看非数学题拦截</button>
              </div>
            </div>

            <input ref={camRef} type="file" accept="image/*" capture="environment" hidden onChange={e => { void onFilesPicked((e.target as HTMLInputElement).files); (e.target as HTMLInputElement).value = ''; }} />
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={e => { void onFilesPicked((e.target as HTMLInputElement).files); (e.target as HTMLInputElement).value = ''; }} />
            <input ref={dirRef} type="file" multiple hidden {...{ webkitdirectory: '' }} onChange={e => { void onFolderPicked((e.target as HTMLInputElement).files); (e.target as HTMLInputElement).value = ''; }} />
          </section>
        )}

        {view === 'preview' && loaded && (
          <section class="stage">
            <div class="card preview-card">
              <div class="card-head"><h2>确认照片</h2><button class="text-btn" onClick={goHome}>换一张</button></div>
              <div class="preview-img"><img src={loaded.dataUrl} alt="待识别的题目照片" /></div>
              <div class="row-gap wrap">
                <button class="btn sm" onClick={() => { camRef.current?.click(); }}>重拍</button>
                <button class="btn sm" onClick={() => fileRef.current?.click()}>换一张</button>
              </div>
              {quality && quality.hintLevel === 'soft' && (
                <div class="quality-hint" role="status">
                  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 9v4M12 17h.01" /><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" /></svg>
                  <div><b>这张照片{quality.reasons.join('、')}</b><p>重拍一张会更准；也可以坚持使用。</p></div>
                  <div class="row-gap">
                    <button class="btn sm" onClick={() => camRef.current?.click()}>重拍</button>
                    <button class="btn ghost sm" onClick={() => setQuality({ ...quality, hintLevel: 'none' })}>仍然使用</button>
                  </div>
                </div>
              )}
              <button class="btn primary block" disabled={!configured && cfg.mode !== 'freeQuota'} onClick={() => { void doRecognize(); }}>
                开始识别与判断
              </button>
              <p class="fine">照片会发送给你所选（或随缘选中）的 AI 厂商，用于识别与讲解；不会经过任何站长服务器。</p>
            </div>
          </section>
        )}

        {(view === 'working' || view === 'solving') && (
          <section class="stage center">
            <div class="card busy-card">
              <div class="spinner" aria-hidden="true" />
              <h2>{view === 'working' ? '正在看这道题' : '正在想怎么讲'}</h2>
              <p class="muted">{status}</p>
              {cfg.mode === 'freeQuota' && <p class="fine">免费额度 · 随缘：当前厂商 {activeProvider ? providerOf(activeProvider).displayName : '随机选择中…'}</p>}
              <button class="btn ghost sm" onClick={() => { abortRef.current?.abort(); setView(loaded ? 'preview' : 'home'); setError(null); }}>取消</button>
            </div>
          </section>
        )}

        {view === 'retake' && gateRes?.retake && (
          <section class="stage">
            <div class="card retake-card">
              <span class="tag amber">看不清，请重拍</span>
              <h2>{gateRes.retake.reason}</h2>
              <div class="tips">
                <p class="lbl">怎么拍更清楚</p>
                <ul>{gateRes.retake.tips.map((t, i) => <li key={i}>{t}</li>)}</ul>
              </div>
              {retakeCount >= 3 && <p class="warn-line">已经重拍 {retakeCount} 次了。也可以试试手动输入题目文字，或请同学帮你拍一张更清楚的。</p>}
              <div class="row-gap wrap">
                <button class="btn primary" onClick={() => camRef.current?.click()}>重拍</button>
                <button class="btn" onClick={() => fileRef.current?.click()}>从相册 / 文件选择</button>
                <button class="btn ghost" onClick={() => { setManualOpen(true); goHome(); }}>手动输入题目文字</button>
              </div>
              {loaded && <div class="preview-img small"><img src={loaded.dataUrl} alt="刚才那张不够清楚的照片" /></div>}
            </div>
          </section>
        )}

        {view === 'reject' && gateRes && (
          <section class="stage">
            <div class="card reject-card">
              <span class="tag rust">{gateRes.subject === 'not_a_question' ? '未通过：没有识别到题目' : gateRes.subject === 'mixed' ? '未通过：这一页混合了其他内容' : `未通过：这不是数学题（${SUBJECT_LABEL[gateRes.subject]}）`}</span>
              <h2>{gateRes.reason}</h2>
              {gateRes.evidence.length > 0 && (
                <div class="evidence">
                  <span class="lbl">判断依据</span>
                  <div class="chips">{gateRes.evidence.map((e, i) => <span class="ev-chip" key={i}>{e}</span>)}</div>
                </div>
              )}
              <p class="muted">这个工具只讲解数学题，不会给出非数学题的内容。</p>
              {gateRes.subject === 'mixed' && <p class="muted">请只把数学题部分裁剪/单独拍下来，再识别一次。</p>}
              <div class="row-gap wrap">
                <button class="btn primary" onClick={() => camRef.current?.click()}>重新拍照</button>
                <button class="btn" onClick={() => fileRef.current?.click()}>从文件夹 / 文件选择</button>
                <button class="btn ghost" onClick={() => { setManualOpen(true); goHome(); }}>手动输入题目文字</button>
              </div>
            </div>
          </section>
        )}

        {view === 'confirm' && problem && (
          <section class="stage">
            <div class="card confirm-card">
              <div class="card-head">
                <h2>核对题目{problem.hasFigure ? '与重绘图' : ''}</h2>
                <button class="text-btn" onClick={goHome}>取消</button>
              </div>
              <div class="seg-row">
                <span class="lbl">系统</span>
                <div class="seg">
                  {(['angle', 'segment', 'numberline', 'number'] as SystemKind[]).map(s => (
                    <button key={s} class={`seg-btn ${problem.system === s ? 'on' : ''}`} onClick={() => setProblem({ ...problem, system: s })}>{SYS_LABEL[s]}</button>
                  ))}
                </div>
              </div>
              <label class="lbl">题目原文（可修改）</label>
              <textarea class="input" rows={3} value={problem.stem} onInput={e => setProblem({ ...problem, stem: (e.target as HTMLTextAreaElement).value })} />
              <label class="lbl">条件与问题</label>
              <ul class="cond-list">
                {problem.conditions.map((c, i) => (
                  <li key={c.id}>
                    <span class={`cond-id ${c.kind === 'ask' ? 'ask' : ''} ${c.source === 'figure-confirmed' ? 'figsrc' : ''}`}>{c.id}</span>
                    <input class="input sm" value={c.text} onInput={e => {
                      const v = (e.target as HTMLInputElement).value; const conds = problem.conditions.map((x, j) => j === i ? { ...x, text: v } : x); setProblem({ ...problem, conditions: conds });
                    }} />
                    <span class="cond-kind">{c.kind === 'ask' ? '所求' : c.source === 'figure-confirmed' ? '图形·人工确认' : '已知'}</span>
                    <button class="text-btn tiny" title="删除这条条件" onClick={() => setProblem({ ...problem, conditions: problem.conditions.filter((_, j) => j !== i).map((x, j) => ({ ...x, id: `C${j + 1}` })) })}>删</button>
                  </li>
                ))}
              </ul>

              {problem.hasFigure && (
                <div class="fig-compare">
                  <div class="fig-main">
                    <div class="fig-head"><span class="lbl">重绘图（已过滤手写涂画）</span></div>
                    <div class="board"><Figure spec={problem.figureSpec} height={260} /></div>
                  </div>
                  <details class="orig-details">
                    <summary>对照原图（含手写涂画）</summary>
                    {loaded ? <img src={loaded.dataUrl} alt="含手写涂画的原图" /> : problem.figureSpec?.ignoredInk?.length ? <p class="muted">原图未保留（来自历史记录）。</p> : null}
                  </details>
                  {!!problem.figureSpec?.ignoredInk?.length && (
                    <div class="ink-box">
                      <b>已忽略 {problem.figureSpec.ignoredInk.length} 处手写涂画</b>
                      <ul>
                        {problem.figureSpec.ignoredInk.map((ink, i) => (
                          <li key={i}>
                            <span>{ink.description}</span>
                            {ink.possiblyCondition && (
                              <button class="text-btn tiny" onClick={() => {
                                const id = `C${problem.conditions.length + 1}`;
                                const next = { ...problem, conditions: [...problem.conditions, { id, text: ink.description, kind: 'given' as const, source: 'figure-confirmed' }] };
                                const fig = problem.figureSpec ? { ...problem.figureSpec, ignoredInk: problem.figureSpec.ignoredInk!.filter((_, j) => j !== i) } : problem.figureSpec;
                                setProblem({ ...next, figureSpec: fig });
                              }}>设为条件</button>
                            )}
                          </li>
                        ))}
                      </ul>
                      <p class="fine">手写涂画不会画进重绘图；只有你确认是题目条件的内容才会进入条件列表。</p>
                    </div>
                  )}
                </div>
              )}
              {!problem.hasFigure && <p class="fine">这道题没有原图，我会把每一种可能的位置/情况都讲清楚。</p>}

              <div class="row-end">
                <button class="btn ghost" onClick={() => { if (loaded) void doRecognize(); }}>重新识别</button>
                <button class="btn primary" onClick={() => { void doSolve(problem); }}>一致，开始解题</button>
              </div>
            </div>
          </section>
        )}

        {view === 'result' && problem && solutions && solutions.length > 0 && (
          <SolveView problem={problem} solutions={solutions} originalImage={loaded?.dataUrl ?? null} today={today} enrollYear={enrollYear} engineering={!!cfg.engineering} device={device} onHome={goHome} />
        )}
      </main>

      {showOnboardNow && <Onboarding cfg={cfg} desktopOS={desktopOS} onSave={updateCfg} onDone={() => { setShowOnboard(false); }} onSkip={() => { updateCfg({ onboarded: true }); setShowOnboard(false); }} />}
      {showSettings && <Settings cfg={cfg} desktopOS={desktopOS} onSave={updateCfg} progress={progress} onProgress={updateProgress} usage={usage} onUsage={setUsage} today={today} enrollYear={enrollYear} onClose={() => setShowSettings(false)} onClearedAll={goHome}
        fs={{ state: fsState, fileName: fsFileName, savedAt: fsSavedAt, supports: fsSupports, busy: fsBusy, onPickSave: onPickSaveFile, onPickOpen: onPickOpenFile, onReconnect: onReconnectFile, onExport: onExportBackup, onImport: onImportBackup, onDetach: onDetachFile }} />}
      {pending && (
        <KeySheet providerId={pending.providerId} cfg={cfg} onClose={() => { setPending(null); }} onSaved={onKeySaved} />
      )}
      {folderList && (
        <div class="sheet-backdrop" onClick={() => setFolderList(null)}>
          <div class="folder-modal" onClick={e => e.stopPropagation()}>
            <div class="card-head"><h3>文件夹里的图片</h3><button class="text-btn" onClick={() => setFolderList(null)}>取消</button></div>
            <div class="folder-grid">
              {folderList.map(it => {
                const on = folderSel.has(it.id);
                return (
                  <button key={it.id} class={`folder-item ${on ? 'on' : ''}`} onClick={() => {
                    const next = new Set(folderSel);
                    if (on) next.delete(it.id); else if (next.size < 3) next.add(it.id);
                    setFolderSel(next);
                  }}>
                    <img src={it.dataUrl} alt={it.name} />
                    <span class="folder-name" title={it.name}>{it.name}</span>
                  </button>
                );
              })}
            </div>
            <div class="folder-foot">
              <span class="muted">已选 {folderSel.size} / 3 张 · 只读取你选中的图片，不会上传整个文件夹</span>
              <button class="btn primary sm" disabled={!folderSel.size} onClick={() => {
                const first = folderList.find(x => folderSel.has(x.id))!;
                setFolderList(null); void acceptImage(first.file, first.name);
              }}>使用所选</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ============================ 解题播放 ============================
function SolveView({ problem, solutions, originalImage, today, enrollYear, engineering, device, onHome }: {
  problem: Problem; solutions: SolvedScript[]; originalImage: string | null; today: string; enrollYear: number; engineering: boolean; device: DeviceKind; onHome: () => void;
}) {
  const [solIdx, setSolIdx] = useState(0);
  // 新定义题：题首永远先展示『读懂定义』（图 + 文字把新公式讲清楚），看懂后再进入小问
  const def = useMemo(() => problem.definition ?? detectDefinition(problem), [problem]);
  const [defView, setDefView] = useState<boolean>(!!def);
  useEffect(() => { setDefView(!!def); setSolIdx(0); }, [problem]);
  const sol = solutions[Math.min(solIdx, Math.max(0, solutions.length - 1))];
  const script: ParsedScript = sol.script;
  const steps = script.steps;
  const ghosts = script.ghosts;
  const [stepIdx, setStepIdx] = useState(-1); // -1 = 思路阶段
  const [ghostIdx, setGhostIdx] = useState(0);
  const [showOrig, setShowOrig] = useState(false);
  const motion = script.motion && (script.motion.points.length || script.motion.segments.length || script.motion.angles.length) ? script.motion : null;
  const nlSpec = script.numberLine ?? null;
  // 动态时间轴：角度/线段系统来自 ## 运动；数轴系统来自 ## 数轴 里的 @time
  const timeDomain = problem.system === 'numberline' ? (nlSpec?.time ?? null) : (motion ? motion.time : null);
  const [motionT, setMotionT] = useState<number>(timeDomain ? timeDomain.min : 0);
  const prevTRef = useRef<number>(timeDomain ? timeDomain.min : 0);
  const [exporting, setExporting] = useState(false);
  const step: Step | null = stepIdx >= 0 ? steps[stepIdx] : null;
  const currentGhost = stepIdx < 0 && ghosts.length ? ghosts[Math.min(ghostIdx, ghosts.length - 1)] : null;
  const exportRef = useRef<HTMLDivElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const minStep = -1, maxStep = steps.length - 1;
  const finalOps = useMemo(() => steps.flatMap(s => s.figOps), [steps]);

  const doExport = async () => {
    if (exporting || defView) return;
    setExporting(true);
    try {
      const svg = exportRef.current?.querySelector('svg') ?? null;
      await exportLongImage({ problem, sol, today, enrollYear, svg, engineering });
    } catch (e) {
      alert(`导出长图失败：${(e as Error)?.message ?? e}`);
    } finally {
      setExporting(false);
    }
  };

  useEffect(() => {
    setStepIdx(-1); setGhostIdx(0); setShowOrig(false);
    const t0 = timeDomain ? timeDomain.min : 0;
    setMotionT(t0); prevTRef.current = t0;
  }, [solIdx]);
  // 实时翻页动画：没有进度条、不能拖时间；翻到某一页时，如果这一页带 @anim t=…（或 @ghost … t=…，或步骤文字里写了 t=…），
  // 就把动点/动角从上一页停留的时刻实时运动到这一页对应的时刻；不需要动的页保持不动。
  useEffect(() => {
    if (!timeDomain) return;
    const { min, max } = timeDomain;
    let target: number | undefined;
    if (stepIdx < 0) {
      if (typeof currentGhost?.t === 'number') target = currentGhost.t;
    } else if (step) {
      if (typeof step.animT === 'number') target = step.animT;
      else {
        const txt = [...step.conclusions.map(c => c.text), ...step.reasons.map(r => r.text)].join(' ');
        const m = /(?:^|[^A-Za-z])t\s*[=＝]\s*(-?\d+(?:\.\d+)?)/.exec(txt);
        if (m) target = Number(m[1]);
      }
    }
    if (target === undefined || !Number.isFinite(target)) return;
    target = Math.max(min, Math.min(max, target));
    const from = Math.max(min, Math.min(max, prevTRef.current));
    prevTRef.current = target;
    if (Math.abs(target - from) < 1e-6) { setMotionT(target); return; }
    const dur = Math.max(750, Math.min(2400, 750 + Math.abs(target - from) * 130));
    let raf = 0;
    const t0 = performance.now();
    const tick = (now: number) => {
      const k = Math.min(1, (now - t0) / dur);
      const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
      setMotionT(from + (target! - from) * e);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [stepIdx, ghostIdx, solIdx, currentGhost, step, timeDomain]);
  // 往下走时把“当前这一步”滚进视野；上面的旧步骤保留，不覆盖也不删除
  useEffect(() => {
    if (stepIdx < 0) return;
    const el = logRef.current?.querySelector('.step-stage.current');
    el?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [stepIdx]);

  const ghostFigActive = useMemo(() => ghostFigIds(currentGhost, problem.figureSpec), [currentGhost, problem]);
  const ghostConds = useMemo(() => ghostCondIds(currentGhost, problem), [currentGhost, problem]);
  const cumOps: FigureOp[] = useMemo(() => steps.slice(0, Math.max(0, stepIdx + 1)).flatMap(s => s.figOps), [steps, stepIdx]);
  const sceneIds = sol.sceneIds;
  const condMap = useMemo(() => Object.fromEntries(problem.conditions.map(c => [c.id, c])) as Record<string, Condition>, [problem]);
  const stemSegs = useMemo(() => stemSegments(problem.stem, problem.conditions), [problem]);
  const figFormulas = useMemo(() => figureFormulaLines(problem.figureSpec), [problem]);
  const allAngleColors = useMemo(
    () => angleColorMap(problem.figureSpec, solutions.map(s => s.script.steps.flatMap(st => st.figOps))),
    [problem, solutions],
  );
  const condHighlight = new Set(step?.focus?.conds ?? []);
  // 读懂定义页：题干里高亮定义原句
  if (defView && def?.condId) condHighlight.add(def.condId);
  step?.reasons.forEach(r => r.refs.forEach(ref => { if (/^C\d+$/.test(ref)) condHighlight.add(ref); }));
  // 思路动画也关联题目证据：当前思路卡对应的条件在题干里高亮
  if (!defView && stepIdx < 0) for (const c of ghostConds) if (/^C\d+$/.test(c)) condHighlight.add(c);
  // 之前步骤已经用过的条件：题干里保留浅色下划线，当前步骤用到的条件用琥珀色高亮
  const usedCondIds = useMemo(() => {
    const used = new Set<string>();
    const upTo = Math.min(Math.max(0, stepIdx), steps.length);
    for (let i = 0; i < upTo; i++) for (const r of steps[i].reasons) for (const ref of r.refs) if (/^C\d+$/.test(ref)) used.add(ref);
    return used;
  }, [steps, stepIdx]);
  // 当前步骤关联的图上证据（@focus fig + ∵ 的 fig: + @fig 指令）；思路阶段用思路卡关联的图上证据
  const figActive = stepIdx >= 0 ? figIdsForStep(step, problem.figureSpec) : ghostFigActive;
  const ghostRefChips = useMemo(() => {
    if (!currentGhost) return [];
    const conds: string[] = [];
    for (const c of ghostConds) {
      const cond = condMap[c];
      if (cond && /^C\d+$/.test(c)) conds.push(cond.quote || cond.text);
    }
    // 图上证据只翻译成角/线段名（不展示引擎内部 id / 点标签）
    const figs = ghostEvidenceChips(currentGhost, problem.figureSpec);
    return [...conds, ...figs];
  }, [currentGhost, ghostConds, problem, condMap]);
  const stepHighlight = new Set(step?.focus?.steps ?? []);
  step?.reasons.forEach(r => r.refs.forEach(ref => { if (/^S\d+$/.test(ref)) stepHighlight.add(ref); }));

  const goStep = (n: number) => { setDefView(false); setStepIdx(Math.max(minStep, Math.min(maxStep, n))); };
  const next = () => {
    if (defView) { setDefView(false); return; }
    if (stepIdx < 0) { if (ghosts.length > 0 && ghostIdx < ghosts.length - 1) { setGhostIdx(ghostIdx + 1); return; } goStep(0); return; }
    if (stepIdx < maxStep) goStep(stepIdx + 1);
  };
  const prev = () => {
    if (defView) return;
    if (stepIdx < 0) { if (ghostIdx > 0) setGhostIdx(ghostIdx - 1); return; }
    if (stepIdx === 0) { setStepIdx(-1); setGhostIdx(Math.max(0, (ghosts.length || 1) - 1)); return; }
    goStep(stepIdx - 1);
  };
  const prevDisabled = defView ? true : (stepIdx < 0 && ghostIdx <= 0);
  const nextDisabled = defView ? false : stepIdx >= maxStep;
  // 手机 / 平板：在纸面上左右滑动翻页（不拦截滑块、按钮、输入框的触摸）
  const touchStart = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (e: TouchEvent) => {
    if (device === 'desktop') return;
    const el = e.target as HTMLElement | null;
    if (el?.closest('input, textarea, select, button, a, .pager')) { touchStart.current = null; return; }
    if (e.touches.length !== 1) { touchStart.current = null; return; }
    const sx = e.touches[0].clientX;
    // 屏幕左右边缘留给系统/浏览器的返回手势，不从边缘开始翻页
    if (sx < 28 || sx > window.innerWidth - 28) { touchStart.current = null; return; }
    touchStart.current = { x: sx, y: e.touches[0].clientY };
  };
  const onTouchEnd = (e: TouchEvent) => {
    const s = touchStart.current;
    touchStart.current = null;
    if (!s || device === 'desktop') return;
    const t = e.changedTouches[0];
    if (!t) return;
    const dx = t.clientX - s.x, dy = t.clientY - s.y;
    if (Math.abs(dx) < 56 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0) next(); else prev();
  };
  // 键盘 ← / → 控制上一步 / 下一步（输入框里、或抽屉/设置/向导打开时不拦截）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (document.querySelector('.sheet-backdrop, .onboard')) return;
      e.preventDefault();
      if (e.key === 'ArrowRight') next(); else prev();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <section class="solve" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
      <div class="card solve-sheet paper">
        <div class="paper-top">
          <span class="paper-subject">{SYS_LABEL[problem.system]}</span>
          {(def || solutions.length > 1) && (
            <div class="sol-switch" role="tablist" aria-label="解法">
              {def && (
                <button role="tab" aria-selected={defView} class={`sol-btn def-tab ${defView ? 'on' : ''}`} onClick={() => { setDefView(true); setShowOrig(false); }} title={`先读懂新定义：${def.formula || def.term}`}>
                  读懂定义
                </button>
              )}
              {solutions.map((s, i) => (
                <button key={i} role="tab" aria-selected={!defView && i === solIdx} class={`sol-btn ${!defView && i === solIdx ? 'on' : ''}`} onClick={() => { const wasDef = defView; setDefView(false); if (!wasDef && i === solIdx) return; setSolIdx(i); setStepIdx(-1); setGhostIdx(0); setShowOrig(false); }} title={`${s.name}${s.easeNote ? `：${s.easeNote}` : ''}`}>
                  {s.group || `解法${i + 1}`}
                </button>
              ))}
            </div>
          )}
        </div>

        <div class="solve-sec q-card">
          <p class="stem">
            {stemSegs.map((sg, i) => {
              if (!sg.cids.length) return <span key={i}>{sg.text}</span>;
              const on = sg.cids.some(id => condHighlight.has(id));
              const used = sg.cids.some(id => usedCondIds.has(id));
              const ask = sg.cids.some(id => condMap[id]?.kind === 'ask');
              return <mark key={i} class={`hl-given ${on ? 'on' : ''} ${used ? 'used' : ''} ${ask ? 'ask' : ''}`}>{sg.text}</mark>;
            })}
          </p>
          {engineering && (
            <details class="sys-notes" open>
              <summary>工程数据 · 知识范围</summary>
              <p class="fine">今天 {today}（{getGradeInfo(new Date(today + 'T12:00:00'), enrollYear).label}），已学范围 {allowedKnowledge(today, enrollYear).length} 条；本解法 knowledge：{script.meta.knowledge.join(', ')}</p>
              <p class="fine">{script.meta.knowledge.map(k => `${knowledgeName(k)}（${k}）`).join(' · ')}</p>
              {motion && <pre class="eng-pre motion-formula">{motionFormulaText(motion)}</pre>}
              {figFormulas.length > 0 && <pre class="eng-pre figure-formula">{figFormulas.join('\n')}</pre>}
            </details>
          )}
        </div>

        <div class="solve-sec board-card">
          <div class={`board ${problem.system === 'number' ? 'no-board' : ''}`}>
            {defView && def
              ? <DefinitionBoard def={def} />
              : problem.system === 'number'
                ? <div class="figure-empty"><span>只做分步推导，不画图</span></div>
                : problem.system === 'numberline'
                  ? <NumberLine spec={nlSpec} t={motionT} height={430} />
                  : <Figure spec={problem.figureSpec} activeIds={figActive} ops={cumOps} ghost={currentGhost} angleColors={allAngleColors} motion={motion} motionT={motionT} height={430} />}
            {!defView && showOrig && originalImage && <img class="orig-overlay" src={originalImage} alt="原图（含手写涂画）" />}
          </div>
          <div class="fig-tools">
            {!defView && originalImage && problem.hasFigure && (
              <button class="link-btn" onClick={() => setShowOrig(v => !v)}>{showOrig ? '收起原图' : '看原图'}</button>
            )}
            {!defView && stepIdx >= 0 && (
              <button class="link-btn" onClick={() => { setStepIdx(-1); setGhostIdx(0); }}>从头再看</button>
            )}
          </div>
        </div>

        <div class="solve-sec play-card">
          {defView && def ? (
            <div class="def-stage">
              <DefinitionText
                def={def}
                onStart={() => setDefView(false)}
                startLabel={solutions.length > 1 && solutions[0]?.group && solutions[0].group !== '-' ? `看懂啦，开始做${solutions[0].group} →` : '看懂啦，开始一步步推导 →'}
              />
            </div>
          ) : stepIdx < 0 ? (
            <div class="idea-stage">
              <div class="idea-head">
                <span class="idea-tag">思路动画{ghosts.length ? ` · ${Math.min(ghostIdx + 1, ghosts.length)} / ${ghosts.length}` : ''}</span>
                <span class="idea-line">{sol.easeNote || script.meta.easeNote}{sol.caseName && sol.caseName !== '-' ? ` · ${sol.caseName}` : ''}</span>
              </div>
              {currentGhost
                ? <p class="idea-text"><MathText text={currentGhost.caption} /></p>
                : <p class="idea-text muted">这道题不需要提前想思路，直接一步步推导。</p>}
              {currentGhost && ghostRefChips.length > 0 && (
                <div class="ghost-evidence refs" aria-label="思路依据">
                  <span class="ghost-evidence-lbl">依据</span>
                  {ghostRefChips.map((t, i) => (
                    <span key={i} class={`ev-text ${i < [...ghostConds].filter(c => /^C\d+$/.test(c)).length ? 'cond-ev' : 'fig-ev'}`}>{t}</span>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <div class="steps-wrap">
              {/* 先把全部步骤的位置留出来（空白占位），往下走时只在当前位置把本步一片一片渐显，不再整块往下冒 */}
              <div class="steps-log" ref={logRef}>
                {steps.map((s, si) => {
                  const isCur = si === stepIdx;
                  const isDone = si < stepIdx;
                  const isPending = si > stepIdx;
                  if (isPending) {
                    return <div class="step-stage pending" key={si} data-sid={s.sid} aria-hidden="true" />;
                  }
                  const condsOn = isCur ? condHighlight : new Set<string>();
                  const stepsOn = isCur ? stepHighlight : new Set<string>();
                  const linked = isDone && stepHighlight.has(s.sid);
                  let rev = 1;
                  const rvClass = isCur ? 'rv' : '';
                  const rvStyle = (n: number) => ({ ['--i' as string]: String(n) });
                  return (
                    <article class={`step-stage ${isCur ? 'current' : 'done'} ${linked ? 'linked' : ''}`} key={si} data-sid={s.sid}>
                      <span class={`step-num ${rvClass}`} style={rvStyle(0)} aria-hidden="true">{si + 1}</span>
                      <div class="step-body">
                        {s.reasons.length > 0 && (
                          <div class="because">
                            {s.reasons.map((r, ri) => (
                              <div class={`reason-line ${rvClass}`} key={ri} style={rvStyle(rev++)}>
                                <span class="sym">∵</span>
                                <div>
                                  {r.refs.length > 0 && (
                                    <div class="refs">
                                      {r.refs.map(ref => {
                                        const isC = /^C\d+$/.test(ref);
                                        const isS = /^S\d+$/.test(ref);
                                        return (
                                          <span key={ref} class={`ref-chip ${isC ? 'cond-ref' : ''} ${isS ? 'step-ref' : ''} ${isC ? (condsOn.has(ref) ? 'on' : '') : isS ? (stepsOn.has(ref) ? 'on' : '') : ''}`}>
                                            {refDisplay(ref, condMap)}
                                          </span>
                                        );
                                      })}
                                    </div>
                                  )}
                                  {r.text && <span class="reason-text">{r.text}</span>}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                        <div class={`therefore ${rvClass}`} style={rvStyle(rev++)}>
                          <span class="sym">∴</span>
                          <div class="concl">
                            {s.conclusions.map((c, ci) => <p key={ci}><MathText text={c.text} /></p>)}
                            {s.notes.map((n, ni) => <p key={`n${ni}`} class="note-line"><MathText text={n} /></p>)}
                          </div>
                        </div>
                        {engineering && s.checks.map(ck => {
                          const res = sol.verify.checks.find(c => c.line === ck.line || c.id === ck.id);
                          return (
                            <div key={ck.id} class={`check-line ${rvClass} ${res ? (res.ok ? 'ok' : 'bad') : ''}`} style={rvStyle(rev++)}>
                              <span class="check-mark">{res && !res.ok ? '✗' : '✓'}</span>
                              <span class="check-text">{res ? (res.ok ? '复算通过' : '复算失败') : '复算'}</span>
                              <code class="check-code">{ck.raw.replace(/^@check\s+\S+\s*\|\s*/, '')}</code>
                              {res?.detail && <span class="check-detail">{res.detail}</span>}
                            </div>
                          );
                        })}
                        {s.kind === 'conclude' && script.meta.answer && (
                          <div class={`answer-box ${rvClass}`} style={rvStyle(rev++)}><span class="answer-label">答</span><b><MathText text={script.meta.answer} /></b></div>
                        )}
                        {linked && <span class="step-link-tag">本步依据</span>}
                        {engineering && (
                          <div class="eng-block">
                            <div class="eng-head"><span>Markdown 原文 · {s.sid}</span><span>{s.checks.length ? `${s.checks.length} 个 @check` : '无 @check'} · 第 {s.line} 行起</span></div>
                            <pre class="eng-pre">{s.raw || ''}</pre>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>
          )}

          <div class={`paper-actions ${engineering ? '' : 'no-note'}`}>
            {engineering && (
              <span class="paper-note">工程模式 · {today} · 已学 {allowedKnowledge(today, enrollYear).length} 条 · 校验{sol.verify.ok ? '通过' : '未通过'}（{sol.verify.checks.length} 处 @check，{sol.verify.issues.length} 条提示）</span>
            )}
            <span class="paper-links">
              {!defView && <button class="link-btn" onClick={doExport} disabled={exporting}>{exporting ? '生成中…' : '导出长图'}</button>}
              <button class="link-btn" onClick={onHome}>换一道题</button>
            </span>
          </div>

          {/* 左右两个翻页按钮 + 底部圆点进度：看过的是实心，没看过的是空心；读懂定义页不显示圆点 */}
          {!defView && (
          <div class="pager">
            <button class="pager-btn prev" aria-label="上一步" title="上一步（←）" disabled={prevDisabled} onClick={prev}>←</button>
            <div class="pager-dots" role="tablist" aria-label="推导进度">
              {steps.map((_, i) => {
                const solid = i <= stepIdx;
                return (
                  <button
                    key={i}
                    class={`pager-dot ${solid ? 'solid' : 'hollow'} ${i === stepIdx ? 'current' : ''}`}
                    role="tab"
                    aria-selected={i === stepIdx}
                    aria-label={`第 ${i + 1} 步${solid ? '（看过）' : '（没看过）'}`}
                    title={`第 ${i + 1} 步`}
                    onClick={() => goStep(i)}
                  />
                );
              })}
            </div>
            <button class="pager-btn next" aria-label="下一步" title="下一步（→）" disabled={nextDisabled} onClick={next}>→</button>
          </div>
          )}
          <p class="key-hint">
            {defView ? '先看懂新定义：图里的公式怎么来的、每个词什么意思；看完再开始做小问' : device === 'desktop' ? '← / → 翻页' : device === 'tablet' ? '左右滑动，或点两侧的箭头翻页' : '左右滑动，或点底部箭头翻页'} · 自动讲解可能有误，以教材和老师为准
          </p>
        </div>
      </div>
      {device === 'tablet' && (
        <div class="side-arrows" role="group" aria-label="翻页">
          <button class="side-arrow prev" aria-label="上一步" disabled={prevDisabled} onClick={prev}>←</button>
          <button class="side-arrow next" aria-label="下一步" disabled={nextDisabled} onClick={next}>→</button>
        </div>
      )}
      {/* 导出长图专用：终态图形（全部 @fig、无高亮），屏幕外渲染，仅供序列化 */}
      {problem.system !== 'number' && (problem.figureSpec || problem.system === 'numberline') && (
        <div ref={exportRef} class="export-only" aria-hidden="true">
          {problem.system === 'numberline'
            ? <NumberLine spec={nlSpec} t={motionT} height={300} />
            : <Figure spec={problem.figureSpec} ops={finalOps} angleColors={allAngleColors} motion={motion} motionT={motionT} height={300} />}
        </div>
      )}
    </section>
  );
}

type PullState =
  | { status: 'ok'; report: ModelReport }
  | { status: 'empty' }
  | { status: 'fail'; text: string };

/** 拉取模型列表失败时，把遇到的具体问题讲清楚（不把“某台机器连不上”写死成厂商结论）。 */
function pullErrorText(e?: AiError | null, local = false): string {
  if (!e) return '拉取模型列表失败，原因不明，请重试。';
  // 本机 Ollama：直接用专用排查提示（启动 Ollama / ollama pull / OLLAMA_ORIGINS=* 放行 file:// 跨域）
  if (local && e.hint) return e.hint;
  let head: string;
  if (e.code === 'CORS') head = '浏览器没能连上该厂商的模型列表接口（常见原因：厂商不允许网页跨域、当前网络不通或被拦截、Base URL 写错）。';
  else if (e.code === 'TIMEOUT') head = '拉取模型列表超时（网络较慢或接口没有响应）。';
  else if (e.status === 401 || e.status === 403) head = `API Key 无效或没有权限获取模型列表（HTTP ${e.status}）。请确认 Key 复制完整、前后没有空格、已在厂商控制台启用，并且选对了厂商。`;
  else if (e.status === 404) head = '这个 Base URL 下没有 /models 接口（HTTP 404）。检查 Base URL 是否多了或少了 /v1 之类的路径；有些厂商不提供模型列表，可以直接手填模型名。';
  else if (e.status === 429) head = '请求太频繁或额度受限（HTTP 429）：稍等一会儿再拉取，或直接手填模型名。';
  else head = e.hint || e.message || '拉取模型列表失败。';
  const parts: string[] = [head];
  if (e.code === 'CORS') parts.push('这不代表别家或别的网络也不行——可以核对 Base URL 后重试、换网络或换一家厂商，也可以先手填模型名。');
  else if (e.code === 'TIMEOUT') parts.push('检查网络后重试，也可以先手填模型名。');
  const sep = e.message?.indexOf(' — ');
  if (sep !== undefined && sep >= 0) parts.push(`厂商原始返回：${e.message.slice(sep + 3).trim().slice(0, 160)}`);
  return parts.join(' ');
}

function ModelPullReport({ pull, onPick }: { pull: PullState | null; onPick?: (role: 'vision' | 'reasoning', model: string) => void }) {
  if (!pull) return null;
  if (pull.status === 'fail') {
    return (
      <div class="pull-report bad" role="status">
        <b>拉取模型列表时遇到问题</b>
        <p>{pull.text}</p>
        <p class="fine">仍然可以直接手填模型名（在厂商控制台的「模型列表 / 接入点」里能看到）；也可以核对 Key 和 Base URL 后重试，或换一家厂商。</p>
      </div>
    );
  }
  if (pull.status === 'empty') {
    return (
      <div class="pull-report warn" role="status">
        <b>拉取成功，但厂商没有返回模型列表</b>
        <p>有些厂商不提供 /models 接口，或这个 Key 没有列出模型的权限。请直接在「识图模型」「推理模型」里手填控制台里看到的模型名。</p>
      </div>
    );
  }
  const { report } = pull;
  const MAX = 10;
  const pickBtns = (m: string, allowVision: boolean) => onPick ? (
    <span class="fit-pick">
      {allowVision && <button type="button" class="text-btn tiny" onClick={() => onPick('vision', m)}>设为识图</button>}
      <button type="button" class="text-btn tiny" onClick={() => onPick('reasoning', m)}>设为推理</button>
    </span>
  ) : null;
  const list = (items: ModelFit[], allowVision: boolean) => items.length ? (
    <ul class="fit-list">
      {items.slice(0, MAX).map(m => <li key={m.id}><code>{m.id}</code>{pickBtns(m.id, allowVision)}</li>)}
      {items.length > MAX && <li class="muted small">…… 还有 {items.length - MAX} 个</li>}
    </ul>
  ) : null;
  return (
    <div class="pull-report ok" role="status">
      <div class="pull-head">
        <b>拉取到 {report.total} 个模型</b>
        <span class="muted small">下面按模型名判断能不能用于本 Agent；最终以厂商文档和「测试连接」为准</span>
      </div>
      <div class="fit-group fit-both">
        <div class="fit-title"><span class="fit-badge both">识图 + 推理 · 支持本 Agent 全流程</span><span class="muted small">能读照片里的题和图，也能分步讲解 —— 优先选这些</span></div>
        {list(report.both, true) ?? <p class="fit-empty">列表里没有识别到支持图片输入的模型。「识图模型」必须是能看图的模型，否则拍照/选图识别会失败；可以换一家厂商，或在控制台确认后手填支持识图的模型名。</p>}
      </div>
      <div class="fit-group fit-text">
        <div class="fit-title"><span class="fit-badge text">仅文字推理 · 部分支持</span><span class="muted small">可以填「推理模型」讲解，但不能识图，不能填「识图模型」</span></div>
        {list(report.text, false) ?? <p class="fit-empty">没有识别到纯文字对话模型。</p>}
      </div>
      <div class="fit-group fit-no">
        <div class="fit-title"><span class="fit-badge no">不支持当前 Agent</span><span class="muted small">向量、语音、画图、视频、审核等非对话模型，不要选</span></div>
        {report.unsupported.length ? list(report.unsupported, false) : <p class="fit-empty">列表里没有这类模型。</p>}
      </div>
      <p class="fine">为什么分两类：这个 Agent 先要「看图」把题目和图形读出来（识图模型必须支持图片输入），再按你已学的知识一步步讲解（推理模型用文字即可，两者可以是同一个）。</p>
    </div>
  );
}

// ============================ 首次向导 ============================
function Onboarding({ cfg, desktopOS, onSave, onDone, onSkip }: { cfg: AppConfig; desktopOS: boolean; onSave: (p: Partial<AppConfig>) => void; onDone: () => void; onSkip: () => void }) {
  const visibleProviders = PROVIDERS.filter(p => !p.desktopOnly || desktopOS);
  const initialId = visibleProviders.some(p => p.id === cfg.providerId) ? cfg.providerId : 'seed';
  const [selected, setSelected] = useState<string>(initialId);
  const provider = PROVIDERS.find(p => p.id === selected) ?? PROVIDERS[0];
  const initLocal = !!provider.noKey;
  const [key, setKey] = useState(initLocal ? (cfg.mode === 'byok' && cfg.apiKey ? cfg.apiKey : LOCAL_KEY) : (cfg.mode === 'byok' ? cfg.apiKey : ''));
  const [baseUrl, setBaseUrl] = useState(initLocal ? (cfg.baseUrls?.[provider.id] || provider.baseUrl) : (cfg.mode === 'byok' ? cfg.baseUrl || '' : ''));
  const [models, setModels] = useState<string[]>([]);
  const [vision, setVision] = useState('');
  const [reasoning, setReasoning] = useState('');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [pull, setPull] = useState<PullState | null>(null);
  const [showGuide, setShowGuide] = useState(false);
  const [showKey, setShowKey] = useState(false);

  const fetchModels = async (prov: ProviderDef = provider, k: string = key.trim(), b: string = baseUrl.trim()) => {
    setBusy('models'); setMsg(null); setPull(null);
    const r = await listModels(prov, k || (prov.noKey ? LOCAL_KEY : ''), b || undefined);
    setBusy('');
    if (!r.ok) { setPull({ status: 'fail', text: pullErrorText(r.error, !!prov.noKey) }); return; }
    setModels(r.models);
    if (!r.models.length) { setPull({ status: 'empty' }); return; }
    const d = recommendModels(r.models);
    if (d.vision) setVision(d.vision);
    if (d.reasoning) setReasoning(d.reasoning);
    setPull({ status: 'ok', report: buildModelReport(r.models) });
  };

  const selectProvider = (p: ProviderDef) => {
    setSelected(p.id); setModels([]); setMsg(null); setPull(null);
    const local = !!p.noKey;
    const k = local ? (cfg.keys?.[p.id] || LOCAL_KEY) : (cfg.keys?.[p.id] ?? (cfg.providerId === p.id ? cfg.apiKey : ''));
    const b = local ? (cfg.baseUrls?.[p.id] || p.baseUrl) : (cfg.baseUrls?.[p.id] ?? '');
    setKey(k); setBaseUrl(b);
    setVision(cfg.models?.[p.id]?.vision ?? ''); setReasoning(cfg.models?.[p.id]?.reasoning ?? '');
    // 本机 Ollama：选中后自动连接本机并拉取模型列表（baseUrl / key 已自动填好）
    if (local) void fetchModels(p, k, b);
  };

  // 打开向导时如果之前选的就是 Ollama，也自动连接一次
  useEffect(() => {
    if (initLocal) void fetchModels(provider, key || LOCAL_KEY, baseUrl || provider.baseUrl);
  }, []);

  const testAndEnter = async () => {
    const k = key.trim() || (provider.noKey ? LOCAL_KEY : '');
    if (!k) { setMsg({ kind: 'bad', text: '请先粘贴这家厂商的 API Key。' }); return; }
    const v = vision.trim(), rm = (reasoning || vision).trim();
    if (!rm) { setMsg({ kind: 'bad', text: '请填写推理模型名（可先点“拉取模型列表”）。' }); return; }
    const b = baseUrl.trim() || provider.baseUrl;
    setBusy('test'); setMsg(null);
    const r = await probeText(provider, k, rm, b || undefined);
    setBusy('');
    if (!r.ok) { setMsg({ kind: 'bad', text: errText(r.error) }); return; }
    onSave({
      onboarded: true, mode: 'byok', providerId: provider.id, apiKey: k,
      baseUrl: b, visionModel: v, reasoningModel: rm,
      keys: { ...(cfg.keys ?? {}), [provider.id]: k },
      models: { ...(cfg.models ?? {}), [provider.id]: { vision: v || rm, reasoning: rm } },
      baseUrls: { ...(cfg.baseUrls ?? {}), [provider.id]: b },
    });
    setMsg({ kind: 'ok', text: `连接成功（${r.ms} ms）。` });
    onDone();
  };

  return (
    <div class="onboard">
      <div class="onboard-card">
        <div class="onboard-head">
          <div>
            <h1>先选一个 AI 厂商</h1>
            <p class="sub">这个 HTML 文件没有服务器：你选哪家，题目就直接发给哪家；Key 只存在你这台设备的浏览器里。</p>
          </div>
          <button class="text-btn" onClick={onSkip}>先逛逛（稍后再配）</button>
        </div>

        <button class="free-card" onClick={() => { onSave({ onboarded: true, mode: 'freeQuota' }); onDone(); }}>
          <div class="free-icon" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12v9H4v-9M2 7h20v5H2zM12 3v18M12 7c-2.5 0-4-1.5-4-3s3-1 4 3zM12 7c2.5 0 4-1.5 4-3s-3-1-4 3z" /></svg>
          </div>
          <div class="free-text">
            <b>免费额度厂商 <span class="mini-tag">不用填任何东西</span></b>
            <p>点这里直接进入首页。真正解题时，从有免费额度的厂商里随机选一家：谁能连通、能用，就用谁；连不上自动换下一家。</p>
          </div>
          <span class="go">进入首页 →</span>
        </button>

        <div class="or-line"><span>或者，选一家厂商填自己的 Key（推荐领它的官方免费额度）</span></div>

        <div class="provider-grid">
          {visibleProviders.map(p => (
            <button key={p.id} class={`prov-card ${selected === p.id ? 'on' : ''}`} onClick={() => selectProvider(p)}>
              <b>{p.displayName}</b>
            </button>
          ))}
        </div>

        <div class="card key-card">
          <div class="card-head">
            <h3>{provider.displayName}</h3>
            {!provider.noKey && <button class="text-btn" onClick={() => setShowGuide(v => !v)}>{showGuide ? '收起引导' : '我没有 Key，怎么免费领？'}</button>}
          </div>
          {provider.noKey && (
            <p class="fine">Ollama 运行在你这台电脑上：不需要 API Key，Base URL 已自动填好；选中后会自动连接本机并拉取模型列表，真正识别/讲解前会先把模型预载进 GPU。若提示连不上，请先启动 Ollama，并给 Ollama 设置环境变量 OLLAMA_ORIGINS=*（放行直接打开的 HTML 页面）后重启 Ollama，再点「重新连接本机」。</p>
          )}
          {!provider.noKey && showGuide && (
            <div class="guide">
              <b>三步领免费 Key（约 3 分钟）</b>
              <ol>
                <li>打开官方控制台{provider.consoleUrl ? <>：<a href={provider.consoleUrl} target="_blank" rel="noopener noreferrer">{provider.consoleUrl}</a></> : '（见厂商官网）'}，注册并登录。</li>
                <li>按控制台提示开通模型服务 / 领取新用户免费额度，在「API Key」页面创建一个 Key 并复制。</li>
                <li>回到这里粘贴 Key → 点「拉取模型列表」→ 点「测试连接并进入」。</li>
              </ol>
              <p class="fine">有没有免费额度、哪个模型免费、模型叫什么，都以控制台当日显示为准（本页面不写死，也不写死任何网络连通性结论）。</p>
              <p class="fine">安全：Key 只保存在你这台设备的浏览器里，不会发给站长（这个 HTML 没有服务器）；不想用了随时到设置里清除，也可以在厂商控制台吊销。</p>
            </div>
          )}
          <label class="lbl">API Key</label>
          <div class="key-row">
            <input class="input" type={provider.noKey ? 'text' : (showKey ? 'text' : 'password')} readOnly={!!provider.noKey} placeholder={provider.noKey ? '本机不需要 Key（已自动填好）' : '粘贴你自己的 Key'} value={key} onInput={e => setKey((e.target as HTMLInputElement).value)} autoComplete="off" spellcheck={false} />
            {!provider.noKey && <button class="text-btn tiny" onClick={() => setShowKey(v => !v)}>{showKey ? '隐藏' : '显示'}</button>}
          </div>
          <div class="grid-2">
            <div>
              <label class="lbl">Base URL（可改）</label>
              <input class="input" placeholder={provider.baseUrl || 'https://…/v1'} value={baseUrl} onInput={e => setBaseUrl((e.target as HTMLInputElement).value)} spellcheck={false} />
            </div>
            <div>
              <label class="lbl">模型（{provider.noKey ? '自动连接本机获取' : '先拉取，或手填'}）</label>
              <div class="row-gap">
                <button class="btn sm" disabled={(!key.trim() && !provider.noKey) || busy === 'models'} onClick={() => { void fetchModels(); }}>{busy === 'models' ? '连接中…' : provider.noKey ? '重新连接本机' : '拉取模型列表'}</button>
                {models.length > 0 && <span class="muted small">{models.length} 个</span>}
              </div>
            </div>
          </div>
          <div class="grid-2">
            <div>
              <label class="lbl">识图模型（识别题目）</label>
              <input class="input" list="model-list" placeholder="如 doubao-… / qwen-vl-…" value={vision} onInput={e => setVision((e.target as HTMLInputElement).value)} spellcheck={false} />
            </div>
            <div>
              <label class="lbl">推理模型（讲解）</label>
              <input class="input" list="model-list" placeholder="可同名" value={reasoning} onInput={e => setReasoning((e.target as HTMLInputElement).value)} spellcheck={false} />
            </div>
          </div>
          <datalist id="model-list">{models.map(m => <option key={m} value={m} />)}</datalist>
          <ModelPullReport pull={pull} onPick={(role, m) => { if (role === 'vision') setVision(m); else setReasoning(m); }} />
          {msg && <p class={`msg ${msg.kind}`}>{msg.text}</p>}
          <div class="row-end">
            <button class="btn primary" disabled={busy === 'test'} onClick={() => { void testAndEnter(); }}>{busy === 'test' ? '正在测试连接…' : '测试连接并进入'}</button>
          </div>
          {!provider.noKey && <p class="fine">部分厂商可能不允许浏览器直接连接（跨域）。测试连接会当场验证；连不上就换一家，不会经过任何中转服务器。</p>}
        </div>
      </div>
    </div>
  );
}

// ============================ 随缘模式补 Key（轻量卡） ============================
function KeySheet({ providerId, cfg, onClose, onSaved }: {
  providerId: string; cfg: AppConfig;
  onClose: () => void; onSaved: (providerId: string, key: string, vision: string, reasoning: string, baseUrl?: string) => void;
}) {
  const provider = PROVIDERS.find(p => p.id === providerId) ?? PROVIDERS[0];
  const [key, setKey] = useState(cfg.keys?.[providerId] ?? '');
  const [vision, setVision] = useState(cfg.models?.[providerId]?.vision ?? '');
  const [reasoning, setReasoning] = useState(cfg.models?.[providerId]?.reasoning ?? '');
  const [models, setModels] = useState<string[]>([]);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [pull, setPull] = useState<PullState | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [guide, setGuide] = useState(true);

  const fetchModels = async () => {
    if (!key.trim()) { setMsg('先粘贴 Key，再拉取模型列表。'); return; }
    setBusy('models'); setMsg(''); setPull(null);
    const r = await listModels(provider, key.trim(), cfg.baseUrls?.[providerId]);
    setBusy('');
    if (!r.ok) { setPull({ status: 'fail', text: pullErrorText(r.error) }); return; }
    setModels(r.models);
    if (!r.models.length) { setPull({ status: 'empty' }); setGuide(false); return; }
    const d = recommendModels(r.models);
    if (d.vision) setVision(v => v || d.vision);
    if (d.reasoning) setReasoning(v => v || d.reasoning);
    setPull({ status: 'ok', report: buildModelReport(r.models) });
    setGuide(false);
  };
  const save = async () => {
    if (!key.trim()) { setMsg('请先粘贴 Key。'); return; }
    if (!reasoning.trim() && !vision.trim()) { setMsg('请拉取模型列表或手填模型名。'); return; }
    setBusy('test'); setMsg('');
    const r = await probeText(provider, key.trim(), (reasoning || vision).trim(), cfg.baseUrls?.[providerId]);
    setBusy('');
    if (!r.ok) { setMsg(errText(r.error)); return; }
    onSaved(providerId, key.trim(), (vision || reasoning).trim(), (reasoning || vision).trim());
  };

  const others = cfg.freePool.filter(id => id !== providerId).map(id => PROVIDERS.find(p => p.id === id)).filter(Boolean) as ProviderDef[];

  return (
    <div class="sheet-backdrop" onClick={onClose}>
      <div class="keysheet" onClick={e => e.stopPropagation()}>
        <div class="card-head"><h3>随缘选到了：{provider.displayName}</h3><button class="text-btn" onClick={onClose}>关闭</button></div>
        <p class="muted">它需要你自己的免费 Key 才能调用（厂商规则，任何软件都绕不开）。领一次，之后随缘到它就能直接用。</p>
        {guide && (
          <div class="guide">
            <b>三步领免费 Key（约 3 分钟）</b>
            <ol>
              <li>打开官方控制台{provider.consoleUrl ? <>：<a href={provider.consoleUrl} target="_blank" rel="noopener noreferrer">{provider.consoleUrl}</a></> : '（见厂商官网）'} 注册 / 登录，按提示开通模型服务、领新用户免费额度。</li>
              <li>在「API Key」页面创建一个 Key 并复制。</li>
              <li>回到这里粘贴 → 拉取模型 → 测试并继续（会自动接着识别刚才那张图，不用重拍）。</li>
            </ol>
            <p class="fine">免费额度与可用模型以控制台当日为准。Key 只存你这台设备；不想用了在设置里清除，也可在厂商控制台删除。</p>
          </div>
        )}
        <label class="lbl">粘贴 Key</label>
        <div class="key-row">
          <input class="input" type={showKey ? 'text' : 'password'} value={key} onInput={e => setKey((e.target as HTMLInputElement).value)} placeholder="你自己的 API Key" autoComplete="off" />
          <button class="text-btn tiny" onClick={() => setShowKey(v => !v)}>{showKey ? '隐藏' : '显示'}</button>
        </div>
        <div class="row-gap">
          <button class="btn sm" disabled={busy === 'models'} onClick={() => { void fetchModels(); }}>{busy === 'models' ? '拉取中…' : '拉取模型列表'}</button>
         {!guide && <button class="text-btn tiny" onClick={() => setGuide(true)}>看领 Key 引导</button>}
        </div>
        <div class="grid-2">
          <div><label class="lbl">识图模型</label><input class="input" list="ks-models" value={vision} onInput={e => setVision((e.target as HTMLInputElement).value)} placeholder="用于识别题目" spellcheck={false} /></div>
          <div><label class="lbl">推理模型</label><input class="input" list="ks-models" value={reasoning} onInput={e => setReasoning((e.target as HTMLInputElement).value)} placeholder="用于讲解" spellcheck={false} /></div>
        </div>
        <datalist id="ks-models">{models.map(m => <option key={m} value={m} />)}</datalist>
        <ModelPullReport pull={pull} onPick={(role, m) => { if (role === 'vision') setVision(m); else setReasoning(m); }} />
        {msg && <p class="msg bad">{msg}</p>}
        <div class="row-between">
          <div class="row-gap wrap">
            {others.length > 0 && (
              <button class="btn ghost sm" onClick={() => {
                // 换一家随缘：把当前这家记为暂无 Key（不写失败），点关闭后让用户重试
                onClose();
              }} title="先关掉这张卡，再点一次「开始识别 / 开始解题」会重新随机">换一家随缘（关掉后重试）</button>
            )}
          </div>
          <button class="btn primary sm" disabled={busy === 'test'} onClick={() => { void save(); }}>{busy === 'test' ? '测试中…' : '测试并继续'}</button>
        </div>
      </div>
    </div>
  );
}

// ============================ 设置 ============================
export interface SettingsFsProps {
  state: 'off' | 'connected' | 'needs-permission';
  fileName: string; savedAt: number; supports: boolean; busy: boolean;
  onPickSave: () => void | Promise<void>; onPickOpen: () => void | Promise<void>; onReconnect: () => void | Promise<void>;
  onExport: () => void; onImport: (file: File) => void | Promise<void>; onDetach: () => void;
}

function Settings({ cfg, desktopOS, onSave, progress, onProgress, usage, onUsage, today, enrollYear, onClose, onClearedAll, fs }: {
  cfg: AppConfig; desktopOS: boolean; onSave: (p: Partial<AppConfig>) => void; progress: ProgressCfg; onProgress: (p: Partial<ProgressCfg>) => void;
  usage: UsageCfg; onUsage: (u: UsageCfg) => void; today: string; enrollYear: number; onClose: () => void; onClearedAll: () => void;
  fs: SettingsFsProps;
}) {
  const visibleProviders = PROVIDERS.filter(p => !p.desktopOnly || desktopOS);
  const [sel, setSel] = useState(() => (visibleProviders.some(p => p.id === cfg.providerId) ? cfg.providerId : 'seed'));
  const provider = PROVIDERS.find(p => p.id === sel) ?? PROVIDERS[0];
  const uiScale = Math.min(1.25, Math.max(0.85, Number(cfg.uiScale) || 1));
  const [key, setKey] = useState(cfg.mode === 'byok' ? cfg.apiKey : (cfg.keys?.[sel] ?? ''));
  const [baseUrl, setBaseUrl] = useState(cfg.mode === 'byok' ? cfg.baseUrl : (cfg.baseUrls?.[sel] ?? ''));
  const [vision, setVision] = useState(cfg.mode === 'byok' ? cfg.visionModel : (cfg.models?.[sel]?.vision ?? ''));
  const [reasoning, setReasoning] = useState(cfg.mode === 'byok' ? cfg.reasoningModel : (cfg.models?.[sel]?.reasoning ?? ''));
  const [models, setModels] = useState<string[]>([]);
  const [msg, setMsg] = useState<{ kind: 'ok' | 'bad'; text: string } | null>(null);
  const [pull, setPull] = useState<PullState | null>(null);
  const [busy, setBusy] = useState('');
  const [showKey, setShowKey] = useState(false);

  useEffect(() => { setKey(cfg.keys?.[sel] ?? (sel === cfg.providerId ? cfg.apiKey : '')); setBaseUrl(cfg.baseUrls?.[sel] ?? (sel === cfg.providerId ? cfg.baseUrl : '')); setVision(cfg.models?.[sel]?.vision ?? (sel === cfg.providerId ? cfg.visionModel : '')); setReasoning(cfg.models?.[sel]?.reasoning ?? (sel === cfg.providerId ? cfg.reasoningModel : '')); setModels([]); setPull(null); setMsg(null); }, [sel]);

  const fetchModels = async (prov: ProviderDef = provider, k: string = key.trim(), b: string = baseUrl.trim()) => {
    setBusy('models'); setMsg(null); setPull(null);
    const r = await listModels(prov, k || (prov.noKey ? LOCAL_KEY : ''), b || undefined); setBusy('');
    if (!r.ok) { setPull({ status: 'fail', text: pullErrorText(r.error, !!prov.noKey) }); return; }
    setModels(r.models);
    if (!r.models.length) { setPull({ status: 'empty' }); return; }
    const d = recommendModels(r.models);
    setVision(v => v || d.vision);
    setReasoning(v => v || d.reasoning);
    setPull({ status: 'ok', report: buildModelReport(r.models) });
  };

  // 本机 Ollama：切到它（或打开设置时它就是当前厂商）→ 自动填好 Key / Base URL 并连接本机拉取模型
  useEffect(() => {
    const p = PROVIDERS.find(x => x.id === sel);
    if (!p?.noKey) return;
    const k = cfg.keys?.[sel] || LOCAL_KEY;
    const b = cfg.baseUrls?.[sel] || p.baseUrl;
    setKey(k); setBaseUrl(b);
    void fetchModels(p, k, b);
  }, [sel]);

  const saveByok = (patch: Partial<AppConfig> = {}) => {
    const k = key.trim() || (provider.noKey ? LOCAL_KEY : '');
    const b = baseUrl.trim() || provider.baseUrl;
    const next: Partial<AppConfig> = {
      mode: 'byok', providerId: sel, apiKey: k, baseUrl: b, visionModel: vision, reasoningModel: reasoning,
      keys: { ...(cfg.keys ?? {}), [sel]: k },
      models: { ...(cfg.models ?? {}), [sel]: { vision, reasoning: reasoning || vision } },
      baseUrls: { ...(cfg.baseUrls ?? {}), [sel]: b },
      ...patch,
    };
    onSave(next);
  };

  const fmtTokens = (n: number) => n >= 10000 ? `${(n / 10000).toFixed(1)} 万` : String(n);

  return (
    <div class="sheet-backdrop" onClick={onClose}>
      <aside class="sheet settings" onClick={e => e.stopPropagation()}>
        <div class="sheet-head"><h3>设置</h3><button class="text-btn" onClick={onClose}>关闭</button></div>

        <section class="set-sec">
          <h4>界面大小</h4>
          <div class="seg seg-ui" role="group" aria-label="界面大小">
            {[{ v: 0.9, label: '小 90%' }, { v: 1, label: '标准 100%' }, { v: 1.1, label: '大 110%' }, { v: 1.2, label: '特大 120%' }].map(o => (
              <button key={o.v} data-ui-scale={o.v} class={`seg-btn ${Math.abs(uiScale - o.v) < 0.001 ? 'on' : ''}`} onClick={() => onSave({ uiScale: o.v })}>{o.label}</button>
            ))}
          </div>
          <p class="fine">当前 {Math.round(uiScale * 100)}%。题目、图、推导和按钮会一起按比例放大/缩小；立即生效并记在这台设备上。手机觉得字小可选「大」，觉得挤可选「标准 / 小」。</p>
        </section>

        <section class="set-sec">
          <h4>运行模式</h4>
          <div class="seg">
            <button class={`seg-btn ${cfg.mode === 'freeQuota' ? 'on' : ''}`} onClick={() => onSave({ mode: 'freeQuota' })}>免费额度 · 随缘</button>
            <button class={`seg-btn ${cfg.mode === 'byok' ? 'on' : ''}`} onClick={() => onSave({ mode: 'byok' })}>自选厂商 · 自己的 Key</button>
          </div>
          {cfg.mode === 'freeQuota' && (
            <p class="fine">解题时从免费额度厂商池里随机选一家：当前池 {cfg.freePool.map(id => PROVIDERS.find(p => p.id === id)?.displayName ?? id).join('、')}。上次能用：{cfg.lastGoodProvider ? PROVIDERS.find(p => p.id === cfg.lastGoodProvider)?.displayName ?? cfg.lastGoodProvider : '还没有'}。{cfg.lastGoodProvider && <button class="text-btn tiny" onClick={() => { onSave({ lastGoodProvider: undefined, activeProviderHint: undefined } as Partial<AppConfig>); setMsg({ kind: 'ok', text: '已清除“上次能用”，下次会重新随机。' }); }}>换一家随缘</button>}</p>
          )}
        </section>

        <section class="set-sec" data-fs="1">
          <h4>本机数据文件（自动保存 Key 与历史）</h4>
          <p class="fine">浏览器本地存档换浏览器、换一份 HTML 或清理缓存后可能丢。选一个电脑上的 JSON 文件后，填好的 API Key / 模型和做过的题会自动写进这个文件，下次打开同一个 HTML 自动读回。打开已有数据文件或导入备份时会与本机合并：本机之前填好的 Key/模型、做过的题（历史记录）都会保留，历史按时间合并去重（最多 50 条），不会覆盖丢失。文件里的 Key 是明文，请只放在自己的电脑上；勾了「仅本次会话保存 Key」时不会把 Key 写进文件。</p>
          {fs.state === 'connected' && <p class="msg ok" data-fs-status="connected">已连接：{fs.fileName}{fs.busy ? ' · 保存中…' : ' · 自动保存中'}{fs.savedAt ? `（最近写入 ${new Date(fs.savedAt).toLocaleTimeString()}）` : ''}</p>}
          {fs.state === 'needs-permission' && <p class="msg bad" data-fs-status="needs-permission">已记住数据文件 {fs.fileName}，但浏览器需要你点一下「重新授权并读取」才能继续读写。</p>}
          {fs.state === 'off' && <p class="muted small" data-fs-status="off">当前未连接数据文件（仅使用浏览器本地存档）。</p>}
          <div class="row-gap wrap">
            {fs.supports && <button class="btn sm" data-fs-act="save" disabled={fs.busy} onClick={() => { void fs.onPickSave(); }}>新建 / 选择数据文件</button>}
            {fs.supports && <button class="btn sm" data-fs-act="open" disabled={fs.busy} onClick={() => { void fs.onPickOpen(); }}>打开已有数据文件</button>}
            {fs.supports && fs.state === 'needs-permission' && <button class="btn primary sm" data-fs-act="reauth" onClick={() => { void fs.onReconnect(); }}>重新授权并读取</button>}
            <button class="btn ghost sm" data-fs-act="export" onClick={fs.onExport}>导出备份 JSON</button>
            <label class="btn ghost sm" style={{ cursor: 'pointer' }}>导入备份 JSON<input type="file" data-fs-act="import" accept="application/json,.json" style={{ display: 'none' }} onChange={e => { const inp = e.target as HTMLInputElement; const f = inp.files?.[0]; if (f) { void fs.onImport(f); inp.value = ''; } }} /></label>
            {fs.supports && fs.state !== 'off' && <button class="text-btn tiny" data-fs-act="detach" onClick={fs.onDetach}>断开数据文件</button>}
          </div>
          {!fs.supports && <p class="fine">当前浏览器不支持直接读写电脑上的文件（例如手机浏览器、Safari、Firefox）：可以用「导出备份 JSON」保存 Key 与历史记录，下次用「导入备份 JSON」恢复；浏览器本地存档仍会自动保存。</p>}
          {fs.supports && <p class="fine">桌面 Chrome / Edge：首次点「新建 / 选择数据文件」后在系统保存框里选位置（文件会保存到电脑上）；之后每次改动 Key、模型或做完一道题都会自动写入；下次打开同一个 HTML 时自动读回，必要时点一下「重新授权并读取」即可。</p>}
        </section>

        <section class="set-sec">
          <h4>厂商与 Key</h4>
          <label class="lbl">厂商</label>
          <select class="input" value={sel} onChange={e => setSel((e.target as HTMLSelectElement).value)}>
            {visibleProviders.map(p => <option key={p.id} value={p.id}>{p.displayName}</option>)}
          </select>
          <div class="row-gap wrap">
            {provider.consoleUrl && <a class="text-btn tiny" href={provider.consoleUrl} target="_blank" rel="noopener noreferrer">去官方控制台领免费 Key ↗</a>}
          </div>
          {provider.noKey && <p class="fine">Ollama 运行在你这台电脑上：不需要 API Key，Base URL 已自动填好并已连接本机拉取模型；识别/讲解前会先把模型预载进 GPU。若提示连不上，请先启动 Ollama，并设置环境变量 OLLAMA_ORIGINS=* 后重启 Ollama，再点「重新连接本机」。</p>}
          <label class="lbl">API Key（{provider.noKey ? '本机不需要' : cfg.mode === 'freeQuota' ? '随缘到这家时使用' : '当前厂商'}）</label>
          <div class="key-row">
            <input class="input" type={provider.noKey ? 'text' : (showKey ? 'text' : 'password')} readOnly={!!provider.noKey} value={key} onInput={e => setKey((e.target as HTMLInputElement).value)} placeholder={provider.noKey ? '本机不需要 Key' : '粘贴你自己的 Key'} autoComplete="off" spellcheck={false} />
            {!provider.noKey && <button class="text-btn tiny" onClick={() => setShowKey(v => !v)}>{showKey ? '隐藏' : '显示'}</button>}
          </div>
          <label class="lbl">Base URL</label>
          <input class="input" value={baseUrl} onInput={e => setBaseUrl((e.target as HTMLInputElement).value)} placeholder={provider.baseUrl || 'https://…/v1'} spellcheck={false} />
          <div class="row-gap wrap">
            <button class="btn sm" disabled={(!key.trim() && !provider.noKey) || busy === 'models'} onClick={() => { void fetchModels(); }}>{busy === 'models' ? '连接中…' : provider.noKey ? '重新连接本机' : '拉取模型列表'}</button>
            <button class="btn sm" disabled={(!key.trim() && !provider.noKey) || busy === 'test'} onClick={async () => {
              setBusy('test'); setMsg(null);
              const r = await probeText(provider, key.trim() || LOCAL_KEY, (reasoning || vision).trim(), baseUrl.trim() || undefined); setBusy('');
              if (!r.ok) { setMsg({ kind: 'bad', text: errText(r.error) }); return; }
              setMsg({ kind: 'ok', text: `连接成功（${r.ms} ms）。` });
            }}>{busy === 'test' ? '测试中…' : '测试连接'}</button>
          </div>
          <div class="grid-2">
            <div><label class="lbl">识图模型</label><input class="input" list="set-models" value={vision} onInput={e => setVision((e.target as HTMLInputElement).value)} spellcheck={false} /></div>
            <div><label class="lbl">推理模型</label><input class="input" list="set-models" value={reasoning} onInput={e => setReasoning((e.target as HTMLInputElement).value)} spellcheck={false} /></div>
          </div>
          <datalist id="set-models">{models.map(m => <option key={m} value={m} />)}</datalist>
          <ModelPullReport pull={pull} onPick={(role, m) => { if (role === 'vision') setVision(m); else setReasoning(m); }} />
          {msg && <p class={`msg ${msg.kind}`}>{msg.text}</p>}
          <div class="row-gap wrap">
            <button class="btn primary sm" onClick={() => { saveByok(); setMsg({ kind: 'ok', text: '已保存到这台设备。' }); }}>保存</button>
            <button class="btn ghost sm" onClick={() => { setKey(''); setVision(''); setReasoning(''); onSave({ apiKey: sel === cfg.providerId ? '' : cfg.apiKey, keys: { ...(cfg.keys ?? {}), [sel]: '' }, models: { ...(cfg.models ?? {}), [sel]: { vision: '', reasoning: '' } } }); setMsg({ kind: 'ok', text: '已清除这家的 Key 与模型。' }); }}>清除这家的 Key</button>
          </div>
          <label class="check-row"><input type="checkbox" checked={cfg.sessionOnly} onChange={e => onSave({ sessionOnly: (e.target as HTMLInputElement).checked })} /><span>仅本次会话保存 Key（关掉标签页就丢，公共电脑推荐）</span></label>
        </section>

        <section class="set-sec">
          <h4>工程数据（默认隐藏）</h4>
          <label class="check-row"><input type="checkbox" data-eng="1" checked={!!cfg.engineering} onChange={e => onSave({ engineering: (e.target as HTMLInputElement).checked })} /><span>在解题页显示工程数据：每一步的 Markdown 原文、@check 复算、校验结果、用到的知识点与已学范围</span></label>
          <p class="fine">关着的时候，解题页只保留题目、图、推导和翻页，不出现复算、校验、知识点、日期等工程数据和反馈。打开后，每一步下面会多出可查看的 Markdown 原文与检查细节；下面「学习进度与日期」「本机用量」也属于工程/调试数据。</p>
        </section>

        <section class="set-sec">
          <h4>学习进度与日期</h4>
          <p class="muted small">按日期自动判断你已学范围：今天 {today}（{getGradeInfo(new Date(today + 'T12:00:00'), enrollYear).label}），允许 {allowedKnowledge(today, enrollYear).length} 条知识。</p>
          <div class="grid-2">
            <div><label class="lbl">入学年份</label><input class="input" type="number" value={progress.enrollYear} onInput={e => onProgress({ enrollYear: Number((e.target as HTMLInputElement).value) || 2020 })} /></div>
            <div><label class="lbl">模拟日期（开发者，留空=今天）</label><input class="input" type="date" value={progress.dateOverride} onInput={e => onProgress({ dateOverride: (e.target as HTMLInputElement).value })} /></div>
          </div>
          <p class="fine">例如把模拟日期改到 2026-12-21：双角平分线模型可用；余角补角（12-23 才开放）仍不可用。到期未校对的条目不开放。</p>
          <details class="kb-list">
            <summary>查看当前已开放的知识（{allowedKnowledge(today, enrollYear).length} 条）</summary>
            <ul>{allowedKnowledge(today, enrollYear).map(k => <li key={k.id}><b>{k.name}</b><small>{k.id} · {learnedDate(k, enrollYear)} 起</small></li>)}</ul>
          </details>
        </section>

        <section class="set-sec">
          <h4>本机用量（仅这台设备可见）</h4>
          <p class="muted small">累计调用 {usage.calls} 次 · 输入约 {fmtTokens(usage.input)} tokens · 输出约 {fmtTokens(usage.output)} tokens。按厂商公开价估算约 ¥{((usage.input * 0.000002) + (usage.output * 0.000008)).toFixed(3)}（粗估，以厂商账单为准）。</p>
          {Object.keys(usage.byProvider).length > 0 && (
            <ul class="usage-list">
              {Object.entries(usage.byProvider).map(([id, u]) => <li key={id}><span>{PROVIDERS.find(p => p.id === id)?.displayName ?? id}</span><small>{u.calls} 次 · {fmtTokens(u.input)} / {fmtTokens(u.output)} tokens</small></li>)}
            </ul>
          )}
          <button class="text-btn tiny" onClick={() => { const z: UsageCfg = { input: 0, output: 0, calls: 0, byProvider: {} }; localStorage.setItem('mathagent.usage.v1', JSON.stringify(z)); onUsage(z); }}>清零用量统计</button>
        </section>

        <section class="set-sec">
          <h4>数据</h4>
          <p class="fine">这个工具是一个 HTML 文件：没有服务器，没有账号，没有邀请码。照片只在你和所选 AI 厂商之间传输。历史与设置只存在本机。</p>
          <div class="row-gap wrap">
            <button class="btn ghost sm danger" onClick={() => {
              if (!confirm('清除这台设备上的 Key、设置、历史与用量？此操作不可恢复。')) return;
              try { localStorage.clear(); sessionStorage.clear(); } catch { /* */ }
              location.reload();
            }}>清除全部本机数据</button>
            <button class="btn ghost sm" onClick={() => { onSave({ onboarded: false }); onClose(); onClearedAll(); }}>重新看首次向导</button>
          </div>
        </section>
      </aside>
    </div>
  );
}
