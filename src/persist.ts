// 本机数据文件（跨平台持久化）：
// - 桌面 Chromium（Windows / macOS / Linux 的 Chrome / Edge）：用 File System Access API 让用户选一个 JSON 文件，
//   把「已填好的 Key / Base URL / 模型」与「做过的题（历史记录）」自动写进电脑上的这个文件；下次打开同一个 HTML 时自动读回。
//   文件句柄存在 IndexedDB 里，重启浏览器后如果权限需要重新确认，界面会给「重新授权并读取」按钮（必须在用户点击里请求权限）。
// - 手机浏览器 / Safari / Firefox 等不支持直接写文件的：保留浏览器 localStorage 自动存档，并提供「导出备份 JSON / 导入备份 JSON」。
import type { AppConfig } from './contracts';
import type { HistoryItem } from './store';

export interface DataPayload {
  app: 'math-agent';
  version: 1;
  savedAt: string;
  cfg: Partial<AppConfig>;
  history: HistoryItem[];
}

/** 生成要写入数据文件的内容。勾了「仅本次会话保存 Key」时不把 Key 写进文件。 */
export function buildDataPayload(cfg: AppConfig, history: HistoryItem[]): DataPayload {
  const cfgOut: Partial<AppConfig> = { ...cfg };
  if (cfg.sessionOnly) {
    delete cfgOut.apiKey;
    cfgOut.keys = {};
    cfgOut.sessionOnly = true;
  }
  return {
    app: 'math-agent',
    version: 1,
    savedAt: new Date().toISOString(),
    cfg: cfgOut,
    history: Array.isArray(history) ? history.slice(0, 50) : [],
  };
}

/** 解析数据文件 / 备份文件；兼容只有 cfg 或 history 的宽松格式。 */
export function parseDataPayload(text: string): DataPayload | null {
  let obj: any;
  try { obj = JSON.parse(text); } catch { return null; }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const cfg = obj.cfg && typeof obj.cfg === 'object' && !Array.isArray(obj.cfg) ? obj.cfg : {};
  const history = Array.isArray(obj.history) ? obj.history.filter((h: any) => h && typeof h === 'object') : [];
  if (obj.app && obj.app !== 'math-agent' && !('cfg' in obj) && !('history' in obj)) return null;
  if (!('cfg' in obj) && !('history' in obj) && !('keys' in obj) && !('providerId' in obj)) return null;
  return {
    app: 'math-agent', version: 1,
    savedAt: typeof obj.savedAt === 'string' ? obj.savedAt : '',
    cfg, history: history.slice(0, 50),
  };
}

// ---------------- File System Access API（桌面 Chromium） ----------------
type AnyFileHandle = FileSystemFileHandle & {
  queryPermission?: (o: { mode: string }) => Promise<PermissionState>;
  requestPermission?: (o: { mode: string }) => Promise<PermissionState>;
  createWritable?: () => Promise<{ write: (s: string) => Promise<void>; close: () => Promise<void>; abort?: () => Promise<void> }>;
};

export function supportsFileSystemAccess(): boolean {
  return typeof window !== 'undefined'
    && typeof (window as any).showSaveFilePicker === 'function'
    && typeof (window as any).showOpenFilePicker === 'function';
}

const DB_NAME = 'mathagent-fs';
const STORE = 'handles';
const HANDLE_KEY = 'dataFile';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error('IndexedDB 不可用')); return; }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB 打开失败'));
  });
}

export async function getStoredHandle(): Promise<AnyFileHandle | null> {
  try {
    const db = await openDb();
    return await new Promise((resolve) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).get(HANDLE_KEY);
      req.onsuccess = () => resolve((req.result as AnyFileHandle) ?? null);
      req.onerror = () => resolve(null);
    });
  } catch { return null; }
}

export async function setStoredHandle(handle: AnyFileHandle | null): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE, 'readwrite');
      if (handle) tx.objectStore(STORE).put(handle, HANDLE_KEY); else tx.objectStore(STORE).delete(HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch { /* 忽略：浏览器不支持或隐私模式 */ }
}

const PICKER_TYPES = [{ description: 'Math Agent 数据（JSON）', accept: { 'application/json': ['.json'] } }];

export async function pickSaveDataFile(): Promise<AnyFileHandle> {
  const h = await (window as any).showSaveFilePicker({ suggestedName: 'math-agent-data.json', types: PICKER_TYPES });
  await setStoredHandle(h);
  return h as AnyFileHandle;
}

export async function pickOpenDataFile(): Promise<AnyFileHandle> {
  const arr = await (window as any).showOpenFilePicker({ multiple: false, types: PICKER_TYPES });
  const h = arr?.[0] as AnyFileHandle;
  if (!h) throw new Error('没有选择文件');
  await setStoredHandle(h);
  return h;
}

/** 只查询权限（不会弹窗）；用于自动保存前的检查。 */
export async function queryWritePermission(handle: AnyFileHandle): Promise<PermissionState> {
  try {
    if (!handle.queryPermission) return 'granted';
    return await handle.queryPermission({ mode: 'readwrite' });
  } catch { return 'denied'; }
}

/** 请求读写权限（必须在用户点击等手势里调用）。 */
export async function ensureWritePermission(handle: AnyFileHandle): Promise<boolean> {
  try {
    let p = await queryWritePermission(handle);
    if (p === 'granted') return true;
    if (handle.requestPermission) p = await handle.requestPermission({ mode: 'readwrite' });
    return p === 'granted';
  } catch { return false; }
}

export async function readHandleText(handle: AnyFileHandle): Promise<string> {
  const f = await handle.getFile();
  return f.text();
}

export async function writeHandleText(handle: AnyFileHandle, text: string): Promise<boolean> {
  if (!handle.createWritable) return false;
  const ok = await queryWritePermission(handle);
  if (ok !== 'granted') return false;
  const w = await handle.createWritable();
  try { await w.write(text); await w.close(); return true; }
  catch (e) { try { await w.abort?.(); } catch { /* ignore */ } throw e; }
}

// ---------------- 所有平台通用：下载 / 导入备份 JSON ----------------
export function downloadBackup(payload: DataPayload): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  a.href = url; a.download = `math-agent-data-${stamp}.json`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export async function readBackupFile(file: File): Promise<string> {
  return file.text();
}
