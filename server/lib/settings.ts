import { db, must } from './db';

export const DEFAULT_SETTINGS = {
  uploads_enabled: true,
  max_file_mb: 500,
  room_quota_mb: 1024,
  default_room_ttl_days: 7,
  max_room_ttl_days: 30,
  trash_hours: 24,
  event_retention_days: 90,
  storage_quota_gb: 1,
  announcement: '',
};
export type Settings = typeof DEFAULT_SETTINGS;

let cache: { at: number; value: Settings } | null = null;

/** Admin-editable settings, cached per server instance for 30 seconds. */
export async function getSettings(fresh = false): Promise<Settings> {
  if (!fresh && cache && Date.now() - cache.at < 30_000) return cache.value;
  const rows = must(await db().from('settings').select('key, value')) as { key: string; value: unknown }[];
  const value = { ...DEFAULT_SETTINGS };
  for (const { key, value: v } of rows) {
    if (key in value && typeof v === typeof value[key as keyof Settings]) Object.assign(value, { [key]: v });
  }
  cache = { at: Date.now(), value };
  return value;
}

export function clearSettingsCache() {
  cache = null;
}
