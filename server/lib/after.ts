import { AsyncLocalStorage } from 'node:async_hooks';

const pending = new AsyncLocalStorage<Promise<unknown>[]>();

/**
 * Runs follow-up work (analytics, live-sync pings, push) right away without blocking the handler.
 * The HTTP adapter waits for these before replying, because Cloud Run may pause CPU once a
 * response is sent and the work would otherwise be lost.
 */
export function after(task: () => Promise<unknown> | unknown) {
  const p = Promise.resolve()
    .then(task)
    .catch((err) => console.error('background task failed', err));
  pending.getStore()?.push(p);
}

/** Runs fn with a fresh task list and waits (up to timeoutMs) for its background tasks. */
export async function withAfter<T>(fn: () => Promise<T>, timeoutMs = 5000): Promise<T> {
  const tasks: Promise<unknown>[] = [];
  return pending.run(tasks, async () => {
    const result = await fn();
    await Promise.race([Promise.allSettled(tasks), new Promise((r) => setTimeout(r, timeoutMs))]);
    return result;
  });
}
