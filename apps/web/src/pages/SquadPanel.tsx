import { DEFAULT_TEAM_SIZE, seatCount, type EventDetail } from '@funplanet/shared';
import { useState } from 'react';
import { ErrorNote } from '../components/marks';
import { post } from '../lib/api';
import { useAction } from '../lib/hooks';
import styles from './Event.module.css';

type Change = (e: EventDetail) => void;

function CopyCode({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="btn-link"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(code);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        } catch {
          setCopied(false);
        }
      }}
    >
      {copied ? '已複製' : '複製代碼'}
    </button>
  );
}

/** 還沒有隊伍：建立新隊伍，或輸入隊長給的代碼加入 */
function NoSquad({ event, onChange }: { event: EventDetail; onChange: Change }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const create = useAction(() => post<EventDetail>(`/members/events/${event.id}/squads`, { name }));
  const join = useAction(() => post<EventDetail>(`/members/events/${event.id}/squads/join`, { code }));

  return (
    <div className={styles.squadPanel}>
      <h3 className={styles.squadTitle}>組隊</h3>
      <p className="muted">建立隊伍會成為隊長，拿到一組代碼分享給隊友；隊友在這裡輸入代碼加入。開賽前都可以調整。</p>
      <form
        className={styles.squadForm}
        onSubmit={async (ev) => {
          ev.preventDefault();
          const next = await create.run();
          if (next) onChange(next);
        }}
      >
        <label className="field">
          <span className="field-label">建立新隊伍</span>
          <input id="squad-name" className="input" value={name} maxLength={30} required placeholder="隊名" onChange={(ev) => setName(ev.target.value)} />
        </label>
        <button type="submit" className="btn btn-outline" disabled={create.pending}>
          建立隊伍
        </button>
      </form>
      {create.error && <ErrorNote message={create.error} />}
      <form
        className={styles.squadForm}
        onSubmit={async (ev) => {
          ev.preventDefault();
          const next = await join.run();
          if (next) onChange(next);
        }}
      >
        <label className="field">
          <span className="field-label">用代碼加入隊伍</span>
          <input
            id="squad-code"
            className={`input ${styles.codeInput}`}
            value={code}
            maxLength={20}
            required
            autoCapitalize="characters"
            autoComplete="off"
            placeholder="例如 7KQ2M9"
            onChange={(ev) => setCode(ev.target.value)}
          />
        </label>
        <button type="submit" className="btn" disabled={join.pending}>
          加入隊伍
        </button>
      </form>
      {join.error && <ErrorNote message={join.error} />}
    </div>
  );
}

/** 買命：隊長替全隊再報名一次，組成新的一隊 */
function Rebuy({ event, size, onChange }: { event: EventDetail; size: number; onChange: Change }) {
  const [confirming, setConfirming] = useState(false);
  const rebuy = useAction(() => post<EventDetail>(`/members/events/${event.id}/squads/rebuy`));
  const max = event.formatOptions.maxEntries;
  const times = event.mySquad?.timesEntered ?? 1;
  const full = event.confirmed + size > seatCount(event.format, event.capacity, size);

  return (
    <div className={styles.buyBack}>
      <p>
        這場開放買命，你的隊伍已報名 {times} 次，最多 {max} 次。整隊再報名一次，會替每位隊員各加一筆報名、組成新的一隊多佔一個籤位，每位隊員各付一次報名費
        {full ? '；正取不夠全隊，可能有隊員列入候補' : ''}。
      </p>
      {confirming ? (
        <div className="cluster">
          <span>確定要替全隊 {size} 人再報名一次？</span>
          <button
            type="button"
            className="btn btn-small"
            disabled={rebuy.pending}
            onClick={async () => {
              const next = await rebuy.run();
              if (next) {
                onChange(next);
                setConfirming(false);
              }
            }}
          >
            確定再報名
          </button>
          <button type="button" className="btn-link" onClick={() => setConfirming(false)}>
            先不要
          </button>
        </div>
      ) : (
        <button type="button" className="btn btn-outline" onClick={() => setConfirming(true)}>
          買命：全隊再報名一次
        </button>
      )}
      {rebuy.error && <ErrorNote message={rebuy.error} />}
    </div>
  );
}

