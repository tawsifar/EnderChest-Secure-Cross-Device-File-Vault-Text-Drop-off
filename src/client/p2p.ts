'use client';
// Direct device-to-device transfer over WebRTC. Signaling rides on the room's Realtime channel.
// Nothing is stored on the server, so there is no size limit or storage cost.
// shortcut: STUN only, no TURN relay; strict NATs fail and the UI suggests a normal upload instead.

const ICE: RTCConfiguration = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] };
const CHUNK = 64 * 1024;
const HIGH_WATER = 8 * 1024 * 1024;

export interface FileMeta {
  name: string;
  size: number;
  mime: string;
}

type Signal = {
  to: string;
  from: string;
  id: string;
  type: 'offer' | 'answer' | 'ice' | 'decline';
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
  meta?: FileMeta;
  fromLabel?: string;
};

interface Hooks {
  /** Ask the user whether to accept an incoming file. */
  onIncoming: (meta: FileMeta, fromLabel: string) => Promise<boolean>;
  onReceived: (file: Blob, meta: FileMeta) => void;
  onProgress: (id: string, label: string, loaded: number, total: number) => void;
  onError: (message: string) => void;
}

export function createP2P(me: string, myLabel: string, send: (msg: Signal) => void, hooks: Hooks) {
  const peers = new Map<string, { pc: RTCPeerConnection; pending: RTCIceCandidateInit[]; onAnswer?: (sdp: RTCSessionDescriptionInit) => void; onDecline?: () => void }>();

  const makePeer = (id: string, to: string) => {
    const pc = new RTCPeerConnection(ICE);
    const entry: { pc: RTCPeerConnection; pending: RTCIceCandidateInit[]; onAnswer?: (s: RTCSessionDescriptionInit) => void; onDecline?: () => void } = {
      pc,
      pending: [],
    };
    pc.onicecandidate = (e) => e.candidate && send({ to, from: me, id, type: 'ice', candidate: e.candidate.toJSON() });
    peers.set(id, entry);
    return entry;
  };

  const close = (id: string) => {
    peers.get(id)?.pc.close();
    peers.delete(id);
  };

  async function sendFile(file: File, to: string) {
    const id = crypto.randomUUID();
    const meta = { name: file.name, size: file.size, mime: file.type || 'application/octet-stream' };
    const { pc } = makePeer(id, to);
    const entry = peers.get(id)!;
    const channel = pc.createDataChannel('file', { ordered: true });
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = 1024 * 1024;

    try {
      await pc.setLocalDescription(await pc.createOffer());
      send({ to, from: me, id, type: 'offer', sdp: pc.localDescription!.toJSON(), meta, fromLabel: myLabel });

      const answer = await new Promise<RTCSessionDescriptionInit>((resolve, reject) => {
        entry.onAnswer = resolve;
        entry.onDecline = () => reject(new Error('The other device declined the file.'));
        setTimeout(() => reject(new Error('No answer from the other device.')), 60_000);
      });
      await pc.setRemoteDescription(answer);
      for (const c of entry.pending.splice(0)) await pc.addIceCandidate(c);

      await new Promise<void>((resolve, reject) => {
        channel.onopen = () => resolve();
        setTimeout(() => reject(new Error("Couldn't connect directly. Try a normal upload instead.")), 20_000);
      });

      for (let offset = 0; offset < file.size; offset += CHUNK) {
        if (channel.bufferedAmount > HIGH_WATER)
          await new Promise<void>((r) => channel.addEventListener('bufferedamountlow', () => r(), { once: true }));
        channel.send(await file.slice(offset, offset + CHUNK).arrayBuffer());
        hooks.onProgress(id, file.name, Math.min(offset + CHUNK, file.size), file.size);
      }
      channel.send('done');
      await new Promise<void>((resolve) => {
        channel.onmessage = (e) => e.data === 'ack' && resolve();
        setTimeout(resolve, 15_000);
      });
    } finally {
      close(id);
    }
  }

  async function handle(raw: Record<string, unknown>) {
    const msg = raw as unknown as Signal;
    if (msg.to !== me) return;
    const entry = peers.get(msg.id);

    if (msg.type === 'answer' && entry?.onAnswer && msg.sdp) return entry.onAnswer(msg.sdp);
    if (msg.type === 'decline') return entry?.onDecline?.();
    if (msg.type === 'ice' && msg.candidate) {
      if (entry?.pc.remoteDescription) await entry.pc.addIceCandidate(msg.candidate).catch(() => {});
      else if (entry) entry.pending.push(msg.candidate);
      return;
    }
    if (msg.type !== 'offer' || !msg.sdp || !msg.meta) return;

    const meta = msg.meta;
    const accepted = await hooks.onIncoming(meta, msg.fromLabel || 'Another device');
    if (!accepted) return send({ to: msg.from, from: me, id: msg.id, type: 'decline' });

    const { pc, pending } = peers.get(msg.id) ?? makePeer(msg.id, msg.from);
    pc.ondatachannel = ({ channel }) => {
      channel.binaryType = 'arraybuffer';
      const chunks: ArrayBuffer[] = [];
      let received = 0;
      channel.onmessage = (e) => {
        if (e.data === 'done') {
          channel.send('ack');
          hooks.onReceived(new Blob(chunks, { type: meta.mime }), meta);
          setTimeout(() => close(msg.id), 1000);
          return;
        }
        chunks.push(e.data);
        received += (e.data as ArrayBuffer).byteLength;
        hooks.onProgress(msg.id, meta.name, received, meta.size);
      };
    };
    try {
      await pc.setRemoteDescription(msg.sdp);
      for (const c of pending.splice(0)) await pc.addIceCandidate(c);
      await pc.setLocalDescription(await pc.createAnswer());
      send({ to: msg.from, from: me, id: msg.id, type: 'answer', sdp: pc.localDescription!.toJSON() });
    } catch {
      hooks.onError("Couldn't start the direct transfer.");
      close(msg.id);
    }
  }

  return { sendFile, handle, closeAll: () => [...peers.keys()].forEach(close) };
}
