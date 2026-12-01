'use client';
import { Activity as ActivityIcon, Copy, Files as FilesIcon, HardDrive, Hourglass, Lock, LogOut, MessageSquare, NotebookPen, Search, Settings as SettingsIcon, Share2, ShieldAlert } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { call } from '@/client/api';
import { decryptText, encryptText, importKey } from '@/client/e2e';
import { useI18n } from '@/client/i18n';
import { createP2P } from '@/client/p2p';
import type { SharedItems } from '@/client/pwa';
import { forgetRecent, wipeDevice, type StoredSession } from '@/client/store';
import { joinRoomChannel, type RoomChannel } from '@/client/supabase';
import { compressImage, isImage } from '@/client/tools';
import { saveBlob, uploadFile, type UploadOptions } from '@/client/transfer';
import type { FileView, Message, RoomStatus, Snippet } from '@/client/types';
import { CAN } from '@shared/constants';
import Activity from './room/Activity';
import Chat from './room/Chat';
import Files from './room/Files';
import Notes from './room/Notes';
import Settings from './room/Settings';
import Share from './room/Share';
import { Progress, Spinner, formatBytes, useTimeAgo, useUi } from './ui';

export interface UploadTask {
  id: string;
  name: string;
  size: number;
  loaded: number;
  state: 'uploading' | 'done' | 'error' | 'cancelled';
  error?: string;
  offline?: boolean;
  abort: AbortController;
}

interface RoomCtxValue {
  session: StoredSession;
  status: RoomStatus;
  files: FileView[];
  trash: FileView[];
  snippets: Snippet[];
  messages: Message[];
  key: CryptoKey | null;
  query: string;
  can: { upload: boolean; read: boolean; edit: boolean; manage: boolean };
  reload: () => Promise<void>;
  encrypt: (text: string) => Promise<string>;
  upload: (files: File[], opts?: UploadOptions & { compress?: boolean }) => void;
  uploads: UploadTask[];
  clearUploads: () => void;
  sendDirect: (file: File, toSessionId: string) => Promise<void>;
  directReady: boolean;
  changes: number;
  leave: (wipe?: boolean) => Promise<void>;
}

const RoomCtx = createContext<RoomCtxValue | null>(null);
export const useRoom = () => {
  const ctx = useContext(RoomCtx);
  if (!ctx) throw new Error('useRoom outside Room');
  return ctx;
};

type Tab = 'files' | 'notes' | 'chat' | 'activity' | 'share' | 'settings';
const IDLE_MS = 5 * 60_000;

