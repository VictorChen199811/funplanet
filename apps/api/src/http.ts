import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, type z, type ZodTypeAny } from 'zod';

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export const badRequest = (message: string) => new HttpError(400, message);
export const unauthorized = (message = '請先登入') => new HttpError(401, message);
export const forbidden = (message = '沒有權限進行這個操作') => new HttpError(403, message);
export const notFound = (message = '找不到資料') => new HttpError(404, message);
export const conflict = (message: string) => new HttpError(409, message);

type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;

export function handle(fn: AsyncHandler): RequestHandler {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

export function parse<S extends ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw badRequest(issue ? `${issue.path.join('.') || '輸入'}：${issue.message}` : '輸入格式錯誤');
  }
  return result.data;
}

export function idParam(req: Request, name = 'id'): number {
  const value = Number(req.params[name]);
  if (!Number.isInteger(value) || value <= 0) throw notFound();
  return value;
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    res.status(err.status).json({ error: err.message });
    return;
  }
  if (err instanceof ZodError) {
    res.status(400).json({ error: '輸入格式錯誤' });
    return;
  }
  if (err && typeof err === 'object' && 'code' in err && err.code === 'LIMIT_FILE_SIZE') {
    res.status(400).json({ error: '圖片不可超過 2MB' });
    return;
  }
  if (err && typeof err === 'object' && 'code' in err && (err.code === 'LIMIT_FILE_COUNT' || err.code === 'LIMIT_UNEXPECTED_FILE')) {
    res.status(400).json({ error: '一次最多上傳 12 張' });
    return;
  }
  console.error(err);
  res.status(500).json({ error: '伺服器發生錯誤，請稍後再試' });
}
