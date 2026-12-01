// Minimal user-agent parsing: enough for "Android · Chrome" labels and analytics.

export interface DeviceInfo {
  device: 'Mobile' | 'Tablet' | 'Desktop' | 'Bot';
  os: string;
  browser: string;
  label: string;
}

const OS: [RegExp, string][] = [
  [/windows nt/i, 'Windows'],
  [/iphone|ipod/i, 'iOS'],
  [/ipad/i, 'iPadOS'],
  [/android/i, 'Android'],
  [/cros/i, 'ChromeOS'],
  [/mac os x|macintosh/i, 'macOS'],
  [/linux/i, 'Linux'],
];

const BROWSERS: [RegExp, string][] = [
  [/edg\//i, 'Edge'],
  [/opr\/|opera/i, 'Opera'],
  [/samsungbrowser/i, 'Samsung Internet'],
  [/firefox|fxios/i, 'Firefox'],
  [/chrome|crios|chromium/i, 'Chrome'],
  [/safari/i, 'Safari'],
];

export function parseUA(ua: string | null | undefined): DeviceInfo {
  const s = ua || '';
  const os = OS.find(([r]) => r.test(s))?.[1] ?? 'Other';
  const browser = BROWSERS.find(([r]) => r.test(s))?.[1] ?? 'Other';
  const device = /bot|crawl|spider|headless/i.test(s)
    ? 'Bot'
    : /ipad|tablet/i.test(s) || (/android/i.test(s) && !/mobile/i.test(s))
      ? 'Tablet'
      : /mobi|iphone|ipod/i.test(s)
        ? 'Mobile'
        : 'Desktop';
  return { device, os, browser, label: `${os} · ${browser}` };
}