export default function Room({
  session,
  onLeave,
  shared,
  onSharedHandled,
}: {
  session: StoredSession;
  onLeave: () => void;
  shared: SharedItems | null;
  onSharedHandled: () => void;
}) {
  const { t } = useI18n();
  const { toast, confirm } = useUi();
  const ago = useTimeAgo();
  const [status, setStatus] = useState<RoomStatus | null>(null);
  const [key, setKey] = useState<CryptoKey | null>(null);
  const [view, setView] = useState<{ files: FileView[]; trash: FileView[]; snippets: Snippet[]; messages: Message[] }>({
    files: [],
    trash: [],
    snippets: [],
    messages: [],
  });
  const [tab, setTab] = useState<Tab>('files');
  const [query, setQuery] = useState('');
  const [uploads, setUploads] = useState<UploadTask[]>([]);
  const [changes, setChanges] = useState(0);
  const channel = useRef<RoomChannel | null>(null);
  const p2p = useRef<ReturnType<typeof createP2P> | null>(null);

  const reload = useCallback(async () => {
    try {
      setStatus(await call<RoomStatus>('/api/room'));
    } catch (err) {
      if ((err as { status?: number }).status === 0) return; // offline: keep showing the last state
      throw err;
    }
  }, []);

  useEffect(() => {
    if (session.key) importKey(session.key).then(setKey);
  }, [session.key]);

  useEffect(() => {
    reload().catch(() => {});
  }, [reload]);

  // Decrypt names, notes and chat whenever the data or key changes.
  useEffect(() => {
    if (!status) return;
    let cancelled = false;
    (async () => {
      const k = status.room.encrypted ? key : null;
      if (status.room.encrypted && !k) return;
      const fileView = async (f: RoomStatus['files'][number]): Promise<FileView> => {
        if (!k) return { ...f, displayName: f.name, displayMime: f.mime || 'application/octet-stream' };
        try {
          const meta = JSON.parse(await decryptText(k, f.name));
          return { ...f, displayName: meta.name, displayMime: meta.mime || 'application/octet-stream' };
        } catch {
          return { ...f, displayName: '🔒 (cannot decrypt)', displayMime: 'application/octet-stream' };
        }
      };
      const next = {
        files: await Promise.all(status.files.map(fileView)),
        trash: await Promise.all(status.trash.map(fileView)),
        snippets: k
          ? await Promise.all(status.snippets.map(async (s) => ({ ...s, title: await decryptText(k, s.title), body: s.burn ? '' : await decryptText(k, s.body) })))
          : status.snippets,
        messages: k ? await Promise.all(status.messages.map(async (m) => ({ ...m, body: await decryptText(k, m.body) }))) : status.messages,
      };
      if (!cancelled) setView(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [status, key]);

  const encrypt = useCallback(async (text: string) => (key ? encryptText(key, text) : text), [key]);

  const leave = useCallback(
    async (wipe = false) => {
      await call('/api/room/leave', { body: {} }).catch(() => {});
      channel.current?.close();
      if (wipe) wipeDevice();
      else if (session.publicMode) forgetRecent(session.roomId);
      onLeave();
    },
    [onLeave, session.publicMode, session.roomId],
  );

  // Live sync: change pings trigger a (debounced) refetch; heartbeat every 30s as a fallback.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ping = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        reload().catch(() => {});
        setChanges((c) => c + 1);
      }, 250);
    };
    channel.current = joinRoomChannel(session.roomId, ping, (msg) => p2p.current?.handle(msg));
    const beat = setInterval(ping, 30_000);
    const onVisible = () => document.visibilityState === 'visible' && ping();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', ping);
    return () => {
      clearTimeout(timer);
      clearInterval(beat);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', ping);
      channel.current?.close();
      channel.current = null;
    };
  }, [reload, session.roomId]);

  // Direct transfers (WebRTC) once we know our own session id.
  const sessionId = status?.me.sessionId;
  const myLabel = status?.me.label ?? '';
  useEffect(() => {
    if (!sessionId || !channel.current) return;
    p2p.current = createP2P(sessionId, myLabel, (msg) => channel.current?.signal(msg as unknown as Record<string, unknown>), {
      onIncoming: (meta, from) =>
        confirm({
          title: t('Incoming file'),
          body: t('{from} wants to send you “{name}” ({size}) directly. Accept?', { from, name: meta.name, size: formatBytes(meta.size) }),
          confirm: t('Accept'),
        }),
      onReceived: (blob, meta) => {
        saveBlob(blob, meta.name);
        toast(t('Received {name}', { name: meta.name }), 'success');
      },
      onProgress: () => {},
      onError: (m) => toast(t(m), 'error'),
    });
    return () => p2p.current?.closeAll();
  }, [sessionId, myLabel, confirm, t, toast]);

  // Public computer mode: leave after 5 idle minutes.
  useEffect(() => {
    if (!session.publicMode) return;
    let timer = setTimeout(() => leave(), IDLE_MS);
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        toast(t('Signed out after 5 idle minutes.'));
        leave();
      }, IDLE_MS);
    };
    const events = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const;
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [leave, session.publicMode, t, toast]);

  const upload = useCallback(
    (list: File[], opts: UploadOptions & { compress?: boolean } = {}) => {
      if (session.encrypted && !key) return toast(t('Still unlocking the chest. Try again in a moment.'), 'error');
      for (const original of list) {
        const id = crypto.randomUUID();
        const abort = new AbortController();
        const name = (original as File & { webkitRelativePath?: string }).webkitRelativePath || original.name;
        setUploads((u) => [...u, { id, name, size: original.size, loaded: 0, state: 'uploading', abort }]);
        const patch = (p: Partial<UploadTask>) => setUploads((u) => u.map((x) => (x.id === id ? { ...x, ...p } : x)));
        (async () => {
          const file = opts.compress && isImage(original) ? await compressImage(original).catch(() => original) : original;
          const fileName = file === original ? name : name.replace(/[^/]+$/, file.name);
          const goneOffline = () => patch({ offline: true });
          const backOnline = () => patch({ offline: false });
          window.addEventListener('offline', goneOffline);
          window.addEventListener('online', backOnline);
          try {
            await uploadFile(file, fileName, opts, key, (loaded) => patch({ loaded, size: file.size }), abort.signal);
            patch({ state: 'done', loaded: file.size });
            reload().catch(() => {});
          } catch (err) {
            const aborted = (err as Error).name === 'AbortError';
            patch({ state: aborted ? 'cancelled' : 'error', error: aborted ? undefined : (err as Error).message });
            if (!aborted) toast(t('Upload failed: {name}', { name: fileName }), 'error');
          } finally {
            window.removeEventListener('offline', goneOffline);
            window.removeEventListener('online', backOnline);
          }
        })();
      }
    },
    [key, reload, session.encrypted, t, toast],
  );

  // Paste files or screenshots anywhere to upload them.
  const canUpload = !!status && CAN.upload.includes(status.me.role);
  useEffect(() => {
    if (!canUpload) return;
    const onPaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('input, textarea, [contenteditable]')) return;
      const files = [...(e.clipboardData?.files ?? [])];
      if (!files.length) return;
      e.preventDefault();
      upload(files.map((f) => (f.name === 'image.png' ? new File([f], `screenshot-${Date.now()}.png`, { type: f.type }) : f)));
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [canUpload, upload]);

  // Items shared from the OS share sheet.
  useEffect(() => {
    if (!shared || !status || (session.encrypted && !key)) return;
    if (canUpload && shared.files.length) upload(shared.files);
    if (shared.text && CAN.edit.includes(status.me.role))
      encrypt(shared.text).then((body) =>
        call('/api/snippets', { body: { title: '', body } }).then(() => reload()),
      );
    onSharedHandled();
  }, [shared, status, key, canUpload, upload, encrypt, onSharedHandled, reload, session.encrypted]);

  const value = useMemo<RoomCtxValue | null>(() => {
    if (!status) return null;
    const role = status.me.role;
    return {
      session,
      status,
      ...view,
      key,
      query,
      can: { upload: CAN.upload.includes(role), read: CAN.read.includes(role), edit: CAN.edit.includes(role), manage: role === 'owner' },
      reload,
      encrypt,
      upload,
      uploads,
      clearUploads: () => setUploads((u) => u.filter((x) => x.state === 'uploading')),
      sendDirect: async (file, to) => {
        if (!p2p.current) throw new Error(t('Direct transfer needs live sync to be configured.'));
        await p2p.current.sendFile(file, to);
      },
      directReady: !!channel.current,
      changes,
      leave,
    };
  }, [status, view, key, query, reload, encrypt, upload, uploads, changes, leave, session, t]);

  if (!value || !status) {
    return (
      <div className="flex justify-center py-24 text-slate-400">
        <Spinner />
      </div>
    );
  }

  const { room, me, limits } = status;
  const uploaderOnly = me.role === 'uploader';
  const tabs: { id: Tab; label: string; icon: React.ReactNode; show: boolean }[] = [
    { id: 'files', label: uploaderOnly ? t('Drop files') : t('Files'), icon: <FilesIcon size={15} />, show: true },
    { id: 'notes', label: t('Notes'), icon: <NotebookPen size={15} />, show: value.can.read },
    { id: 'chat', label: t('Chat'), icon: <MessageSquare size={15} />, show: value.can.read },
    { id: 'activity', label: t('Activity'), icon: <ActivityIcon size={15} />, show: value.can.read },
    { id: 'share', label: t('Share & devices'), icon: <Share2 size={15} />, show: true },
    { id: 'settings', label: t('Settings'), icon: <SettingsIcon size={15} />, show: true },
  ];
  const usage = room.usageBytes / room.quotaBytes;

  return (
    <RoomCtx.Provider value={value}>
      <div className="flex flex-col gap-4">
        {limits.announcement && (
          <div className="panel rounded-lg border-amber-500/40 px-4 py-2.5 font-mono text-xs text-amber-200" role="status">
            {limits.announcement}
          </div>
        )}
        {me.publicMode && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-950/30 px-4 py-2.5">
            <p className="flex items-center gap-2 font-mono text-xs text-amber-200">
              <ShieldAlert size={14} /> {t('Public computer mode: you’ll be signed out after 5 idle minutes.')}
            </p>
            <button className="btn-danger px-3 py-1.5 text-xs" onClick={() => leave(true)}>
              {t('Wipe & leave')}
            </button>
          </div>
        )}

        <div className="panel flex flex-col gap-4 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="truncate font-pixel text-xl text-white">{session.title || (uploaderOnly ? t('File request') : t('Your chest'))}</h1>
              {room.encrypted && (
                <span className="chip border-teal-500/30 text-teal-300">
                  <Lock size={11} /> {t('Encrypted')}
                </span>
              )}
              {me.role !== 'owner' && <span className="chip">{t(roleName(me.role))}</span>}
            </div>
            {session.code && !uploaderOnly && (
              <button
                className="mt-1.5 flex max-w-full cursor-pointer items-center gap-1.5 font-mono text-sm text-teal-300 hover:text-teal-200"
                onClick={() => navigator.clipboard.writeText(session.code!).then(() => toast(t('Code copied')))}
                title={t('Copy code')}
              >
                <span className="truncate">{session.code}</span> <Copy size={13} className="shrink-0" />
              </button>
            )}
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-slate-400">
              <span className="flex items-center gap-1">
                <Hourglass size={12} /> {t('Deleted {when} if unused', { when: ago(room.expiresAt) })}
              </span>
              {!uploaderOnly && (
                <span className="flex items-center gap-1.5">
                  <HardDrive size={12} /> {formatBytes(room.usageBytes)} / {formatBytes(room.quotaBytes)}
                  <span className="inline-block w-16">
                    <Progress value={Math.min(1, usage)} label={t('Storage used')} />
                  </span>
                </span>
              )}
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {value.can.read && (
              <label className="relative">
                <span className="sr-only">{t('Search this chest')}</span>
                <Search size={14} className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-slate-500" />
                <input className="field w-40 py-2 pl-8 sm:w-52" placeholder={t('Search…')} value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
            )}
            <button className="btn-ghost" onClick={() => leave()}>
              <LogOut size={15} /> <span className="hidden sm:inline">{t('Leave')}</span>
            </button>
          </div>
        </div>

        <div className="panel rounded-xl">
          <div role="tablist" className="flex overflow-x-auto border-b border-white/5 px-2">
            {tabs
              .filter((x) => x.show)
              .map((x) => (
                <button key={x.id} role="tab" aria-selected={tab === x.id} className="tab" onClick={() => setTab(x.id)}>
                  {x.icon}
                  {x.label}
                  {x.id === 'chat' && view.messages.length > 0 && <span className="chip px-1 py-0 text-[10px]">{view.messages.length}</span>}
                </button>
              ))}
          </div>
          <div className="p-4 sm:p-5">
            {tab === 'files' && <Files />}
            {tab === 'notes' && <Notes />}
            {tab === 'chat' && <Chat />}
            {tab === 'activity' && <Activity />}
            {tab === 'share' && <Share />}
            {tab === 'settings' && <Settings />}
          </div>
        </div>
      </div>
    </RoomCtx.Provider>
  );
}

export const roleName = (role: string) =>
  ({ owner: 'Owner', editor: 'Can edit', viewer: 'View only', uploader: 'Upload only' })[role] ?? role;
