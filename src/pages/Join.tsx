'use client';
import { useEffect, useState } from 'react';
import { call } from '@/client/api';
import { pref, saveSession } from '@/client/store';
import type { EnterPayload } from '@/client/types';
import { ChestLogo, Spinner } from '@/components/ui';

/** Redeems a share/QR link. The token and key arrive in the #fragment, so they never hit server logs. */
export default function Join() {
  const [error, setError] = useState('');

  useEffect(() => {
    const params = new URLSearchParams(location.hash.slice(1));
    const token = params.get('t');
    const key = params.get('k') || undefined;
    history.replaceState(null, '', '/join'); // drop the secret from the address bar and history
    if (!token) return setError('This link is incomplete.');
    const publicMode = pref.get('public') === '1';
    call<EnterPayload>('/api/rooms/redeem', { token: null, body: { secret: token, publicMode } })
      .then((p) => {
        if (p.encrypted && !key) throw new Error('This encrypted chest link is missing its key.');
        saveSession({ ...p, key, openedAt: Date.now() });
        location.replace('/');
      })
      .catch((e) => setError(e.message));
  }, []);

  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <div className="panel flex max-w-sm flex-col items-center gap-4 rounded-xl p-8 text-center">
        <ChestLogo size={48} />
        {error ? (
          <>
            <p className="font-mono text-sm text-red-200" role="alert">
              {error}
            </p>
            <a href="/" className="btn-primary">
              Go to EnderChest
            </a>
          </>
        ) : (
          <p className="flex items-center gap-2 font-mono text-sm text-slate-300">
            <Spinner /> Opening the chest…
          </p>
        )}
      </div>
    </main>
  );
}
