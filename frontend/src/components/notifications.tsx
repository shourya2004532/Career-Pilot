import { Bell } from 'lucide-react';
import { Popover } from 'radix-ui';
import { useNavigate } from 'react-router';
import { api } from '@/api/client';
import { useAction, useGet } from '@/api/hooks';
import type { Notification } from '@/api/types';
import { cn, timeAgo } from '@/lib/utils';
import { Button } from './ui/button';

export function Notifications() {
  const navigate = useNavigate();
  const { data } = useGet<{ items: Notification[]; unread: number }>('/notifications', { refetchInterval: 60_000 });
  const read = useAction((id: string) => api.post(`/notifications/${id}/read`), { refresh: ['notifications'], quiet: true });
  const readAll = useAction(() => api.post('/notifications/read-all'), { refresh: ['notifications'] });
  const unread = data?.unread ?? 0;
  return (
    <Popover.Root>
      <Popover.Trigger className="relative grid size-10 place-items-center rounded-md hover:bg-white/10" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}>
        <Bell className="size-5" />
        {unread > 0 && <span className="figure absolute top-0.5 right-0 min-w-5 rounded-full bg-buff px-1 text-center text-xs leading-5 font-semibold text-buff-foreground">{unread > 99 ? '99+' : unread}</span>}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content align="end" sideOffset={6} collisionPadding={8} className="z-50 max-h-[70dvh] w-[min(24rem,calc(100vw-1rem))] overflow-y-auto rounded-lg border bg-surface text-foreground shadow-xl">
          <div className="flex items-center justify-between border-b px-4 py-2">
            <h2 className="text-base">Notifications</h2>
            {unread > 0 && <Button variant="ghost" size="sm" onClick={() => readAll.mutate(undefined)}>Mark all as read</Button>}
          </div>
          {data?.items.length ? (
            <ul>
              {data.items.map((n) => (
                <li key={n.id} className="border-b last:border-0">
                  <Popover.Close asChild>
                    <button type="button" className={cn('block w-full px-4 py-3 text-left hover:bg-muted', !n.readAt && 'bg-info-soft/60')} onClick={() => { if (!n.readAt) read.mutate(n.id); if (n.link) void navigate(n.link); }}>
                      <span className={cn('block', !n.readAt && 'font-semibold')}>{n.title}</span>
                      {n.body && <span className="line-clamp-2 text-sm text-muted-foreground">{n.body}</span>}
                      <span className="text-sm text-muted-foreground">{timeAgo(n.createdAt)}</span>
                    </button>
                  </Popover.Close>
                </li>
              ))}
            </ul>
          ) : <p className="px-4 py-6 text-muted-foreground">Nothing yet. Matches, replies and reminders appear here.</p>}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
