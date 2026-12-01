'use client';
import { Copy, LogOut, Dices, Link2, MonitorSmartphone, Pencil, QrCode, Trash2, UserX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { call } from '@/client/api';
import { useI18n } from '@/client/i18n';
import type { Role } from '@shared/constants';
import { roleName, useRoom } from '../Room';
import { Spinner, useTimeAgo, useUi } from '../ui';

/** Builds a join URL. The token and encryption key live in the #fragment, which never reaches the server. */
function joinUrl(token: string, key?: string) {
  return `${location.origin}/join#t=${token}${key ? `&k=${key}` : ''}`;
}

export default function Share() {
  const { t } = useI18n();
  const room = useRoom();
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      {room.can.manage && <QrJoin />}
      {room.can.manage && <PinPair />}
      {room.can.manage && <ShareLinks />}
      <Devices />
      {!room.can.manage && (
        <p className="text-sm text-slate-400 lg:col-span-2">{t('Only the chest owner can create links and PINs.')}</p>
      )}
    </div>
  );
}

function Card({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="slot flex flex-col gap-3 rounded-lg p-4">
      <h2 className="flex items-center gap-2 font-mono text-sm text-white">
        <span className="text-teal-300">{icon}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function QrJoin() {
  const { t } = useI18n();
  const { toast } = useUi();
  const { session } = useRoom();
  const [svg, setSvg] = useState('');
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);

  const make = async () => {
    setBusy(true);
    try {
      const { token } = await call<{ token: string }>('/api/room/links', {
        body: { kind: 'link', role: 'owner', maxUses: 1, expiresHours: 1, label: 'QR join' },
      });
      const link = joinUrl(token, session.key);
      const QR = await import('qrcode');
      setSvg(await QR.toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0b0f17', light: '#ffffff' } }));
      setUrl(link);
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card title={t('Scan to join')} icon={<QrCode size={16} />}>
      <p className="text-xs text-slate-400">{t('Show this on one device and scan it with your phone camera. The code works once and expires in an hour.')}</p>
      {svg ? (
        <div className="flex flex-col items-center gap-3">
          <div className="w-52 rounded-lg bg-white p-2" dangerouslySetInnerHTML={{ __html: svg }} role="img" aria-label={t('QR code to join this chest')} />
          <div className="flex gap-2">
            <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={() => navigator.clipboard.writeText(url).then(() => toast(t('Link copied')))}>
              <Copy size={13} /> {t('Copy link')}
            </button>
            <button className="btn-ghost px-2.5 py-1.5 text-xs" onClick={make}>
              {t('New code')}
            </button>
          </div>
        </div>
      ) : (
        <button className="btn-primary self-start" onClick={make} disabled={busy}>
          {busy ? <Spinner /> : <QrCode size={15} />} {t('Show QR code')}
        </button>
      )}
    </Card>
  );
}

function PinPair() {
  const { t } = useI18n();
  const { toast } = useUi();
  const { status } = useRoom();
  const [pin, setPin] = useState<{ value: string; until: number } | null>(null);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    if (!pin) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [pin]);

  const left = pin ? Math.max(0, pin.until - now) : 0;
  const make = async () => {
    try {
      const r = await call<{ pin: string; expiresInMinutes: number }>('/api/room/links', { body: { kind: 'pin' } });
      setPin({ value: r.pin, until: Date.now() + r.expiresInMinutes * 60_000 });
      setNow(Date.now());
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  return (
    <Card title={t('Pair with PIN')} icon={<Dices size={16} />}>
      <p className="text-xs text-slate-400">{t('On the other device, open EnderChest, choose PIN and type these 6 digits. One use, 10 minutes.')}</p>
      {status.room.encrypted ? (
        <p className="text-xs text-amber-300">{t('PINs can’t carry the encryption key. Use the QR code or a link for encrypted chests.')}</p>
      ) : pin && left > 0 ? (
        <div className="flex items-center gap-4">
          <span className="font-mono text-3xl tracking-[0.3em] text-white" aria-live="polite">
            {pin.value.slice(0, 3)} {pin.value.slice(3)}
          </span>
          <span className="font-mono text-xs text-slate-400">
            {Math.floor(left / 60000)}:{String(Math.floor((left % 60000) / 1000)).padStart(2, '0')}
          </span>
        </div>
      ) : (
        <button className="btn-primary self-start" onClick={make}>
          <Dices size={15} /> {t('Get a PIN')}
        </button>
      )}
    </Card>
  );
}

function ShareLinks() {
  const { t } = useI18n();
  const { toast } = useUi();
  const ago = useTimeAgo();
  const room = useRoom();
  const [role, setRole] = useState<Role>('viewer');
  const [hours, setHours] = useState<number | null>(168);
  const [created, setCreated] = useState<string | null>(null);

  const make = async () => {
    try {
      const { token } = await call<{ token: string }>('/api/room/links', {
        body: { kind: 'link', role, expiresHours: hours ?? undefined, label: roleName(role) },
      });
      setCreated(joinUrl(token, room.session.key));
      room.reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const revoke = async (id: string) => {
    await call('/api/room/revoke-link', { body: { id } }).catch((e) => toast(e.message, 'error'));
    room.reload();
  };

  const links = room.status.links.filter((l) => l.kind === 'link' && l.label !== 'QR join');

  return (
    <Card title={t('Share links')} icon={<Link2 size={16} />}>
      <p className="text-xs text-slate-400">
        {t('Give someone access without the code. “Upload only” makes a file-request link: they can add files but can’t see anything.')}
      </p>
      <div className="flex flex-wrap gap-2">
        <select className="field w-auto py-2 text-xs" value={role} onChange={(e) => setRole(e.target.value as Role)} aria-label={t('Access')}>
          <option value="viewer">{t('View only')}</option>
          <option value="editor">{t('Can edit')}</option>
          <option value="uploader">{t('Upload only (file request)')}</option>
          <option value="owner">{t('Full access')}</option>
        </select>
        <select className="field w-auto py-2 text-xs" value={hours ?? ''} onChange={(e) => setHours(e.target.value ? Number(e.target.value) : null)} aria-label={t('Link expiry')}>
          <option value="24">{t('Expires in 1 day')}</option>
          <option value="168">{t('Expires in 7 days')}</option>
          <option value="720">{t('Expires in 30 days')}</option>
          <option value="">{t('Never expires')}</option>
        </select>
        <button className="btn-primary py-2 text-xs" onClick={make}>
          {t('Create link')}
        </button>
      </div>
      {created && (
        <div className="rounded-md border border-teal-500/30 bg-teal-950/30 p-2.5">
          <p className="mb-1.5 font-mono text-[11px] text-teal-200">{t('Copy it now. For safety it won’t be shown again.')}</p>
          <div className="flex gap-2">
            <input readOnly className="field py-1.5 text-xs" value={created} onFocus={(e) => e.target.select()} />
            <button className="icon-btn" onClick={() => navigator.clipboard.writeText(created).then(() => toast(t('Link copied')))} aria-label={t('Copy link')}>
              <Copy size={14} />
            </button>
          </div>
        </div>
      )}
      {links.length > 0 && (
        <ul className="flex flex-col gap-1.5">
          {links.map((l) => (
            <li key={l.id} className="flex items-center gap-2 rounded-md bg-black/20 px-2.5 py-1.5 font-mono text-xs">
              <span className="text-white">{t(roleName(l.role))}</span>
              <span className="text-slate-500">
                {t('{n} use(s)', { n: l.uses })} · {l.expires_at ? t('expires {when}', { when: ago(l.expires_at) }) : t('no expiry')}
              </span>
              <button className="ml-auto text-slate-400 hover:text-red-300" onClick={() => revoke(l.id)} aria-label={t('Revoke link')}>
                <Trash2 size={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function Devices() {
  const { t } = useI18n();
  const { toast, confirm, prompt } = useUi();
  const ago = useTimeAgo();
  const room = useRoom();
  const { devices, me } = room.status;

  const act = async (body: Record<string, unknown>) => {
    try {
      await call('/api/room/devices', { body });
      room.reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    }
  };

  const rename = async () => {
    const label = await prompt({ title: t('Name this device'), confirm: t('Save'), value: me.label, placeholder: t('e.g. My phone, Lab PC 12') });
    if (label?.trim()) act({ op: 'rename', label: label.trim() });
  };

  const signOutOthers = async () => {
    if (await confirm({ title: t('Sign out all other devices?'), body: t('They will need the code, a PIN or a link to come back.'), confirm: t('Sign out others'), danger: true }))
      act({ op: 'revoke_all' });
  };

  return (
    <Card title={t('Devices ({n})', { n: devices.length })} icon={<MonitorSmartphone size={16} />}>
      <ul className="flex flex-col gap-1.5">
        {devices.map((d) => {
          const self = d.id === me.sessionId;
          return (
            <li key={d.id} className="flex items-center gap-3 rounded-md bg-black/20 px-3 py-2">
              <span className={`h-2 w-2 shrink-0 rounded-full ${d.online ? 'bg-teal-400 shadow-[0_0_8px] shadow-teal-400' : 'bg-slate-600'}`} title={d.online ? t('Online') : t('Offline')} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-mono text-sm text-white">
                  {d.label} {self && <span className="text-teal-300">({t('this device')})</span>}
                </p>
                <p className="truncate font-mono text-[11px] text-slate-500">
                  {[d.device, d.country, t(roleName(d.role)), d.public_mode && t('public mode'), d.online ? t('online') : ago(d.last_seen_at)].filter(Boolean).join(' · ')}
                </p>
              </div>
              {self ? (
                <button className="icon-btn p-1.5" onClick={rename} aria-label={t('Rename this device')}>
                  <Pencil size={13} />
                </button>
              ) : (
                room.can.manage && (
                  <button className="icon-btn p-1.5 hover:text-red-300" onClick={() => act({ op: 'revoke', id: d.id })} aria-label={t('Remove {name}', { name: d.label })} title={t('Remove device')}>
                    <UserX size={14} />
                  </button>
                )
              )}
            </li>
          );
        })}
      </ul>
      {room.can.manage && devices.length > 1 && (
        <button className="btn-danger self-start px-3 py-1.5 text-xs" onClick={signOutOthers}>
          <LogOut size={13} /> {t('Sign out all other devices')}
        </button>
      )}
    </Card>
  );
}
