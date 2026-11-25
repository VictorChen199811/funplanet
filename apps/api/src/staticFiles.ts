import { createHash } from 'node:crypto';
import { readFileSync, type Stats } from 'node:fs';
import path from 'node:path';
import express, { type RequestHandler } from 'express';
import { env } from './env.js';
import { handle } from './http.js';
import { type ImageVariant, type ThumbnailResult, thumbnailFile } from './services/uploadImages.js';

const ART_DIRS = new Set(['title-effects', 'team-frames', 'team-ranking-bars']);

/** 網站靜態檔。ETag 用內容雜湊：部署會更新檔案時間，但內容沒變就回 304 */
export function webStatic(root: string): RequestHandler {
  const etags = new Map<string, string>();
  const contentEtag = (file: string, stat: Stats) => {
    const key = `${file}|${stat.size}|${stat.mtimeMs}`;
    let etag = etags.get(key);
    if (!etag) {
      etag = `W/"${createHash('sha256').update(readFileSync(file)).digest('base64url').slice(0, 22)}"`;
      etags.set(key, etag);
    }
    return etag;
  };
  return express.static(root, {
    index: false,
    lastModified: false,
    setHeaders(res, file, stat: Stats) {
      res.setHeader('ETag', contentEtag(file, stat));
      const top = path.relative(root, file).split(path.sep)[0]!;
      if (top === 'assets') res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      else res.setHeader('Cache-Control', `public, max-age=${ART_DIRS.has(top) ? 86400 : 3600}`);
    },
  });
}

const UPLOAD_CACHE = { maxAge: '365d', immutable: true } as const;
// 轉檔失敗或還沒轉好時送原圖，只短暫快取，之後能拿到縮圖
const SHORT_CACHE = { maxAge: '5m' } as const;
/** 轉檔超過這個時間就先送原圖，轉檔在背景繼續 */
export const thumbnailWait = { ms: 3000 };

function variantRoute(variant: ImageVariant): RequestHandler {
  return handle(async (req, res) => {
    const name = String(req.params.file);
    let file: ThumbnailResult | null | 'slow';
    try {
      const job = thumbnailFile(name, variant);
      let timer: NodeJS.Timeout | undefined;
      const slow = new Promise<'slow'>((resolve) => { timer = setTimeout(() => resolve('slow'), thumbnailWait.ms); });
      job.catch(() => {});
      file = await Promise.race([job, slow]).finally(() => clearTimeout(timer));
    } catch (err) {
      console.warn(`縮圖失敗，改送原圖：${name}`, err);
      res.sendFile(name, { root: env.uploadDir, ...SHORT_CACHE });
      return;
    }
    if (file === 'slow') {
      res.sendFile(name, { root: env.uploadDir, ...SHORT_CACHE });
      return;
    }
    if (!file) {
      res.set('cache-control', 'no-store').status(404).end();
      return;
    }
    res.sendFile(path.basename(file.file), { root: path.dirname(file.file), ...UPLOAD_CACHE });
  });
}

/** 上傳檔名不會重複使用，可長期快取 */
export function uploadsRouter(): express.Router {
  const router = express.Router();
  router.get('/thumb/:file', variantRoute('thumb'));
  router.get('/large/:file', variantRoute('large'));
  router.use(express.static(env.uploadDir, { ...UPLOAD_CACHE, fallthrough: false }));
  return router;
}
