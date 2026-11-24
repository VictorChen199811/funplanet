// migration 檔案與 _journal.json 必須一致。
// drizzle 只執行 when 比資料庫最後一筆更新的 migration，漏登記或時間倒退都會讓它被靜默略過。
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('../apps/api/drizzle/', import.meta.url));
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).map((f) => f.slice(0, -4)).sort();
const { entries } = JSON.parse(readFileSync(`${dir}meta/_journal.json`, 'utf8'));
const tags = entries.map((e) => e.tag);
const errors = [];

for (const f of files) if (!tags.includes(f)) errors.push(`${f}.sql 沒有登記在 _journal.json`);
for (const t of tags) if (!files.includes(t)) errors.push(`_journal.json 的 ${t} 找不到對應的 .sql`);
if (new Set(tags).size !== tags.length) errors.push('_journal.json 有重複的 tag');
entries.forEach((e, i) => {
  if (e.idx !== i) errors.push(`${e.tag} 的 idx 是 ${e.idx}，應為 ${i}`);
  if (!e.tag.startsWith(`${String(i).padStart(4, '0')}_`)) errors.push(`${e.tag} 的編號應為 ${String(i).padStart(4, '0')}`);
  if (i > 0 && e.when <= entries[i - 1].when) errors.push(`${e.tag} 的 when 必須晚於 ${entries[i - 1].tag}`);
});

if (errors.length > 0) {
  console.error(errors.map((e) => `✗ ${e}`).join('\n'));
  process.exit(1);
}
console.log(`✓ ${files.length} 個 migration 與 _journal.json 一致`);
