import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let client: SupabaseClient | null = null;

/** Server-side Supabase client using the secret key. Never import from client components. */
export function db() {
  if (client) return client;
  // Trim: pasted dashboard values often carry a stray space or newline.
  const url = process.env.SUPABASE_URL?.trim();
  // SUPABASE_SERVICE_ROLE_KEY is the name v1 used; either works.
  const key = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)?.trim();
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SECRET_KEY must be set');
  client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  return client;
}

/** Throws on a Supabase error so callers can't silently ignore it. */
export function must<T>(res: { data: T; error: { message: string } | null }): T {
  if (res.error) throw new Error(`Database error: ${res.error.message}`);
  return res.data;
}
