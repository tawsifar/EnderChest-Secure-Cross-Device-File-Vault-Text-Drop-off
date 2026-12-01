'use client';
import { Bell, BellOff, Bookmark, Flag, Hourglass, KeyRound, LogOut, Trash2, Eraser } from 'lucide-react';
import { useEffect, useState } from 'react';
import { call } from '@/client/api';
import { useI18n } from '@/client/i18n';
import { disablePush, enablePush, pushEnabled, pushSupported } from '@/client/pwa';
import { renameRecent } from '@/client/store';
import { accountsEnabled, supabase } from '@/client/supabase';
import { useRoom } from '../Room';
import { Spinner, useUi } from '../ui';

function Row({ icon, title, hint, children }: { icon: React.ReactNode; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 border-b border-white/5 py-4 last:border-0 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex gap-3">
        <span className="mt-0.5 text-teal-300">{icon}</span>
        <div>
          <p className="font-mono text-sm text-white">{title}</p>
          {hint && <p className="max-w-md text-xs text-slate-400">{hint}</p>}
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-2">{children}</div>
    </div>
  );
}

export default function Settings() {
  const { t } = useI18n();
  const { toast, confirm, prompt } = useUi();
  const room = useRoom();
  const { status, can, session } = room;
  const [push, setPush] = useState<boolean | null>(null);
  const [signedIn, setSignedIn] = useState<string | null>(null);

  useEffect(() => {
    pushEnabled().then(setPush);
    supabase()?.auth.getSession().then(({ data }) => setSignedIn(data.session?.access_token ?? null));
  }, []);

  const run = async (fn: () => Promise<unknown>, success?: string) => {
    try {
      await fn();
      if (success) toast(success, 'success');
      room.reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const togglePush = () =>
    run(async () => {
      if (push) await disablePush();
      else await enablePush();
      setPush(await pushEnabled());
    });

  const setPassword = async () => {
    const pw = await prompt({ title: t('Set a password'), body: t('Anyone opening the chest with its code will also need this password.'), confirm: t('Save'), type: 'password' });
    if (pw === null) return;
    if (pw.length < 4) return toast(t('Use at least 4 characters.'), 'error');
    run(() => call('/api/room', { method: 'PATCH', body: { password: pw } }), t('Password set.'));
  };

  const report = async () => {
    const details = await prompt({ title: t('Report this chest'), body: t('Tell the administrator what’s wrong (malware, illegal content, abuse…).'), confirm: t('Send report'), placeholder: t('What did you find?') });
    if (details === null) return;
    run(() => call('/api/room/report', { body: { reason: 'other', details } }), t('Thanks. The administrator will review it.'));
  };

  const saveToAccount = async () => {
    if (!signedIn) return toast(t('Sign in with Google on the home screen first.'), 'error');
    const label = await prompt({ title: t('Save to my account'), confirm: t('Save'), placeholder: t('Name for this chest'), value: session.title ?? '' });
    if (label === null) return;
    renameRecent(session.roomId, label);
    run(() => call('/api/account', { account: signedIn, body: { op: 'save', label } }), t('Saved to your account.'));
  };

  const destroy = async () => {
    const ok = await confirm({
      title: t('Delete this chest?'),
      body: t('Every file, note and message is deleted for everyone, right now. This cannot be undone.'),
      confirm: t('Delete forever'),
      danger: true,
    });
    if (!ok) return;
    await run(() => call('/api/room', { method: 'DELETE' }));
    room.leave();
  };

  return (
    <div className="flex flex-col">
      {pushSupported() && (
        <Row icon={push ? <Bell size={16} /> : <BellOff size={16} />} title={t('Notifications')} hint={t('Get a notification on this device when someone adds a file.')}>
          <button className="btn-ghost" onClick={togglePush} disabled={push === null}>
            {push === null ? <Spinner /> : push ? t('Turn off') : t('Turn on')}
          </button>
        </Row>
      )}

      {can.manage && (
        <Row icon={<Hourglass size={16} />} title={t('Auto-delete')} hint={t('The chest and everything in it is deleted after this long without activity.')}>
          <select
            className="field w-auto py-2 text-xs"
            value={status.room.ttlDays}
            onChange={(e) => run(() => call('/api/room', { method: 'PATCH', body: { ttlDays: Number(e.target.value) } }), t('Saved.'))}
            aria-label={t('Auto-delete')}
          >
            {[1, 3, 7, 14, 30, 60, 90, 180, 365]
              .filter((d) => d <= status.limits.maxTtlDays || d === status.room.ttlDays)
              .map((d) => (
                <option key={d} value={d}>
                  {t('{n} day(s)', { n: d })}
                </option>
              ))}
          </select>
        </Row>
      )}

      {can.manage && (
        <Row icon={<KeyRound size={16} />} title={t('Password')} hint={status.room.hasPassword ? t('This chest needs a password as well as the code.') : t('Add a password on top of the code.')}>
          <button className="btn-ghost" onClick={setPassword}>
            {status.room.hasPassword ? t('Change') : t('Set password')}
          </button>
          {status.room.hasPassword && (
            <button className="btn-ghost" onClick={() => run(() => call('/api/room', { method: 'PATCH', body: { password: null } }), t('Password removed.'))}>
              {t('Remove')}
            </button>
          )}
        </Row>
      )}

      {can.manage && accountsEnabled() && !status.me.publicMode && (
        <Row icon={<Bookmark size={16} />} title={t('Save to my account')} hint={t('Reopen this chest from “My chests” on any device where you’re signed in.')}>
          <button className="btn-ghost" onClick={saveToAccount}>
            {t('Save')}
          </button>
        </Row>
      )}

      <Row icon={<Flag size={16} />} title={t('Report a problem')} hint={t('Found something harmful in this chest? Let the administrator know.')}>
        <button className="btn-ghost" onClick={report}>
          {t('Report')}
        </button>
      </Row>

      <Row icon={<LogOut size={16} />} title={t('Leave on this device')} hint={t('Signs this device out. The chest stays for everyone else.')}>
        <button className="btn-ghost" onClick={() => room.leave()}>
          {t('Leave')}
        </button>
        <button className="btn-ghost" onClick={() => room.leave(true)} title={t('Also forget recent chests and preferences on this device')}>
          <Eraser size={14} /> {t('Wipe this device')}
        </button>
      </Row>

      {can.manage && (
        <Row icon={<Trash2 size={16} className="text-red-300" />} title={t('Delete chest')} hint={t('Permanently delete everything for everyone.')}>
          <button className="btn-danger" onClick={destroy}>
            {t('Delete chest')}
          </button>
        </Row>
      )}
    </div>
  );
}
