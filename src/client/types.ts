import type { Role } from '@shared/constants';

export interface RoomFile {
  id: string;
  name: string;
  mime: string | null;
  size: number;
  parts: number;
  uploader_label: string | null;
  uploaded_by: string | null;
  max_downloads: number | null;
  downloads: number;
  expires_at: string | null;
  deleted_at: string | null;
  purge_at: string | null;
  created_at: string;
}

export interface Snippet {
  id: string;
  title: string;
  body: string;
  burn: boolean;
  version: number;
  author_label: string | null;
  created_at: string;
  updated_at: string;
}

export interface Message {
  id: number;
  session_id: string | null;
  author_label: string | null;
  body: string;
  created_at: string;
}

export interface Device {
  id: string;
  label: string;
  device: string | null;
  country: string | null;
  role: Role;
  public_mode: boolean;
  last_seen_at: string;
  created_at: string;
  online: boolean;
}

export interface Link {
  id: string;
  kind: 'pin' | 'link';
  role: Role;
  label: string | null;
  max_uses: number | null;
  uses: number;
  expires_at: string | null;
  created_at: string;
}

export interface RoomStatus {
  room: {
    id: string;
    encrypted: boolean;
    kdfSalt: string | null;
    ttlDays: number;
    expiresAt: string;
    createdAt: string;
    hasPassword: boolean;
    quotaBytes: number;
    usageBytes: number;
  };
  me: { sessionId: string; role: Role; label: string; publicMode: boolean };
  files: RoomFile[];
  trash: RoomFile[];
  snippets: Snippet[];
  messages: Message[];
  devices: Device[];
  links: Link[];
  limits: { uploadsEnabled: boolean; maxFileBytes: number; maxTtlDays: number; trashHours: number; announcement: string };
}

export interface EnterPayload {
  token: string;
  roomId: string;
  role: Role;
  encrypted: boolean;
  kdfSalt: string | null;
  publicMode: boolean;
}

/** File metadata after decrypting names in encrypted chests. */
export interface FileView extends RoomFile {
  displayName: string;
  displayMime: string;
}
