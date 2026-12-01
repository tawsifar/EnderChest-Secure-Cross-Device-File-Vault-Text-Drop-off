'use client';
import { MessageSquare, Send } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { call } from '@/client/api';
import { useI18n } from '@/client/i18n';
import { LIMITS } from '@shared/constants';
import { useRoom } from '../Room';
import { Empty, Spinner, useTimeAgo, useUi } from '../ui';

export default function Chat() {
  const { t } = useI18n();
  const { toast } = useUi();
  const ago = useTimeAgo();
  const room = useRoom();
  const { messages, status, query } = room;
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  const q = query.trim().toLowerCase();
  const visible = messages.filter((m) => !q || m.body.toLowerCase().includes(q));

  useEffect(() => end.current?.scrollIntoView({ block: 'end' }), [visible.length]);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setSending(true);
    try {
      await call('/api/room/messages', { body: { body: await room.encrypt(text.trim()) } });
      setText('');
      room.reload();
    } catch (err) {
      toast((err as Error).message, 'error');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex h-[60vh] min-h-80 flex-col">
      <div className="slot flex-1 overflow-y-auto rounded-lg p-3" aria-live="polite">
        {visible.length === 0 ? (
          <Empty icon={<MessageSquare size={28} />} title={t('No messages yet.')} hint={t('Chat with everyone who has this chest open.')} />
        ) : (
          <ul className="flex flex-col gap-2">
            {visible.map((m) => {
              const mine = m.session_id === status.me.sessionId;
              return (
                <li key={m.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                  <span className="mb-0.5 font-mono text-[10px] text-slate-500">
                    {mine ? t('You') : m.author_label} · {ago(m.created_at)}
                  </span>
                  <span
                    className={`max-w-[85%] rounded-lg px-3 py-2 text-sm break-words whitespace-pre-wrap ${
                      mine ? 'bg-teal-700/60 text-white' : 'bg-white/5 text-slate-200'
                    }`}
                  >
                    {m.body}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        <div ref={end} />
      </div>
      <form onSubmit={send} className="mt-3 flex gap-2">
        <label className="sr-only" htmlFor="chat-input">
          {t('Message')}
        </label>
        <input
          id="chat-input"
          className="field"
          placeholder={t('Write a message…')}
          value={text}
          maxLength={LIMITS.messageMax}
          onChange={(e) => setText(e.target.value)}
          autoComplete="off"
        />
        <button className="btn-primary" disabled={sending || !text.trim()} aria-label={t('Send')}>
          {sending ? <Spinner /> : <Send size={15} />}
        </button>
      </form>
    </div>
  );
}
