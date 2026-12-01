'use client';
import { Clock, Dices, KeyRound, Laptop, Lock, LogIn, LogOut, MonitorSmartphone, Plus, ShieldCheck, Sparkles, Trash2, Zap } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import type { Session } from '@supabase/supabase-js';
import { ApiError, call } from '@/client/api';
import { newSalt } from '@/client/e2e';
import { useI18n } from '@/client/i18n';
import type { SharedItems } from '@/client/pwa';
import { forgetRecent, loadRecent, pref, type StoredSession } from '@/client/store';
import { accountsEnabled, supabase } from '@/client/supabase';
import type { EnterPayload } from '@/client/types';
import { codeStrength, generateCode } from '@shared/codes';
import type { EnterExtras } from './App';
import { Spinner, useTimeAgo, useUi } from './ui';

type Mode = 'open' | 'create' | 'pin';
type OnEnter = (p: EnterPayload, extras?: EnterExtras) => Promise<void>;

export default function Home({ onEnter, shared }: { onEnter: OnEnter; shared: SharedItems | null }) {
  const { t } = useI18n();
  const [mode, setMode] = useState<Mode>('open');
  const [publicMode, setPublicMode] = useState(false);

  useEffect(() => setPublicMode(pref.get('public') === '1'), []);
  const togglePublic = (v: boolean) => {
    setPublicMode(v);
    pref.set('public', v ? '1' : '0');
  };

  const tabs: { id: Mode; label: string; icon: React.ReactNode }[] = [
    { id: 'open', label: t('Open'), icon: <KeyRound size={15} /> },
    { id: 'create', label: t('Create'), icon: <Plus size={15} /> },
    { id: 'pin', label: t('PIN'), icon: <Dices size={15} /> },
  ];

  return (
    <div className="mx-auto grid max-w-5xl gap-6 lg:grid-cols-[1.1fr_1fr] lg:gap-x-10 lg:gap-y-8">
      <section className="lg:pt-6">
        <p className="chip mb-4 border-teal-500/30 bg-teal-500/10 text-teal-300">
          <Sparkles size={12} /> {t('No account. No cables. No install.')}
        </p>
        <h1 className="font-pixel text-3xl leading-tight text-white sm:text-5xl">{t('Your stuff, on every device.')}</h1>
        <p className="mt-4 max-w-lg text-[15px] leading-relaxed text-slate-300">
          {t('Drop files and text into a chest on one device, then open the same chest anywhere with its code, a PIN or a QR scan.')}
        </p>
      </section>

      <section className="flex flex-col gap-5 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        {shared && (
          <div className="panel rounded-lg border-teal-500/40 p-3 font-mono text-xs text-teal-200" role="status">
            {t('{n} shared item(s) are waiting. Open or create a chest to drop them in.', {
              n: shared.files.length + (shared.text ? 1 : 0),
            })}
          </div>
        )}
        <div className="panel rounded-xl">
          <div role="tablist" className="flex border-b border-white/5 px-2">
            {tabs.map((tab) => (
              <button key={tab.id} role="tab" aria-selected={mode === tab.id} className="tab" onClick={() => setMode(tab.id)}>
                {tab.icon}
                {tab.label}
              </button>
            ))}
          </div>
          <div className="p-5">
            {mode === 'open' && <OpenForm onEnter={onEnter} publicMode={publicMode} />}
            {mode === 'create' && <CreateForm onEnter={onEnter} publicMode={publicMode} />}
            {mode === 'pin' && <PinForm onEnter={onEnter} publicMode={publicMode} />}
            <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-md border border-white/5 bg-black/20 p-3">
              <input type="checkbox" className="mt-0.5 h-4 w-4 accent-teal-500" checked={publicMode} onChange={(e) => togglePublic(e.target.checked)} />
              <span>
                <span className="block font-mono text-[13px] text-white">{t('Public computer mode')}</span>
                <span className="text-xs text-slate-400">
                  {t('Nothing is saved on this device, you’re signed out after 5 idle minutes, and closing the tab wipes the session.')}
                </span>
              </span>
            </label>
          </div>
        </div>
        {!publicMode && <Recent onEnter={onEnter} />}
        {!publicMode && <MyChests onEnter={onEnter} />}
      </section>

      <section className="lg:col-start-1">
        <ul className="grid gap-3 sm:grid-cols-2">
          {[
            [<MonitorSmartphone key="a" size={18} />, t('Phone to any PC'), t('Scan a QR code or type a 6-digit PIN.')],
            [<Laptop key="b" size={18} />, t('Safe on public computers'), t('Public mode forgets everything when you leave.')],
            [<Lock key="c" size={18} />, t('Optional end-to-end encryption'), t('Even the server can’t read encrypted chests.')],
            [<Zap key="d" size={18} />, t('Live on all devices'), t('New files appear instantly everywhere.')],
          ].map(([icon, title, body], i) => (
            <li key={i} className="panel flex gap-3 rounded-lg p-3.5">
              <span className="mt-0.5 text-teal-300">{icon}</span>
              <span>
                <span className="block font-mono text-[13px] text-white">{title}</span>
                <span className="text-xs text-slate-400">{body}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

function ErrorLine({ text }: { text: string }) {
  return text ? (
    <p className="rounded-md border border-red-800/60 bg-red-950/40 px-3 py-2 text-xs text-red-200" role="alert">
      {text}
    </p>
  ) : null;
}

function OpenForm({ onEnter, publicMode }: { onEnter: OnEnter; publicMode: boolean }) {
  const { t } = useI18n();
  const { busy, error, run } = useSubmit();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [needsPassword, setNeedsPassword] = useState(false);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      try {
        const p = await call<EnterPayload>('/api/rooms/open', { token: null, body: { code, password: password || undefined, publicMode } });
        await onEnter(p, { code });
      } catch (err) {
        if (err instanceof ApiError && err.data.needsPassword) setNeedsPassword(true);
        throw err;
      }
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <label className="label" htmlFor="open-code">
          {t('Chest code')}
        </label>
        <input id="open-code" className="field" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="amber-golem-river-lantern-42" value={code} onChange={(e) => setCode(e.target.value)} required />
      </div>
      {needsPassword && (
        <div>
          <label className="label" htmlFor="open-password">
            {t('Password')}
          </label>
          <input id="open-password" type="password" className="field" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} required />
        </div>
      )}
      <ErrorLine text={error} />
      <button className="btn-primary py-3" disabled={busy || !code.trim()}>
        {busy ? <Spinner /> : <KeyRound size={16} />} {t('Open chest')}
      </button>
    </form>
  );
}

function CreateForm({ onEnter, publicMode }: { onEnter: OnEnter; publicMode: boolean }) {
  const { t } = useI18n();
  const { busy, error, run } = useSubmit();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [encrypted, setEncrypted] = useState(false);
  const [ttlDays, setTtlDays] = useState(7);
  useEffect(() => setCode(generateCode()), []);

  const strength = codeStrength(code);
  const strengthColor = { weak: 'text-red-300', fair: 'text-amber-300', strong: 'text-teal-300' }[strength];

  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      const p = await call<EnterPayload>('/api/rooms/create', {
        token: null,
        body: { code, password: password || undefined, encrypted, kdfSalt: encrypted ? newSalt() : undefined, ttlDays, publicMode },
      });
      await onEnter(p, { code });
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <div>
        <label className="label" htmlFor="create-code">
          {t('Chest code')}
        </label>
        <div className="flex gap-2">
          <input id="create-code" className="field" autoComplete="off" autoCapitalize="none" spellCheck={false} value={code} onChange={(e) => setCode(e.target.value)} minLength={6} maxLength={100} required />
          <button type="button" className="icon-btn" onClick={() => setCode(generateCode())} aria-label={t('Generate a new code')} title={t('Generate a new code')}>
            <Dices size={16} />
          </button>
        </div>
        <p className={`mt-1.5 font-mono text-[11px] ${strengthColor}`}>
          {strength === 'weak'
            ? t('Weak: someone could guess this. Use the generated code or add a password.')
            : strength === 'fair'
              ? t('Fair: longer codes with numbers are safer.')
              : t('Strong code.')}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="create-password">
            {t('Password (optional)')}
          </label>
          <input id="create-password" type="password" className="field" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} minLength={4} />
        </div>
        <div>
          <label className="label" htmlFor="create-ttl">
            {t('Delete when idle for')}
          </label>
          <select id="create-ttl" className="field cursor-pointer" value={ttlDays} onChange={(e) => setTtlDays(Number(e.target.value))}>
            {[1, 3, 7, 14, 30].map((d) => (
              <option key={d} value={d}>
                {t('{n} day(s)', { n: d })}
              </option>
            ))}
          </select>
        </div>
      </div>
      <label className="flex cursor-pointer items-start gap-3">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-teal-500" checked={encrypted} onChange={(e) => setEncrypted(e.target.checked)} />
        <span>
          <span className="flex items-center gap-1.5 font-mono text-[13px] text-white">
            <ShieldCheck size={14} className="text-teal-300" /> {t('End-to-end encrypted')}
          </span>
          <span className="text-xs text-slate-400">
            {t('Files, names, notes and chat are encrypted with the code before they leave this device. If you lose the code, nobody can recover them.')}
          </span>
        </span>
      </label>
      <ErrorLine text={error} />
      <button className="btn-primary py-3" disabled={busy || code.length < 6}>
        {busy ? <Spinner /> : <Plus size={16} />} {t('Create chest')}
      </button>
    </form>
  );
}

