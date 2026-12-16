import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, ApiError } from './client';
import type { Task } from './types';

/** Query keys are [first part of the path, whole path], so "jobs" refreshes every job query. */
const keyOf = (path: string) => [path.split(/[/?]/)[1] ?? '', path];

export function useGet<T>(path: string | null, opts: { refetchInterval?: number | ((data: T | undefined) => number | false); keep?: boolean } = {}) {
  const { refetchInterval } = opts;
  return useQuery({
    queryKey: keyOf(path ?? '/none'),
    queryFn: () => api.get<T>(path!),
    enabled: path !== null,
    placeholderData: opts.keep ? keepPreviousData : undefined,
    refetchInterval: typeof refetchInterval === 'function' ? (q) => refetchInterval(q.state.data) : refetchInterval,
  });
}

export const errorText = (e: unknown): string => {
  if (!(e instanceof ApiError)) return 'Something went wrong. Try again.';
  return e.fields.length ? `${e.message} ${e.fields.map((f) => `${f.path}: ${f.message}`).join('. ')}` : e.message;
};

export function useRefresh() {
  const client = useQueryClient();
  return (...roots: string[]) => Promise.all(roots.map((r) => client.invalidateQueries({ queryKey: [r] })));
}

/** A change on the server: shows the result, and refreshes what it affects. */
export function useAction<A, R>(fn: (arg: A) => Promise<R>, opts: { refresh?: string[]; success?: string | ((r: R, a: A) => string | null); onDone?: (r: R, a: A) => void; quiet?: boolean } = {}) {
  const refresh = useRefresh();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result, arg) => {
      const message = typeof opts.success === 'function' ? opts.success(result, arg) : opts.success;
      if (message) toast.success(message);
      opts.onDone?.(result, arg);
      if (opts.refresh) await refresh(...opts.refresh);
    },
    onError: (e) => { if (!opts.quiet) toast.error(errorText(e)); },
  });
}

const finished = (t: Task | undefined) => Boolean(t && (['COMPLETED', 'FAILED', 'CANCELLED'].includes(t.status) || t.waitingFor));

/** Starts background work and follows it until it ends. */
export function useBackgroundTask<A = void>(start: (arg: A) => Promise<{ taskId: string }>, opts: { refresh: string[]; done: string | ((t: Task) => string) }) {
  const [taskId, setTaskId] = useState<string | null>(null);
  const refresh = useRefresh();
  const options = useRef(opts);
  const refreshRef = useRef(refresh);
  useEffect(() => { options.current = opts; refreshRef.current = refresh; });
  const task = useGet<Task>(taskId ? `/tasks/${taskId}` : null, { refetchInterval: (t) => (finished(t) ? false : 1200) });
  const begin = useAction(start, { onDone: (r) => setTaskId(r.taskId) });

  useEffect(() => {
    const t = task.data;
    if (!taskId || !t || t.id !== taskId || !finished(t)) return;
    const { done, refresh: roots } = options.current;
    if (t.status === 'COMPLETED') toast.success(typeof done === 'function' ? done(t) : done);
    else if (t.waitingFor === 'AI_BUDGET') toast.info('The rest waits for the AI budget.');
    else if (t.status === 'FAILED') toast.error(t.lastError ?? 'The task failed.');
    // Following ends here, so the same task cannot report twice.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTaskId(null);
    void refreshRef.current(...roots, 'notifications', 'dashboard');
  }, [task.data, taskId]);

  return { start: begin.mutate, running: begin.isPending || taskId !== null, retrying: task.data?.status === 'RETRY_SCHEDULED' && !task.data.waitingFor ? task.data.lastError : null };
}
