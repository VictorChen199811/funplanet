import { AUDIT_ACTION_LABELS, AUDIT_CATEGORY_LABELS, auditCategoryOf, type AuditCategory, type AuditLogEntry, type AuditLogPage } from '@funplanet/shared';
import { and, desc, eq, gte, ilike, inArray, like, lt, or, sql, type SQL } from 'drizzle-orm';
import { db, type Executor } from '../db/client.js';
import { auditLogs, staffAccounts } from '../db/schema.js';

export async function writeAudit(
  ex: Executor,
  input: {
    staffId: number;
    action: string;
    entityType: string;
    entityId: string;
    summary: string;
    payload?: Record<string, unknown>;
  },
) {
  const [row] = await ex
    .insert(auditLogs)
    .values({
      staffId: input.staffId,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      summary: input.summary,
      payload: input.payload ?? {},
    })
    .returning();
  return row!;
}

export const AUDIT_REPORT_PAGE_SIZE = 50;
/** 匯出 CSV 一次最多幾筆 */
export const AUDIT_EXPORT_LIMIT = 10000;

export interface AuditFilter {
  category?: AuditCategory;
  staffId?: number;
  seasonId?: number;
  q?: string;
  from?: Date;
  to?: Date;
}

function categoryWhere(category: AuditCategory): SQL {
  switch (category) {
    case 'event':
      return like(auditLogs.action, 'event.%');
    case 'season-points':
      return inArray(auditLogs.action, ['season.points.adjust', 'season.team-points.adjust']);
    case 'board-points':
      return or(like(auditLogs.action, 'season.board-points.%'), like(auditLogs.action, 'season.ichiban.%'))!;
    case 'shop-points':
      return eq(auditLogs.action, 'points.adjust');
    case 'mission':
      return like(auditLogs.action, 'mission.%');
    case 'product':
      return or(like(auditLogs.action, 'product.%'), like(auditLogs.action, 'product-category.%'))!;
    case 'member':
      return like(auditLogs.action, 'member.%');
    case 'account':
      return like(auditLogs.action, 'staff.%');
    case 'redemption':
      return like(auditLogs.action, 'redemption.%');
    case 'challenge':
      return like(auditLogs.action, 'challenge.%');
    case 'stamp':
      return like(auditLogs.action, 'stamp.%');
    case 'appearance':
      return or(like(auditLogs.action, 'avatar-frame.%'), like(auditLogs.action, 'custom-title.%'), like(auditLogs.action, 'ranking-bar.%'), like(auditLogs.action, 'team-ranking-bar.%'))!;
  }
}

function auditWhere(f: AuditFilter) {
  const where: SQL[] = [];
  if (f.category) where.push(categoryWhere(f.category));
  if (f.staffId) where.push(eq(auditLogs.staffId, f.staffId));
  if (f.seasonId) where.push(eq(auditLogs.entityType, 'season'), eq(auditLogs.entityId, String(f.seasonId)));
  if (f.from) where.push(gte(auditLogs.createdAt, f.from));
  if (f.to) where.push(lt(auditLogs.createdAt, f.to));
  if (f.q) where.push(ilike(auditLogs.summary, `%${f.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`));
  return where.length > 0 ? and(...where) : undefined;
}

async function auditRows(f: AuditFilter, limit: number, offset: number): Promise<AuditLogEntry[]> {
  const rows = await db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      entityType: auditLogs.entityType,
      entityId: auditLogs.entityId,
      summary: auditLogs.summary,
      staffId: auditLogs.staffId,
      staffName: staffAccounts.displayName,
      createdAt: auditLogs.createdAt,
    })
    .from(auditLogs)
    .innerJoin(staffAccounts, eq(auditLogs.staffId, staffAccounts.id))
    .where(auditWhere(f))
    .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
    .limit(limit)
    .offset(offset);
  return rows.map((r) => ({ ...r, category: auditCategoryOf(r.action), createdAt: r.createdAt.toISOString() }));
}

/** 所有工作人員操作的稽核紀錄，依時間由新到舊 */
export async function auditReport(f: AuditFilter, page = 1): Promise<AuditLogPage> {
  const [counted] = await db.select({ total: sql<number>`count(*)::int` }).from(auditLogs).where(auditWhere(f));
  return {
    items: await auditRows(f, AUDIT_REPORT_PAGE_SIZE, (page - 1) * AUDIT_REPORT_PAGE_SIZE),
    total: counted?.total ?? 0,
    page,
    pageSize: AUDIT_REPORT_PAGE_SIZE,
  };
}

/** 有留下稽核紀錄的工作人員，給報表篩選用 */
export async function auditStaff() {
  return db
    .selectDistinct({ id: staffAccounts.id, displayName: staffAccounts.displayName })
    .from(auditLogs)
    .innerJoin(staffAccounts, eq(auditLogs.staffId, staffAccounts.id))
    .orderBy(staffAccounts.displayName);
}

const taipeiTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

function csvCell(value: string) {
  /** 開頭是公式符號的內容前面加 '，避免試算表把它當公式執行 */
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

/** 匯出成 CSV（含 BOM，Excel 打開不會亂碼） */
export async function auditReportCsv(f: AuditFilter) {
  const rows = await auditRows(f, AUDIT_EXPORT_LIMIT, 0);
  const lines = [
    ['編號', '時間（台北）', '分類', '動作', '對象', '內容', '操作人員'],
    ...rows.map((r) => [
      String(r.id),
      taipeiTime.format(new Date(r.createdAt)),
      r.category ? AUDIT_CATEGORY_LABELS[r.category] : '其他',
      AUDIT_ACTION_LABELS[r.action] ?? r.action,
      `${r.entityType} #${r.entityId}`,
      r.summary,
      r.staffName,
    ]),
  ];
  return `﻿${lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
