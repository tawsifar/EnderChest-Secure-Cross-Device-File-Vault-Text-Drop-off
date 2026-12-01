'use client';
// End-to-end encryption: AES-256-GCM with a key derived from the chest code (PBKDF2, 310k rounds).
// The server only ever sees ciphertext for names, notes, chat and file contents.
import { fromB64, toB64 } from '@shared/b64';
import { normalizeCode } from '@shared/codes';

const enc = new TextEncoder();
const dec = new TextDecoder();

export const newSalt = () => toB64(crypto.getRandomValues(new Uint8Array(16)));

export async function deriveKey(code: string, salt: string) {
  const base = await crypto.subtle.importKey('raw', enc.encode(normalizeCode(code)), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: fromB64(salt) as BufferSource, iterations: 310_000, hash: 'SHA-256' },
    base,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt'],
  );
}

export const exportKey = async (key: CryptoKey) => toB64(new Uint8Array(await crypto.subtle.exportKey('raw', key)));
export const importKey = (raw: string) => crypto.subtle.importKey('raw', fromB64(raw) as BufferSource, 'AES-GCM', true, ['encrypt', 'decrypt']);

/** Output layout: 12-byte IV followed by ciphertext+tag. */
export async function encryptBytes(key: CryptoKey, data: BufferSource) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
  const out = new Uint8Array(12 + ct.length);
  out.set(iv);
  out.set(ct, 12);
  return out;
}

export async function decryptBytes(key: CryptoKey, data: Uint8Array) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: data.subarray(0, 12) as BufferSource }, key, data.subarray(12) as BufferSource));
}

export const encryptText = async (key: CryptoKey, text: string) => toB64(await encryptBytes(key, enc.encode(text)));

export async function decryptText(key: CryptoKey, text: string) {
  if (!text) return '';
  try {
    return dec.decode(await decryptBytes(key, fromB64(text)));
  } catch {
    return '🔒 (cannot decrypt)';
  }
}
