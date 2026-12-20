// 平台判断：只有电脑（Windows / Linux / macOS）才显示「Ollama（本机模型）」选项。
// 手机 / 平板（Android、iOS/iPadOS、鸿蒙）不显示；ChromeOS 也不显示。

export interface PlatformProbe {
  userAgent?: string;
  platform?: string;
  userAgentData?: { platform?: string };
  maxTouchPoints?: number;
}

export function isDesktopOS(nav?: PlatformProbe | null): boolean {
  const n: PlatformProbe | null = nav === undefined
    ? (typeof navigator !== 'undefined' ? (navigator as unknown as PlatformProbe) : null)
    : nav;
  if (!n) return false;
  const ua = n.userAgent ?? '';
  const uaDataPlat = n.userAgentData?.platform ?? '';
  const plat = n.platform ?? '';
  const touch = n.maxTouchPoints ?? 0;
  // 手机 / 平板（含 iPadOS 桌面版 UA：MacIntel + 多点触控）
  if (/android|iphone|ipad|ipod|mobile|harmonyos/i.test(ua)) return false;
  if (/android|ios|ipad|iphone/i.test(uaDataPlat) || /android|ios/i.test(plat)) return false;
  if (/mac/i.test(plat) && touch > 1) return false;
  if (/mac/i.test(uaDataPlat) && touch > 1) return false;
  // ChromeOS 不算 Windows/Linux/macOS
  if (/cros/i.test(plat) || /cros/i.test(uaDataPlat) || /CrOS/i.test(ua)) return false;
  if (/win/i.test(uaDataPlat) || /mac/i.test(uaDataPlat) || /linux/i.test(uaDataPlat)) return true;
  if (/win/i.test(plat) || /mac/i.test(plat) || /linux/i.test(plat) || /x11/i.test(plat)) return true;
  return /Windows NT|Macintosh|Mac OS X|X11|Linux/i.test(ua);
}
