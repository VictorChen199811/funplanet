import { eq, inArray } from 'drizzle-orm';
import webpush from 'web-push';
import { db, type Executor } from '../db/client.js';
import { notifications, pushSubscriptions } from '../db/schema.js';
import { env, pushEnabled } from '../env.js';

if (pushEnabled()) {
  webpush.setVapidDetails(env.vapidSubject, env.vapidPublicKey, env.vapidPrivateKey);
}

export interface NotificationInput {
  userId: number;
  title: string;
  body: string;
  eventId: number | null;
  /** 推播點開的頁面；沒填時依 eventId 開賽事頁或我的頁 */
  url?: string;
}

/** 在交易內寫入通知；推播要等交易提交後再呼叫 sendPush */
export async function createNotifications(tx: Executor, items: NotificationInput[]) {
  if (items.length === 0) return;
  await tx.insert(notifications).values(items.map(({ userId, title, body, eventId }) => ({ userId, title, body, eventId })));
}

export async function sendPush(items: NotificationInput[]) {
  if (!pushEnabled() || items.length === 0) return;
  const userIds = [...new Set(items.map((i) => i.userId))];
  const subs = await db.select().from(pushSubscriptions).where(inArray(pushSubscriptions.userId, userIds));

  await Promise.all(
    items.flatMap((item) =>
      subs
        .filter((s) => s.userId === item.userId)
        .map(async (s) => {
          const payload = JSON.stringify({
            title: item.title,
            body: item.body,
            url: item.url ?? (item.eventId ? `/events/${item.eventId}` : '/account'),
          });
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload);
          } catch (err) {
            const status = (err as { statusCode?: number }).statusCode;
            if (status === 404 || status === 410) {
              await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id));
            } else {
              console.warn('推播失敗', status ?? err);
            }
          }
        }),
    ),
  );
}
