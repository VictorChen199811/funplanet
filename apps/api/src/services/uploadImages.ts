import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { access, readFile, rename, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { count, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { db } from '../db/client.js';
import { events } from '../db/schema.js';
import { env } from '../env.js';

/** 只有這些上傳檔有縮圖；尺寸由檔名前綴決定，不接受任意大小 */
const THUMBNAIL_NAME = /^(avatar|team|cover)-[A-Za-z0-9_-]+\.(?:png|jpg|webp)$/;

// 縮圖可隨時重建，放暫存目錄，不占 1 GB 的持久磁碟
let thumbnailDir: string | undefined;
const ready = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
let queue: Promise<unknown> = Promise.resolve();

async function render(filename: string, kind: string): Promise<string> {
  thumbnailDir ??= mkdtempSync(path.join(os.tmpdir(), 'funplanet-thumbs-'));
  const target = path.join(thumbnailDir, `${filename}.webp`);
  const partial = `${target}.${randomUUID()}.tmp`;
  const image = sharp(path.join(env.uploadDir, filename), { limitInputPixels: 50_000_000, autoOrient: true });
  // 頭像以 object-fit: cover 裁切，短邊要夠；封面完整顯示，限制長邊
  const resized = kind === 'cover'
    ? image.resize(480, 480, { fit: 'inside', withoutEnlargement: true })
    : image.resize(256, 256, { fit: 'outside', withoutEnlargement: true });
  await resized.webp({ quality: 78 }).toFile(partial);
  await rename(partial, target);
  ready.set(filename, target);
  return target;
}

/** 回傳縮圖檔路徑；不支援的檔名或原檔不存在時回 null，無法縮圖時丟出錯誤 */
export async function thumbnailFile(filename: string): Promise<string | null> {
  const kind = THUMBNAIL_NAME.exec(filename)?.[1];
  if (!kind) return null;
  try {
    await access(path.join(env.uploadDir, filename));
  } catch {
    return null;
  }
  const existing = ready.get(filename);
  if (existing) {
    const alive = await access(existing).then(() => true, () => false);
    if (alive) return existing;
    ready.delete(filename);
  }
  let job = pending.get(filename);
  if (!job) {
    // 一次只縮一張，避免部署後同時縮圖吃光 512 MB 記憶體
    job = queue.then(() => render(filename, kind)).finally(() => pending.delete(filename));
    queue = job.catch(() => {});
    pending.set(filename, job);
  }
  return job;
}

let coverLock: Promise<unknown> = Promise.resolve();
function withCoverLock<T>(work: () => Promise<T>): Promise<T> {
  const run = coverLock.then(work);
  coverLock = run.catch(() => {});
  return run;
}

async function removeUnusedCover(filename: string | null): Promise<void> {
  if (!filename) return;
  const [row] = await db.select({ n: count() }).from(events).where(eq(events.coverPath, filename));
  if (row!.n === 0) await unlink(path.join(env.uploadDir, filename)).catch(() => {});
}

/** 設定或移除封面。檔名用內容雜湊，同一張圖多場共用；沒有任何賽事使用時才刪檔 */
export function setEventCover(eventId: number, upload: { path: string; filename: string } | null): Promise<void> {
  return withCoverLock(async () => {
    const [event] = await db.select({ coverPath: events.coverPath }).from(events).where(eq(events.id, eventId));
    let filename: string | null = null;
    if (upload) {
      const hash = createHash('sha256').update(await readFile(upload.path)).digest('hex').slice(0, 32);
      filename = `cover-${hash}${path.extname(upload.filename)}`;
      await rename(upload.path, path.join(env.uploadDir, filename));
    }
    await db.update(events).set({ coverPath: filename }).where(eq(events.id, eventId));
    if (event?.coverPath !== filename) await removeUnusedCover(event?.coverPath ?? null);
  });
}
