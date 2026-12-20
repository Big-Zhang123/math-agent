import type { AppConfig, ProviderDef } from '../contracts';
import { probeText } from './client';

export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    // 均匀随机（拒绝采样避免模偏差）
    const limit = Math.floor(0x100000000 / (i + 1)) * (i + 1);
    const buf = new Uint32Array(1);
    let r = 0;
    do { crypto.getRandomValues(buf); r = buf[0]; } while (r >= limit);
    const j = r % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 某厂商的 Key：byok 模式下当前厂商用顶层 apiKey，其余厂商用 keys[id]；freeQuota 模式都用 keys[id]。 */
export function keyFor(cfg: AppConfig, providerId: string): string {
  if (cfg.mode === 'byok') return providerId === cfg.providerId ? cfg.apiKey : (cfg.keys?.[providerId] ?? '');
  return cfg.keys?.[providerId] ?? '';
}

export type PickResult =
  | { kind: 'provider'; providerId: string; key: string; probed: boolean }
  | { kind: 'needsKey'; providerId: string }
  | { kind: 'allFailed'; reasons: Array<{ providerId: string; reason: string }> };

function isFreshFail(cfg: AppConfig, id: string, now: number): boolean {
  const t = cfg.triedProviders?.[id];
  return !!t && t.at > 0 && now - t.at < 24 * 3600 * 1000;
}

function pickModel(cfg: AppConfig, p: ProviderDef): string {
  return cfg.models?.[p.id]?.reasoning || cfg.models?.[p.id]?.vision || p.models?.reasoning?.[0] || p.models?.vision?.[0] || '';
}

/**
 * 随缘选厂（方案 §4.4）：
 * 1) 只在 freePool 里选；有 Key 的厂商优先（洗牌随机，lastGoodProvider 排第一）：先轻量 probe，通过才用；
 * 2) 连不上/额度尽/无视觉模型 → 记入 failed，换下一家；
 * 3) 有 Key 的都不可用时，若池里还有没 Key 的厂商 → 返回 needsKey（只弹一次轻量卡，绝不在无 Key 时发请求）；
 * 4) 全池都有 Key 但都失败 → allFailed（带每家原因，供可操作文案）。
 * 24h 内失败过的厂商默认跳过（ignoreCache=true 可无视缓存重试）。
 */
export async function pickFreeProvider(
  cfg: AppConfig, providers: ProviderDef[], opts: { skip?: string[]; ignoreCache?: boolean } = {},
): Promise<PickResult> {
  const pool = cfg.freePool.filter(id => providers.some(p => p.id === id));
  const skip = new Set(opts.skip ?? []);
  const now = Date.now();
  const order = shuffle(pool).filter(id => !skip.has(id));
  const keyed = order.filter(id => !!keyFor(cfg, id));
  const keyless = order.filter(id => !keyFor(cfg, id));
  if (cfg.lastGoodProvider && keyed.includes(cfg.lastGoodProvider)) {
    keyed.splice(keyed.indexOf(cfg.lastGoodProvider), 1);
    keyed.unshift(cfg.lastGoodProvider);
  }
  const failed: Array<{ providerId: string; reason: string }> = [];
  for (const id of keyed) {
    if (!opts.ignoreCache && isFreshFail(cfg, id, now)) { failed.push({ providerId: id, reason: 'CACHED' }); continue; }
    const p = providers.find(x => x.id === id)!;
    const model = pickModel(cfg, p);
    if (!model) { failed.push({ providerId: id, reason: 'NO_MODEL' }); continue; }
    const r = await probeText(p, keyFor(cfg, id), model, cfg.baseUrls?.[id], 6000);
    if (r.ok) return { kind: 'provider', providerId: id, key: keyFor(cfg, id), probed: true };
    failed.push({ providerId: id, reason: r.error.code === 'CORS' ? 'CORS' : `${r.error.status ?? r.error.code}` });
  }
  if (keyless.length) return { kind: 'needsKey', providerId: keyless[0] };
  return { kind: 'allFailed', reasons: failed };
}
