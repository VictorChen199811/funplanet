import type { FinalPairSetting, StaffEventDetail } from '@funplanet/shared';
import { useEffect, useState } from 'react';
import { ErrorNote } from '../components/marks';
import { put } from '../lib/api';
import { useAction, useResource } from '../lib/hooks';

/** 有報名（正取或候補）的會員，買命多次報名只列一次 */
function membersOf(e: StaffEventDetail) {
  const seen = new Map<number, string>();
  for (const x of e.entries) {
    if (x.status !== 'confirmed' && x.status !== 'waitlisted') continue;
    if (!seen.has(x.userId)) seen.set(x.userId, `${x.name}（${x.memberNo}）`);
  }
  return seen;
}

/** 只有站長帳號 admin（其他管理員也不行）：指定兩位會員，開賽時排在單淘汰籤表的不同半區，最快只會在冠亞戰相遇 */
export function FinalPair({ e }: { e: StaffEventDetail }) {
  const setting = useResource<FinalPairSetting>(`/staff/events/${e.id}/final-pair`);
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const save = useAction((userIds: [number, number] | null) => put<FinalPairSetting>(`/staff/events/${e.id}/final-pair`, { userIds }));
  const saved = setting.data?.userIds ?? null;

  useEffect(() => {
    setA(saved ? String(saved[0]) : '');
    setB(saved ? String(saved[1]) : '');
  }, [saved?.[0], saved?.[1]]);

  if (!setting.data?.supported) return null;
  const members = membersOf(e);
  const nameOf = (id: number) => members.get(id) ?? `會員 #${id}（已取消報名）`;
  const run = async (userIds: [number, number] | null) => {
    const d = await save.run(userIds);
    if (d) setting.setData(d);
  };
  const options = [...members].sort((x, y) => x[1].localeCompare(y[1], 'zh-Hant'));

  return (
    <details className="section" open={saved !== null}>
      <summary className="section-title">指定冠亞戰對手</summary>
      <div className="stack">
        <p className="field-hint">
          選兩位有報名的會員，開賽產生賽程時會把他們排在籤表的不同半區，兩人都一路贏才會在冠亞戰相遇。只有站長帳號 admin 看得到這個設定，其他管理員也看不到。
          買命的人以第一條命為準；開賽時其中一人沒上場就不套用。
        </p>
        {setting.data.editable ? (
          <>
            <div className="cluster">
              {[
                { label: '會員一', value: a, set: setA, other: b },
                { label: '會員二', value: b, set: setB, other: a },
              ].map((f) => (
                <label key={f.label} className="field">
                  <span className="field-label">{f.label}</span>
                  <select className="select" value={f.value} onChange={(ev) => f.set(ev.target.value)}>
                    <option value="">請選擇</option>
                    {options.map(([id, name]) => (
                      <option key={id} value={id} disabled={String(id) === f.other}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <div className="cluster">
              <button type="button" className="btn" disabled={save.pending || !a || !b || a === b} onClick={() => run([Number(a), Number(b)])}>
                儲存
              </button>
              {saved && (
                <button type="button" className="btn btn-outline btn-small" disabled={save.pending} onClick={() => run(null)}>
                  取消指定
                </button>
              )}
            </div>
          </>
        ) : (
          <p>{saved ? `已指定：${nameOf(saved[0])} 與 ${nameOf(saved[1])}` : '沒有指定。'}賽程產生後無法更改。</p>
        )}
        {saved && setting.data.editable && (
          <p className="muted">
            目前指定：{nameOf(saved[0])} 與 {nameOf(saved[1])}
          </p>
        )}
        {save.error && <ErrorNote message={save.error} />}
        {setting.error && <ErrorNote message={setting.error} />}
      </div>
    </details>
  );
}
