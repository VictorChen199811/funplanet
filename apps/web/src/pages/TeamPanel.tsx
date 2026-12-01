import { RECRUIT_MESSAGE_MAX, TEAM_ANNOUNCEMENT_MAX, TEAM_NAME_MAX, type Member, type MyTeam, type TeamMate } from '@funplanet/shared';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Avatar } from '../components/Avatar';
import { ConfirmDialog } from '../components/ConfirmDialog';
import { FormDialog } from '../components/FormDialog';
import { ErrorNote, Loading } from '../components/marks';
import { api, del, patch, post, put } from '../lib/api';
import { useApp } from '../lib/app';
import { formatDateTime } from '../lib/format';
import { useAction, useResource } from '../lib/hooks';
import { thumbnailUrl } from '../lib/thumbnail';
import styles from './Account.module.css';

/* ---------- 還沒有戰隊：申請加入 ---------- */

export function TeamField({ member, onSaved }: { member: Member; onSaved: (m: Member) => void }) {
  const { config } = useApp();
  const [teamId, setTeamId] = useState('');
  const apply = useAction(() => put<Member>('/members/me/team-request', { teamId: Number(teamId) }));
  const cancel = useAction(() => del<Member>('/members/me/team-request'));
  const request = member.teamRequest;
  const choices = config.teams.filter((t) => t.recruiting && t.id !== request?.teamId);

  return (
    <div className={styles.teamPick}>
      {request && (
        <div className="notice" role="status">
          <p>已申請加入「{request.teamName}」，等隊長或副隊長審核。</p>
          <div className={`cluster ${styles.noticeActions}`}>
            <Link to={`/teams/${request.teamId}`} className="btn btn-outline btn-small">
              查看戰隊頁
            </Link>
            <button
              type="button"
              className="btn btn-outline btn-small"
              disabled={cancel.pending}
              onClick={async () => {
                const m = await cancel.run();
                if (m) onSaved(m);
              }}
            >
              {cancel.pending ? '取消中…' : '取消申請'}
            </button>
          </div>
          {cancel.error && <ErrorNote message={cancel.error} />}
        </div>
      )}
      {choices.length === 0 ? (
        !request && (
          <div className="stack">
            <p className="section-note">目前沒有開放招募的戰隊，可以先看看各隊的介紹，等開放後再申請。</p>
            <Link to="/teams" className="btn btn-outline">
              查看戰隊排名
            </Link>
          </div>
        )
      ) : (
        <form
          className={styles.inline}
          onSubmit={async (e) => {
            e.preventDefault();
            const m = await apply.run();
            if (m) {
              setTeamId('');
              onSaved(m);
            }
          }}
        >
          <label className="field">
            <span className="field-label">{request ? '改申請其他戰隊' : '申請加入戰隊'}</span>
            <span className="field-hint">
              隊長或副隊長核准後就會加入，同時只能申請一支戰隊。先到<Link to="/teams">戰隊排名</Link>看看各隊的介紹與招募。
            </span>
            <select className="select" value={teamId} required disabled={apply.pending} onChange={(e) => setTeamId(e.target.value)}>
              <option value="">請選擇</option>
              {choices.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="btn" disabled={!teamId || apply.pending}>
            {apply.pending ? '送出中…' : '送出申請'}
          </button>
        </form>
      )}
      {apply.error && <ErrorNote message={apply.error} />}
      <CreateTeam member={member} onSaved={onSaved} />
    </div>
  );
}

/* ---------- 還沒有戰隊：自己建立 ---------- */

function CreateTeam({ member, onSaved }: { member: Member; onSaved: (m: Member) => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const create = useAction(() => post<Member>('/members/me/team', { name: name.trim() }));
  const request = member.teamRequest;
  const close = () => {
    if (create.pending) return;
    setOpen(false);
    setName('');
  };

  return (
    <div className={`stack ${styles.createTeam}`}>
      <p className="section-note">找不到想加入的戰隊？也可以自己建立一支，建立後你就是隊長，可以招募隊員、指定副隊長。</p>
      <div>
        <button type="button" className="btn btn-outline" onClick={() => setOpen(true)}>
          建立新戰隊
        </button>
      </div>
      <FormDialog open={open} title="建立新戰隊" onClose={close}>
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const m = await create.run();
            if (m) {
              setOpen(false);
              setName('');
              onSaved(m);
            }
          }}
        >
          <label className="field">
            <span className="field-label">戰隊名稱</span>
            <input
              className="input"
              value={name}
              required
              maxLength={TEAM_NAME_MAX}
              disabled={create.pending}
              data-autofocus=""
              onChange={(e) => setName(e.target.value)}
            />
            <span className="field-hint">
              最多 {TEAM_NAME_MAX} 個字，不能和現有戰隊同名；建立後要改名請洽管理員。
              {request && `送出後會取消申請加入「${request.teamName}」。`}
            </span>
          </label>
          {create.error && <ErrorNote message={create.error} />}
          <div className="cluster">
            <button type="submit" className="btn" disabled={!name.trim() || create.pending}>
              {create.pending ? '建立中…' : '建立戰隊'}
            </button>
            <button type="button" className="btn btn-outline" disabled={create.pending} onClick={close}>
              取消
            </button>
          </div>
        </form>
      </FormDialog>
    </div>
  );
}

