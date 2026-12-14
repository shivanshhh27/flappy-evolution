/**
 * Offline queue for finished runs. The server is the source of truth: a run is only
 * kept here until the API accepts it. Submissions are idempotent per session id, so
 * a retry after a lost response can never double-reward.
 */
import { api, ApiError } from './api';
import type { SubmitResponse } from './types';

export interface SubmitBody {
  sessionId: string;
  flaps: number[];
  endFrame: number;
  clientEnd: 'death' | 'finish' | 'quit';
  clientScore: number;
  clientCoins: number;
}

export interface PendingRun {
  userId: string;
  body: SubmitBody;
  savedAt: number;
  mode: string;
  score: number;
}

const KEY = 'fe.pendingRuns';

function read(): PendingRun[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

function write(list: PendingRun[]) {
  localStorage.setItem(KEY, JSON.stringify(list.slice(-50)));
}

export const runQueue = {
  list: (userId?: string) => read().filter((p) => !userId || p.userId === userId),
  add(p: PendingRun) {
    write([...read().filter((x) => x.body.sessionId !== p.body.sessionId), p]);
  },
  remove(sessionId: string) {
    write(read().filter((x) => x.body.sessionId !== sessionId));
  },
  /** Re-attach runs recorded by a guest that has since been merged into an account. */
  reassign(fromUser: string, toUser: string) {
    write(read().map((p) => (p.userId === fromUser ? { ...p, userId: toUser } : p)));
  },
  async flush(userId: string): Promise<{ sent: SubmitResponse[]; dropped: PendingRun[] }> {
    const sent: SubmitResponse[] = [];
    const dropped: PendingRun[] = [];
    for (const p of read().filter((x) => x.userId === userId)) {
      try {
        const r = await api.post<SubmitResponse>('/api/runs/submit', p.body, { retries: 1 });
        sent.push(r);
        runQueue.remove(p.body.sessionId);
      } catch (e) {
        if (e instanceof ApiError && !e.retryable && e.status !== 401) {
          dropped.push(p);
          runQueue.remove(p.body.sessionId);
        } else break; // still offline - try again later
      }
    }
    return { sent, dropped };
  },
};

export async function submitWithRetry(body: SubmitBody): Promise<SubmitResponse> {
  return api.post<SubmitResponse>('/api/runs/submit', body, { retries: 3 });
}
