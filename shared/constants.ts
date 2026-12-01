// Shared by browser and server. Keep this file import-free.

export const PART_SIZE = 8 * 1024 * 1024; // files are stored as 8 MiB parts
export const E2E_OVERHEAD = 28; // AES-GCM per part: 12-byte IV + 16-byte tag
export const BUCKET = 'chest';

export type Role = 'owner' | 'editor' | 'viewer' | 'uploader';
export const ROLES: Role[] = ['owner', 'editor', 'viewer', 'uploader'];

export const CAN = {
  upload: ['owner', 'editor', 'uploader'] as Role[],
  read: ['owner', 'editor', 'viewer'] as Role[],
  edit: ['owner', 'editor'] as Role[],
  manage: ['owner'] as Role[],
};

export const LIMITS = {
  codeMin: 6,
  codeMax: 100,
  snippetMax: 200_000,
  messageMax: 2_000,
  labelMax: 40,
  filesPerRoom: 2_000,
};

export const SESSION_DAYS = 30;
export const PUBLIC_SESSION_HOURS = 2;
export const PIN_MINUTES = 10;

export function partCount(size: number) {
  return Math.max(1, Math.ceil(size / PART_SIZE));
}

/** Bytes actually stored for a file of `size` bytes. */
export function storedSize(size: number, encrypted: boolean) {
  return size + (encrypted ? partCount(size) * E2E_OVERHEAD : 0);
}

/**
 * Max stored length of user text. Encrypted chests store base64 ciphertext: up to 3 UTF-8 bytes
 * per character (e.g. Bangla) times 4/3 for base64, plus the IV/tag, so allow 4x + 64.
 */
export const storedTextMax = (chars: number, encrypted: boolean) => (encrypted ? chars * 4 + 64 : chars);
export const snippetBodyMax = (encrypted: boolean) => storedTextMax(LIMITS.snippetMax, encrypted);
