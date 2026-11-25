import { createHash } from 'node:crypto';
import { readFileSync, type Stats } from 'node:fs';
import path from 'node:path';
import express, { type RequestHandler } from 'express';
import { env } from './env.js';
import { handle } from './http.js';
import { thumbnailFile } from './services/uploadImages.js';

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

/** 上傳檔名不會重複使用，可長期快取 */
export function uploadsRouter(): express.Router {
  const router = express.Router();
  router.get('/thumb/:file', handle(async (req, res) => {
    const name = String(req.params.file);
    let file: string | null;
    try {
      file = await thumbnailFile(name);
    } catch (err) {
      console.warn(`縮圖失敗，改送原圖：${name}`, err);
      res.sendFile(name, { root: env.uploadDir, maxAge: '5m' });
      return;
    }
    if (!file) {
      res.set('cache-control', 'no-store').status(404).end();
      return;
    }
    res.sendFile(path.basename(file), { root: path.dirname(file), ...UPLOAD_CACHE });
  }));
  router.use(express.static(env.uploadDir, { ...UPLOAD_CACHE, fallthrough: false }));
  return router;
}
