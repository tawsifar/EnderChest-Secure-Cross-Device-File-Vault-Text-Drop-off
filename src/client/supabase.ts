'use client';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from './config';

let client: SupabaseClient | null | undefined;

/** Browser Supabase client (publishable key): live sync channels and Google sign-in only. */
export function supabase() {
  if (client !== undefined) return client;
  const { supabaseUrl: url, supabasePublishableKey: key } = config();
  client = url && key ? createClient(url, key, { auth: { persistSession: true, detectSessionInUrl: true, flowType: 'pkce' } }) : null;
  return client;
}

/** Optional Google accounts ("My chests"); enable once the Google provider is configured in Supabase. */
export const accountsEnabled = () => config().accountsEnabled && !!supabase();

export type RoomChange = 'files' | 'snippets' | 'messages' | 'devices' | 'room' | 'revoked' | 'deleted';

export interface RoomChannel {
  signal: (payload: Record<string, unknown>) => void;
  close: () => void;
}

/** Subscribes to a room's change pings and WebRTC signaling. Returns null when Supabase isn't configured. */
export function joinRoomChannel(
  roomId: string,
  onChange: (what: RoomChange) => void,
  onSignal: (msg: Record<string, unknown>) => void,
): RoomChannel | null {
  const sb = supabase();
  if (!sb) return null;
  const channel = sb
    .channel(`room:${roomId}`, { config: { broadcast: { self: false } } })
    .on('broadcast', { event: 'change' }, ({ payload }) => onChange(payload?.what))
    .on('broadcast', { event: 'rtc' }, ({ payload }) => onSignal(payload ?? {}))
    .subscribe();
  return {
    signal: (payload) => void channel.send({ type: 'broadcast', event: 'rtc', payload }),
    close: () => void sb.removeChannel(channel),
  };
}
