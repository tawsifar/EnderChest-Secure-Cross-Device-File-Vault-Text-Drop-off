export interface PublicConfig {
  supabaseUrl: string | null;
  supabasePublishableKey: string | null;
  vapidPublicKey: string | null;
  accountsEnabled: boolean;
}

let current: PublicConfig = { supabaseUrl: null, supabasePublishableKey: null, vapidPublicKey: null, accountsEnabled: false };

/** Loaded once at startup from /api/config so server secrets apply without rebuilding the frontend. */
export async function loadConfig() {
  try {
    const res = await fetch('/api/config');
    if (res.ok) current = await res.json();
  } catch {}
  return current;
}

export const config = () => current;