/** 團體賽：報名後在賽事頁自己組隊 */
export function SquadPanel({ event, registrationOpen, onChange }: { event: EventDetail; registrationOpen: boolean; onChange: Change }) {
  const [confirmLeave, setConfirmLeave] = useState(false);
  const act = useAction((path: string, body?: unknown) => post<EventDetail>(`/members/events/${event.id}/squads${path}`, body));
  const run = async (path: string, body?: unknown) => {
    const next = await act.run(path, body);
    if (next) {
      onChange(next);
      setConfirmLeave(false);
    }
  };
  const editable = event.state === 'registration' || event.state === 'check_in';
  const size = event.formatOptions.teamSize ?? DEFAULT_TEAM_SIZE;
  const mine = event.mySquad;
  const squad = mine?.squad;

  if (!mine) {
    if (!editable) return null;
    return <NoSquad event={event} onChange={onChange} />;
  }

  const members = squad?.members ?? [];
  return (
    <div className={styles.squadPanel}>
      <div className={styles.squadHead}>
        <h3 className={styles.squadTitle}>我的隊伍：{squad?.name ?? ''}</h3>
        <span className={members.length === size ? 'muted num' : `${styles.squadShort} num`}>
          {members.length}/{size} 人
        </span>
      </div>
      {editable && (
        <div className={styles.codeRow}>
          <span className="muted">隊伍代碼</span>
          <strong className={styles.code}>{mine.joinCode}</strong>
          <CopyCode code={mine.joinCode} />
        </div>
      )}
      {editable && members.length < size && <p className="muted">還差 {size - members.length} 人，把代碼傳給隊友，請他們報名後在這裡輸入。</p>}
      {members.length > 0 && (
        <ul className={styles.squadMembers}>
          {members.map((m) => (
            <li key={m.entryId}>
              <span>
                {m.name}
                {m.entryId === squad?.captainEntryId && <span className={styles.captain}>隊長</span>}
                {m.entryId === mine.entryId && <span className="muted">（你）</span>}
              </span>
              {editable && mine.isCaptain && m.entryId !== mine.entryId && (
                <button type="button" className="btn-link" disabled={act.pending} onClick={() => run('/remove', { entryId: m.entryId })}>
                  移出
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {editable && (
        <div className={styles.squadActions}>
          {mine.isCaptain && (
            <button type="button" className="btn-link" disabled={act.pending} onClick={() => run('/code')}>
              換一組代碼
            </button>
          )}
          {confirmLeave ? (
            <>
              <span className="muted">{members.length <= 1 ? '你是最後一位隊員，退出後隊伍會解散。' : mine.isCaptain ? '退出後由下一位隊員接任隊長。' : '確定要退出嗎？'}</span>
              <button type="button" className="btn btn-outline btn-small" disabled={act.pending} onClick={() => run('/leave')}>
                確定退出
              </button>
              <button type="button" className="btn-link" onClick={() => setConfirmLeave(false)}>
                留在隊上
              </button>
            </>
          ) : (
            <button type="button" className="btn-link" onClick={() => setConfirmLeave(true)}>
              退出隊伍
            </button>
          )}
        </div>
      )}
      {!editable && <p className="muted">賽事已開始，隊伍已鎖定。</p>}
      {act.error && <ErrorNote message={act.error} />}
      {mine.otherSquads.map((other) => (
        <div key={other.id} className={styles.squadHead}>
          <span>
            <span className="muted">買命再報名　</span>
            <strong>{other.name}</strong>
            <span className="muted">　{other.members.map((m) => m.name).join('、')}</span>
          </span>
          <span className="muted num">
            {other.members.length}/{size} 人
          </span>
        </div>
      ))}
      {registrationOpen &&
        mine.isCaptain &&
        mine.squad.originSquadId === null &&
        members.length === size &&
        mine.timesEntered < event.formatOptions.maxEntries && <Rebuy event={event} size={size} onChange={onChange} />}
    </div>
  );
}
