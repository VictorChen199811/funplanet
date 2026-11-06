import { auditLogs } from '../db/schema.js';
import type { Executor } from '../db/client.js';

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
