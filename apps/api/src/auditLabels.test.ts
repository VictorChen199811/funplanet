import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AUDIT_ACTION_LABELS, auditCategoryOf } from '@funplanet/shared';
import { describe, expect, it } from 'vitest';

const root = path.dirname(fileURLToPath(import.meta.url));

/** 掃過 API 原始碼裡寫進稽核紀錄的動作名稱 */
function writtenActions(): string[] {
  const found = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(file);
      else if (entry.name.endsWith('.ts') && !entry.name.includes('.test.')) {
        for (const m of readFileSync(file, 'utf8').matchAll(/action:\s*([^,\n}]+)/g)) {
          for (const a of m[1]!.matchAll(/'([a-z][\w-]*(?:\.[\w-]+)+)'/g)) found.add(a[1]!);
        }
      }
    }
  };
  walk(root);
  return [...found].sort();
}

describe('稽核動作', () => {
  it('每個寫進稽核紀錄的動作都有中文名稱與分類，報表不會顯示原始代碼或「其他」', () => {
    const actions = writtenActions();
    expect(actions.length).toBeGreaterThan(10);
    expect(actions.filter((a) => !AUDIT_ACTION_LABELS[a])).toEqual([]);
    expect(actions.filter((a) => auditCategoryOf(a) === null)).toEqual([]);
  });
});
