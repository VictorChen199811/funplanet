import { createHash, randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { access, mkdir, readFile, readdir, rename, stat, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { count, eq } from 'drizzle-orm';
import { db } from '../db/client.js';
import { events } from '../db/schema.js';
import { env } from '../env.js';
import { encodeWebp, type WebpSize } from './webpVariant.js';

export type ImageVariant = 'thumb' | 'large';

/** 每種上傳檔的縮圖尺寸由檔名前綴決定，不接受任意大小 */
const SIZES: Record<ImageVariant, Readonly<Record<string, WebpSize>>> = {
  thumb: {
    // 頭像以 object-fit: cover 裁切，短邊要夠
    avatar: { width: 256, height: 256, fit: 'outside' },
    team: { width: 256, height: 256, fit: 'outside' },
    cover: { width: 480, height: 480, fit: 'inside' },
    frame: { width: 256, height: 256, fit: 'inside' },
    title: { width: 480, height: 480, fit: 'inside' },
    bar: { width: 1000, fit: 'inside' },
    // 公告圖有文字：寬 800、高最多 1200（畫面上最高只顯示半個螢幕）
    notice: { width: 800, height: 1200, fit: 'inside' },
    poster: { width: 1080, fit: 'inside' },
    ranking: { width: 1080, fit: 'inside' },
    // 名人堂網格一格約 1/3 螢幕寬，正方形照片與外框
    hof: { width: 480, height: 480, fit: 'inside' },
    hofframe: { width: 480, height: 480, fit: 'inside' },
  },
  // 賽事頁頂端的大圖；列表仍用 480 的縮圖
  large: { cover: { width: 1080, fit: 'inside' } },
};
const UPLOAD_NAME = /^([a-z]+)-[A-Za-z0-9_-]+\.(?:png|jpg|webp|gif)$/;
/** 這些前綴可能是動圖，啟動後先在背景轉好 */
const ANIMATED_PREFIXES = new Set(['title', 'bar', 'frame', 'hofframe']);

function sizeFor(variant: ImageVariant, filename: string): WebpSize | undefined {
  const prefix = UPLOAD_NAME.exec(filename)?.[1];
  return prefix && Object.hasOwn(SIZES[variant], prefix) ? SIZES[variant][prefix] : undefined;
}

/** file 是要送出的檔案；original 代表 WebP 沒有比較小，直接送原圖 */
export interface ThumbnailResult { file: string; original: boolean }

interface Job {
  key: string;
  urgent: boolean;
  run: () => Promise<ThumbnailResult>;
  promise: Promise<ThumbnailResult>;
  settle: { resolve: (value: ThumbnailResult) => void; reject: (reason: unknown) => void };
}

// 縮圖可隨時重建，放暫存目錄，不占 1 GB 的持久磁碟
let thumbnailDir: string | undefined;
const ready = new Map<string, ThumbnailResult>();
const failed = new Set<string>();
const pending = new Map<string, Job>();
const waiting: Job[] = [];
let running = false;

// 一次只轉一張，避免同時轉檔吃光 512 MB 記憶體；使用者正在等的圖先轉，背景預熱排後面
function pump() {
  if (running) return;
  const index = Math.max(0, waiting.findIndex((job) => job.urgent));
  const [job] = waiting.splice(index, 1);
  if (!job) return;
  running = true;
  job.run().then(job.settle.resolve, job.settle.reject).finally(() => {
    pending.delete(job.key);
    running = false;
    pump();
  });
}

async function render(variant: ImageVariant, filename: string, size: WebpSize): Promise<ThumbnailResult> {
  const key = `${variant}/${filename}`;
  const source = path.join(env.uploadDir, filename);
  try {
    thumbnailDir ??= mkdtempSync(path.join(os.tmpdir(), 'funplanet-thumbs-'));
    const { data, animated } = await encodeWebp(source, size, ANIMATED_PREFIXES.has(filename.split('-')[0]!) ? 75 : 78);
    const { size: originalBytes } = await stat(source);
    let result: ThumbnailResult;
    // 有些圖轉成 WebP 反而更大，這時直接送原圖
    if (data.length >= originalBytes) {
      result = { file: source, original: true };
    } else {
      const target = path.join(thumbnailDir, variant, `${filename}.webp`);
      const partial = `${target}.${randomUUID()}.tmp`;
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(partial, data);
      await rename(partial, target);
      result = { file: target, original: false };
    }
    if (animated) console.log(`已轉換動圖 ${key}：${originalBytes} → ${result.original ? '保留原圖' : data.length}`);
    ready.set(key, result);
    return result;
  } catch (error) {
    // 壞檔或太大的圖之後都直接送原圖，不再重試
    failed.add(key);
    throw error;
  }
}

function schedule(variant: ImageVariant, filename: string, size: WebpSize, urgent: boolean): Promise<ThumbnailResult> {
  const key = `${variant}/${filename}`;
  const existing = pending.get(key);
  if (existing) {
    if (urgent) existing.urgent = true;
    return existing.promise;
  }
  let settle!: Job['settle'];
  const promise = new Promise<ThumbnailResult>((resolve, reject) => { settle = { resolve, reject }; });
  const job: Job = { key, urgent, run: () => render(variant, filename, size), promise, settle };
  pending.set(key, job);
  waiting.push(job);
  pump();
  return promise;
}

/**
 * 回傳縮圖檔；不支援的檔名或原檔不存在時回 null，無法縮圖時丟出錯誤。
 * 給了 waitMs 時，需要轉檔且超過這個時間就回 'slow'，轉檔在背景繼續；已轉好的圖不受影響。
 */
export async function thumbnailFile(filename: string, variant: ImageVariant = 'thumb', waitMs?: number): Promise<ThumbnailResult | null | 'slow'> {
  const size = sizeFor(variant, filename);
  if (!size) return null;
  try {
    await access(path.join(env.uploadDir, filename));
  } catch {
    return null;
  }
  const key = `${variant}/${filename}`;
  if (failed.has(key)) throw new Error(`先前無法轉換 ${key}`);
  const existing = ready.get(key);
  if (existing) {
    const alive = await access(existing.file).then(() => true, () => false);
    if (alive) return existing;
    ready.delete(key);
  }
  const job = schedule(variant, filename, size, true);
  if (waitMs === undefined) return job;
  job.catch(() => {});
  let timer: NodeJS.Timeout | undefined;
  const slow = new Promise<'slow'>((resolve) => { timer = setTimeout(() => resolve('slow'), waitMs); });
  return Promise.race([job, slow]).finally(() => clearTimeout(timer));
}

/** 啟動後在背景把既有的稱號、姓名條、頭像框圖轉好，第一位訪客就不必等 */
export async function prewarmAnimatedUploads(): Promise<number> {
  const names = await readdir(env.uploadDir).catch(() => [] as string[]);
  const targets = names.filter((name) => ANIMATED_PREFIXES.has(UPLOAD_NAME.exec(name)?.[1] ?? '') && !ready.has(`thumb/${name}`));
  await Promise.all(targets.map((name) => schedule('thumb', name, sizeFor('thumb', name)!, false).catch(() => {})));
  return targets.length;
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