/* ---------- 已有戰隊：戰隊頁籤 ---------- */

function TeamMark({ name, logoUrl }: { name: string; logoUrl: string | null }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (logoUrl && failed !== logoUrl) {
    return <img className={styles.crestMark} src={thumbnailUrl(logoUrl)} alt="" width={128} height={128} onError={() => setFailed(logoUrl)} />;
  }
  return (
    <span className={`${styles.crestMark} ${styles.crestInitial}`} aria-hidden="true">
      {Array.from(name.trim())[0] ?? '?'}
    </span>
  );
}

function RoleTag({ person }: { person: Pick<TeamMate, 'captain' | 'viceCaptain'> }) {
  if (!person.captain && !person.viceCaptain) return null;
  return <span className={`${styles.roleTag} ${person.captain ? styles.roleCaptain : ''}`}>{person.captain ? '隊長' : '副隊長'}</span>;
}

/** 戰隊公告：所有隊員看得到；隊長與副隊長可以發布、置頂與刪除 */
function Announcements({ team, manager, onChange }: { team: MyTeam; manager: boolean; onChange: (team: MyTeam) => void }) {
  const [text, setText] = useState('');
  const [pinned, setPinned] = useState(false);
  const [removing, setRemoving] = useState<number | null>(null);
  const postIt = useAction(() => post<MyTeam>('/members/captain/team/announcements', { body: text, pinned }));
  const pin = useAction((id: number, value: boolean) => patch<MyTeam>(`/members/captain/team/announcements/${id}`, { pinned: value }));
  const remove = useAction((id: number) => del<MyTeam>(`/members/captain/team/announcements/${id}`));
  const [pinning, setPinning] = useState<number | null>(null);

  return (
    <section aria-labelledby="team-notices-title">
      <h3 id="team-notices-title" className={styles.subhead}>
        戰隊公告
      </h3>
      {manager && (
        <form
          className={styles.introForm}
          onSubmit={async (e) => {
            e.preventDefault();
            const next = await postIt.run();
            if (next) {
              onChange(next);
              setText('');
              setPinned(false);
            }
          }}
        >
          <label className="field">
            <span className="field-label">公告內容</span>
            <span className="field-hint">發布後會通知所有隊員，最多 {TEAM_ANNOUNCEMENT_MAX} 字。</span>
            <textarea className="textarea" rows={3} value={text} maxLength={TEAM_ANNOUNCEMENT_MAX} onChange={(e) => setText(e.target.value)} />
          </label>
          <label className="check">
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
            發布後置頂
          </label>
          <div className="cluster">
            <button type="submit" className="btn" disabled={postIt.pending || !text.trim()}>
              {postIt.pending ? '發布中…' : '發布公告'}
            </button>
          </div>
          {postIt.error && <ErrorNote message={postIt.error} />}
        </form>
      )}
      {team.announcements.length === 0 ? (
        <p className="section-note">{manager ? '還沒有公告。發布的公告會通知所有隊員，也會留在這裡。' : '隊長和副隊長還沒有發布公告，有新公告時會通知你。'}</p>
      ) : (
        <ul className={styles.notices}>
          {team.announcements.map((a) => (
            <li key={a.id} className={`notice ${styles.teamNotice}`}>
              <p className={styles.noticeMeta}>
                {a.pinned && <span className={`${styles.roleTag} ${styles.roleCaptain}`}>置頂</span>}
                <span>{a.authorName ?? '已離開的隊員'}</span>
                <span className="num">{formatDateTime(a.createdAt)}</span>
              </p>
              <p className={styles.noticeBody}>{a.body}</p>
              {manager && (
                <div className={`cluster ${styles.noticeActions}`}>
                  <button
                    type="button"
                    className="btn btn-outline btn-small"
                    disabled={pin.pending}
                    onClick={async () => {
                      setPinning(a.id);
                      const next = await pin.run(a.id, !a.pinned);
                      setPinning(null);
                      if (next) onChange(next);
                    }}
                  >
                    {pinning === a.id ? '更新中…' : a.pinned ? '取消置頂' : '置頂公告'}
                  </button>
                  <button type="button" className="btn btn-outline btn-small" onClick={() => setRemoving(a.id)}>
                    刪除公告
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {pin.error && <ErrorNote message={pin.error} />}
      <ConfirmDialog
        open={removing !== null}
        title="刪除公告"
        confirmLabel="刪除這則公告"
        pendingLabel="刪除中…"
        pending={remove.pending}
        error={remove.error}
        onClose={() => {
          setRemoving(null);
          remove.setError(null);
        }}
        onConfirm={async () => {
          if (removing === null) return;
          const next = await remove.run(removing);
          if (next) {
            onChange(next);
            setRemoving(null);
          }
        }}
      >
        <p>刪除後隊員就看不到這則公告，無法復原。</p>
      </ConfirmDialog>
    </section>
  );
}

/** 招募設定：開放申請、招募標語、人數上限 */
function RecruitSettings({ team, onSaved }: { team: MyTeam; onSaved: (team: MyTeam) => void }) {
  const [recruiting, setRecruiting] = useState(team.recruit.recruiting);
  const [message, setMessage] = useState(team.recruit.message);
  const [limit, setLimit] = useState(team.recruit.memberLimit === null ? '' : String(team.recruit.memberLimit));
  const [saved, setSaved] = useState(false);
  const save = useAction(() =>
    patch<MyTeam>('/members/captain/team', { recruiting, recruitMessage: message, memberLimit: limit.trim() ? Number(limit) : null }),
  );

  return (
    <section aria-labelledby="team-recruit-title">
      <h3 id="team-recruit-title" className={styles.subhead}>
        招募設定
      </h3>
      <form
        className={styles.introForm}
        onSubmit={async (e) => {
          e.preventDefault();
          setSaved(false);
          const next = await save.run();
          if (next) {
            onSaved(next);
            setSaved(true);
          }
        }}
      >
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={recruiting} onChange={(e) => setRecruiting(e.target.checked)} />
            開放申請加入
          </label>
          <span className="field-hint">關閉後別人不能再送出申請，已經送出的申請仍可以審核。</span>
        </div>
        <label className="field">
          <span className="field-label">招募標語</span>
          <span className="field-hint">顯示在戰隊頁，最多 {RECRUIT_MESSAGE_MAX} 字。</span>
          <input className="input" value={message} maxLength={RECRUIT_MESSAGE_MAX} onChange={(e) => setMessage(e.target.value)} />
        </label>
        <label className="field">
          <span className="field-label">人數上限</span>
          <span className="field-hint">留空表示不限。額滿時不能再申請或核准。</span>
          <input className={`input num ${styles.limitInput}`} type="number" inputMode="numeric" min={1} max={200} value={limit} onChange={(e) => setLimit(e.target.value)} />
        </label>
        <div className="cluster">
          <button type="submit" className="btn" disabled={save.pending}>
            {save.pending ? '儲存中…' : '儲存招募設定'}
          </button>
          {saved && <span role="status">已儲存</span>}
        </div>
        {save.error && <ErrorNote message={save.error} />}
      </form>
    </section>
  );
}

function TeamIntroForm({ description, onSaved }: { description: string; onSaved: (team: MyTeam) => void }) {
  const [text, setText] = useState(description);
  const [saved, setSaved] = useState(false);
  const save = useAction(() => patch<MyTeam>('/members/captain/team', { description: text }));

  return (
    <form
      className={styles.introForm}
      onSubmit={async (e) => {
        e.preventDefault();
        setSaved(false);
        const team = await save.run();
        if (team) {
          onSaved(team);
          setSaved(true);
        }
      }}
    >
      <label className="field">
        <span className="field-label">介紹內容</span>
        <span className="field-hint">顯示在戰隊頁與戰隊排名，最多 200 字。</span>
        <textarea className="textarea" rows={3} value={text} maxLength={200} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="cluster">
        <button type="submit" className="btn" disabled={save.pending}>
          {save.pending ? '儲存中…' : '儲存戰隊介紹'}
        </button>
        {saved && <span role="status">已儲存</span>}
      </div>
      {save.error && <ErrorNote message={save.error} />}
    </form>
  );
}

/** 隊長與副隊長審核入隊申請 */
function JoinRequests({ team, onChange }: { team: MyTeam; onChange: (team: MyTeam) => void }) {
  const [deciding, setDeciding] = useState<{ id: number; verdict: 'approve' | 'reject' } | null>(null);
  const decide = useAction((id: number, verdict: 'approve' | 'reject') => post<MyTeam>(`/members/captain/team/requests/${id}/${verdict}`));
  const run = async (id: number, verdict: 'approve' | 'reject') => {
    setDeciding({ id, verdict });
    const next = await decide.run(id, verdict);
    setDeciding(null);
    if (next) onChange(next);
  };

  return (
    <section aria-labelledby="team-requests-title">
      <h3 id="team-requests-title" className={styles.subhead}>
        入隊申請{team.requests.length > 0 && <span className="num">　{team.requests.length}</span>}
      </h3>
      {team.requests.length === 0 ? (
        <div className="stack">
          <p className="section-note">
            {team.recruit.recruiting ? '目前沒有人申請。把戰隊頁分享出去，想加入的人就能直接申請。' : '招募已暫停，所以不會收到新的申請。要收人時到下方的招募設定重新開放。'}
          </p>
          <Link to={`/teams/${team.id}`} className="btn btn-outline btn-small">
            查看戰隊頁
          </Link>
        </div>
      ) : (
        <ul className={styles.mates}>
          {team.requests.map((r) => (
            <li key={r.id} className={styles.mate}>
              <Avatar src={r.avatarUrl} name={r.name} size={36} />
              <span className={styles.mateName}>{r.name}</span>
              <span className={styles.mateActions}>
                <button type="button" className="btn btn-outline btn-small" disabled={decide.pending} onClick={() => run(r.id, 'approve')}>
                  {deciding?.id === r.id && deciding.verdict === 'approve' ? '核准中…' : '核准加入'}
                </button>
                <button type="button" className="btn btn-outline btn-small" disabled={decide.pending} onClick={() => run(r.id, 'reject')}>
                  {deciding?.id === r.id && deciding.verdict === 'reject' ? '拒絕中…' : '拒絕申請'}
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {decide.error && <ErrorNote message={decide.error} />}
    </section>
  );
}

type MateAction = 'vice' | 'captain' | 'remove';

interface MateActionCopy {
  id: MateAction;
  label: string;
  title: string;
  body: string;
  confirm: string;
  pending: string;
}

function mateActionCopy(person: TeamMate, teamName: string, asCaptain: boolean): MateActionCopy[] {
  const remove: MateActionCopy = {
    id: 'remove',
    label: '移出戰隊',
    title: `移出 ${person.name}`,
    body: `${person.name} 會離開「${teamName}」並收到通知，已結算的積分留在戰隊。之後他可以再申請加入。`,
    confirm: '移出這位隊員',
    pending: '移出中…',
  };
  if (!asCaptain) return person.captain || person.viceCaptain ? [] : [remove];
  return [
    person.viceCaptain
      ? { id: 'vice', label: '取消副隊長', title: `取消 ${person.name} 的副隊長`, body: `${person.name} 會變回一般隊員，不能再審核申請或管理隊員。`, confirm: '取消副隊長', pending: '更新中…' }
      : { id: 'vice', label: '設為副隊長', title: `把 ${person.name} 設為副隊長`, body: `副隊長可以審核入隊申請、移出一般隊員、編輯戰隊介紹與圖像。每支戰隊最多 2 位。`, confirm: '設為副隊長', pending: '更新中…' },
    { id: 'captain', label: '交出隊長', title: `把隊長交給 ${person.name}`, body: `交出後你會變成一般隊員，${person.name} 成為隊長，可以管理整支戰隊。`, confirm: '交出隊長', pending: '交接中…' },
    remove,
  ];
}

/** 隊長與副隊長對隊員的操作：「管理」選單列出能做的事，選了之後再用對話框確認 */
function MateActions({
  person,
  teamName,
  asCaptain,
  onRoster,
  onMember,
}: {
  person: TeamMate;
  teamName: string;
  asCaptain: boolean;
  onRoster: (team: MyTeam) => void;
  onMember: (m: Member) => void;
}) {
  const [open, setOpen] = useState(false);
  const [asking, setAsking] = useState<MateActionCopy | null>(null);
  const remove = useAction(() => del<MyTeam>(`/members/captain/team/members/${person.userId}`));
  const hand = useAction(() => put<Member>('/members/captain/team/captain', { userId: person.userId }));
  const vice = useAction(() => put<MyTeam>(`/members/captain/team/vice-captains/${person.userId}`, { viceCaptain: !person.viceCaptain }));
  const actionOf = { remove, captain: hand, vice };
  const boxRef = useRef<HTMLSpanElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const actions = mateActionCopy(person, teamName, asCaptain);

  // 點選單外面或按 Esc 收起選單，按 Esc 時把焦點還給「管理」
  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      toggleRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  if (actions.length === 0) return null;
  const current = asking ? actionOf[asking.id] : null;

  return (
    <span ref={boxRef} className={styles.manage}>
      <button ref={toggleRef} type="button" className="btn btn-outline btn-small" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        管理隊員
      </button>
      {open && (
        <div className={styles.manageMenu} role="menu" aria-label={`管理 ${person.name}`}>
          {actions.map((a) => (
            <button
              key={a.id}
              type="button"
              role="menuitem"
              className={`${styles.manageItem}${a.id === 'remove' ? ` ${styles.manageDanger}` : ''}`}
              onClick={() => {
                setOpen(false);
                setAsking(a);
              }}
            >
              {a.label}
            </button>
          ))}
        </div>
      )}
      <ConfirmDialog
        open={asking !== null}
        title={asking?.title ?? ''}
        confirmLabel={asking?.confirm ?? ''}
        pendingLabel={asking?.pending ?? ''}
        pending={current?.pending ?? false}
        error={current?.error}
        onClose={() => {
          current?.setError(null);
          setAsking(null);
        }}
        onConfirm={async () => {
          if (!asking) return;
          if (asking.id === 'captain') {
            const m = await hand.run();
            if (m) {
              setAsking(null);
              onMember(m);
            }
            return;
          }
          const next = await (asking.id === 'vice' ? vice.run() : remove.run());
          if (next) {
            setAsking(null);
            onRoster(next);
          }
        }}
      >
        <p>{asking?.body}</p>
      </ConfirmDialog>
    </span>
  );
}

function LeaveTeam({ member, alone, onSaved }: { member: Member; alone: boolean; onSaved: (m: Member) => void }) {
  const [confirming, setConfirming] = useState(false);
  const leave = useAction(() => del<Member>('/members/me/team'));
  const blocked = member.isCaptain && !alone;
  const teamName = member.team!.name;

  return (
    <section aria-labelledby="team-leave-title">
      <h3 id="team-leave-title" className={styles.subhead}>
        退出戰隊
      </h3>
      <div className="stack">
        <p className="section-note">
          {blocked ? '你是隊長，請先在隊員的「管理隊員」裡把隊長交給其他人，再退出戰隊。' : '退出後可以再申請加入其他戰隊。已結算的積分留在原戰隊，還沒結算的報名改成沒有戰隊。'}
        </p>
        {!blocked && (
          <button type="button" className="btn btn-outline btn-small" onClick={() => setConfirming(true)}>
            退出戰隊
          </button>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        title={`退出「${teamName}」`}
        confirmLabel="退出這支戰隊"
        pendingLabel="退出中…"
        pending={leave.pending}
        error={leave.error}
        onClose={() => {
          leave.setError(null);
          setConfirming(false);
        }}
        onConfirm={async () => {
          const m = await leave.run();
          if (m) onSaved(m);
        }}
      >
        <p>已結算的積分會留在「{teamName}」。之後想回來要重新申請。</p>
      </ConfirmDialog>
    </section>
  );
}

export function TeamSheet({ member, onSaved }: { member: Member; onSaved: (m: Member) => void }) {
  const team = member.team!;
  const roster = useResource<MyTeam>('/members/me/team');
  const upload = useAction((file: File) => {
    const body = new FormData();
    body.append('logo', file);
    return api<Member>('/members/captain/team/logo', { method: 'POST', body });
  });
  const count = roster.data?.members.length;
  const manager = member.isCaptain || member.isViceCaptain;

  return (
    <div className={styles.sheet}>
      <div className={styles.crest}>
        <TeamMark name={team.name} logoUrl={team.logoUrl} />
        <div className={styles.crestCopy}>
          <h2 className={styles.crestName}>{team.name}</h2>
          <p className={styles.crestMeta}>
            {member.isCaptain ? '隊長' : member.isViceCaptain ? '副隊長' : '隊員'}
            {count !== undefined && <span className="num">　{count} 人</span>}
          </p>
          <div className={`cluster ${styles.crestActions}`}>
            <Link to={`/teams/${team.id}`} className="btn btn-outline btn-small">
              查看戰隊頁
            </Link>
            {manager && (
              <label className="btn btn-outline btn-small">
                {upload.pending ? '上傳中…' : '更換圖像'}
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="visually-hidden"
                  disabled={upload.pending}
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    const saved = await upload.run(file);
                    if (saved) onSaved(saved);
                  }}
                />
              </label>
            )}
          </div>
          {manager && <span className="field-hint">圖像接受 PNG、JPG 或 WebP，2 MB 以內。</span>}
          {upload.error && <ErrorNote message={upload.error} />}
        </div>
      </div>

      {roster.data && <Announcements team={roster.data} manager={manager} onChange={roster.setData} />}
      {roster.data && manager && <JoinRequests team={roster.data} onChange={roster.setData} />}

      <section aria-labelledby="team-members-title">
        <h3 id="team-members-title" className={styles.subhead}>
          隊員
        </h3>
        {roster.data ? (
          <ul className={styles.mates}>
            {roster.data.members.map((person) => (
              <li key={person.userId} className={styles.mate}>
                <Avatar src={person.avatarUrl} name={person.name} size={36} />
                <span className={styles.mateName}>
                  {person.name}
                  <RoleTag person={person} />
                  {person.userId === member.id && <span className={styles.you}>你</span>}
                </span>
                {manager && person.userId !== member.id && (
                  <MateActions
                    person={person}
                    teamName={team.name}
                    asCaptain={member.isCaptain}
                    onRoster={roster.setData}
                    onMember={(m) => {
                      onSaved(m);
                      roster.reload();
                    }}
                  />
                )}
              </li>
            ))}
          </ul>
        ) : roster.error ? (
          <ErrorNote message={roster.error} onRetry={roster.reload} />
        ) : (
          <Loading />
        )}
      </section>

      {roster.data && !manager && roster.data.description && (
        <section aria-labelledby="team-intro-title">
          <h3 id="team-intro-title" className={styles.subhead}>
            戰隊介紹
          </h3>
          <p className={styles.intro}>{roster.data.description}</p>
        </section>
      )}
      {roster.data && manager && (
        <section aria-labelledby="team-settings-title">
          <h3 id="team-settings-title" className={styles.subhead}>
            戰隊介紹
          </h3>
          <TeamIntroForm description={roster.data.description} onSaved={roster.setData} />
        </section>
      )}
      {roster.data && manager && <RecruitSettings team={roster.data} onSaved={roster.setData} />}

      {roster.data && <LeaveTeam member={member} alone={roster.data.members.length <= 1} onSaved={onSaved} />}
    </div>
  );
}