function PinForm({ onEnter, publicMode }: { onEnter: OnEnter; publicMode: boolean }) {
  const { t } = useI18n();
  const { busy, error, run } = useSubmit();
  const [pin, setPin] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    run(async () => onEnter(await call<EnterPayload>('/api/rooms/redeem', { token: null, body: { secret: pin, publicMode } })));
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-4">
      <p className="text-sm text-slate-400">{t('On a device that already has the chest open, go to Share → Pair with PIN.')}</p>
      <div>
        <label className="label" htmlFor="pin">
          {t('6-digit PIN')}
        </label>
        <input
          id="pin"
          className="field text-center text-2xl tracking-[0.5em]"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="\d{6}"
          maxLength={6}
          value={pin}
          onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          required
        />
      </div>
      <ErrorLine text={error} />
      <button className="btn-primary py-3" disabled={busy || pin.length !== 6}>
        {busy ? <Spinner /> : <LogIn size={16} />} {t('Join chest')}
      </button>
    </form>
  );
}

function Recent({ onEnter }: { onEnter: OnEnter }) {
  const { t } = useI18n();
  const ago = useTimeAgo();
  const [items, setItems] = useState<StoredSession[]>([]);
  useEffect(() => setItems(loadRecent()), []);
  if (!items.length) return null;
  return (
    <div className="panel rounded-xl p-4">
      <h2 className="mb-3 flex items-center gap-2 font-mono text-xs tracking-wide text-slate-400 uppercase">
        <Clock size={13} /> {t('Recent on this device')}
      </h2>
      <ul className="flex flex-col gap-1.5">
        {items.map((s) => (
          <li key={s.roomId} className="slot flex items-center gap-2 rounded-md px-3 py-2">
            <button className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left" onClick={() => onEnter(s, { code: s.code, key: s.key, title: s.title })}>
              {s.encrypted && <Lock size={13} className="shrink-0 text-teal-300" />}
              <span className="truncate font-mono text-sm text-white">{s.title || s.code || s.roomId.slice(0, 8)}</span>
              <span className="ml-auto shrink-0 text-[11px] text-slate-500">{ago(s.openedAt)}</span>
            </button>
            <button
              className="icon-btn border-0 bg-transparent p-1"
              aria-label={t('Forget')}
              onClick={() => {
                forgetRecent(s.roomId);
                setItems(loadRecent());
              }}
            >
              <Trash2 size={13} />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

interface SavedChest {
  roomId: string;
  label: string;
  encrypted: boolean;
  expiresAt: string;
}

function MyChests({ onEnter }: { onEnter: OnEnter }) {
  const { t } = useI18n();
  const { toast } = useUi();
  const sb = supabase();
  const [auth, setAuth] = useState<Session | null>(null);
  const [rooms, setRooms] = useState<SavedChest[] | null>(null);

  useEffect(() => {
    if (!sb) return;
    sb.auth.getSession().then(({ data }) => setAuth(data.session));
    const { data } = sb.auth.onAuthStateChange((_e, s) => setAuth(s));
    return () => data.subscription.unsubscribe();
  }, [sb]);

  useEffect(() => {
    if (!auth) return setRooms(null);
    call<{ rooms: SavedChest[] }>('/api/account', { token: null, account: auth.access_token })
      .then((r) => setRooms(r.rooms))
      .catch((e) => toast(e.message, 'error'));
  }, [auth, toast]);

  if (!sb || !accountsEnabled()) return null;

  return (
    <div className="panel rounded-xl p-4">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="font-mono text-xs tracking-wide text-slate-400 uppercase">{t('My chests')}</h2>
        {auth ? (
          <button className="btn-ghost px-2 py-1 text-xs" onClick={() => sb.auth.signOut()}>
            <LogOut size={13} /> {t('Sign out')}
          </button>
        ) : null}
      </div>
      {!auth ? (
        <div className="flex flex-col gap-3">
          <p className="text-xs text-slate-400">{t('Optional: sign in to keep your chests across devices. Guests never need an account.')}</p>
          <button
            className="btn-ghost"
            onClick={() => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin } }).catch((e) => toast(e.message, 'error'))}
          >
            <LogIn size={15} /> {t('Sign in with Google')}
          </button>
        </div>
      ) : rooms === null ? (
        <Spinner />
      ) : rooms.length === 0 ? (
        <p className="text-xs text-slate-400">{t('No saved chests yet. Open a chest and choose “Save to my account” in Settings.')}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {rooms.map((r) => (
            <li key={r.roomId}>
              <button
                className="slot flex w-full cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-left"
                onClick={() =>
                  call<EnterPayload>('/api/account', { token: null, account: auth.access_token, body: { op: 'enter', roomId: r.roomId } })
                    .then((p) => onEnter(p, { title: r.label }))
                    .catch((e) => toast(e.message, 'error'))
                }
              >
                {r.encrypted && <Lock size={13} className="text-teal-300" />}
                <span className="truncate font-mono text-sm text-white">{r.label || r.roomId.slice(0, 8)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
