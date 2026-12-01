'use client';
import { Activity as ActivityIcon, Download, Eye, FilePlus, FileX, KeyRound, Link2, LogIn, LogOut, MessageSquare, NotebookPen, RotateCcw, Settings, ShieldAlert, UserX } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { call } from '@/client/api';
import { useI18n } from '@/client/i18n';
import { useRoom } from '../Room';
import { Empty, Spinner, formatBytes, useTimeAgo } from '../ui';

interface Ev {
  id: number;
  at: string;
  type: string;
  actor: string | null;
  file_id: string | null;
  device: string | null;
  os: string | null;
  browser: string | null;
  country: string | null;
  city: string | null;
  bytes: number | null;
  meta: Record<string, unknown> | null;
}

const ICONS: Record<string, ReactNode> = {
  room_create: <KeyRound size={14} />,
  room_open: <LogIn size={14} />,
  room_join: <LogIn size={14} />,
  room_leave: <LogOut size={14} />,
  room_update: <Settings size={14} />,
  link_create: <Link2 size={14} />,
  link_revoke: <Link2 size={14} />,
  device_remove: <UserX size={14} />,
  file_upload: <FilePlus size={14} />,
  file_download: <Download size={14} />,
  file_delete: <FileX size={14} />,
  file_restore: <RotateCcw size={14} />,
  snippet_save: <NotebookPen size={14} />,
  snippet_delete: <NotebookPen size={14} />,
  snippet_reveal: <Eye size={14} />,
  message_send: <MessageSquare size={14} />,
  report: <ShieldAlert size={14} />,
};

const TEXT: Record<string, string> = {
  room_create: 'created the chest',
  room_open: 'opened the chest',
  room_join: 'joined the chest',
  room_leave: 'left',
  room_update: 'changed chest settings',
  link_create: 'created a share link or PIN',
  link_revoke: 'revoked a link',
  device_remove: 'removed a device',
  file_upload: 'uploaded {file}',
  file_download: 'downloaded {file}',
  file_delete: 'deleted {file}',
  file_restore: 'restored {file}',
  snippet_save: 'saved a note',
  snippet_delete: 'deleted a note',
  snippet_reveal: 'read a secret note',
  message_send: 'sent a message',
  report: 'reported this chest',
  account_save: 'saved the chest to their account',
};

export default function Activity() {
  const { t } = useI18n();
  const ago = useTimeAgo();
  const { files, trash, changes } = useRoom();
  const [events, setEvents] = useState<Ev[] | null>(null);

  useEffect(() => {
    call<{ events: Ev[] }>('/api/room/activity')
      .then((r) => setEvents(r.events))
      .catch(() => setEvents([]));
  }, [changes]);

  const names = new Map([...files, ...trash].map((f) => [f.id, f.displayName.split('/').pop()!]));

  if (!events) return <Spinner />;
  if (!events.length) return <Empty icon={<ActivityIcon size={28} />} title={t('No activity yet.')} />;

  return (
    <div>
      <p className="mb-3 text-xs text-slate-400">{t('Who did what in this chest, and from which device. Only people in the chest can see this.')}</p>
      <ol className="flex flex-col">
        {events
          .filter((e) => e.type !== 'visit')
          .map((e) => {
            const file = e.file_id ? (names.get(e.file_id) ?? t('a file')) : '';
            const where = [e.os && e.browser ? `${e.os} · ${e.browser}` : e.device, e.city, e.country].filter(Boolean).join(', ');
            return (
              <li key={e.id} className="flex gap-3 border-l border-white/10 py-2 pl-4">
                <span className="-ml-[25px] mt-0.5 flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full bg-slate-800 text-teal-300 ring-4 ring-slate-900">
                  {ICONS[e.type] ?? <ActivityIcon size={12} />}
                </span>
                <div className="min-w-0">
                  <p className="text-sm text-slate-200">
                    <span className="font-mono text-white">{e.actor || t('Someone')}</span>{' '}
                    {t(TEXT[e.type] ?? e.type, { file })}
                    {e.meta?.preview ? ` (${t('preview')})` : ''}
                    {e.bytes ? <span className="text-slate-500"> · {formatBytes(e.bytes)}</span> : null}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500">
                    {ago(e.at)}
                    {where && ` · ${where}`}
                  </p>
                </div>
              </li>
            );
          })}
      </ol>
    </div>
  );
}
