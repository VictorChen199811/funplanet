import { betOdds, betPayout, type BetMarket, type BetSide, type EventBets, type EventState } from '@funplanet/shared';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { post } from '../lib/api';
import { useApp } from '../lib/app';
import { useAction, useResource } from '../lib/hooks';
import styles from './BetPanel.module.css';
import { FormDialog } from './FormDialog';
import { ErrorNote } from './marks';
import { PassSectionHead } from './PlayerPass';
import { Podium, podiumPreview } from './PodiumBets';

/** 循環賽一次會排出很多場，先列前幾場 */
const FIRST_SHOWN = 6;

const points = (n: number) => n.toLocaleString('zh-TW');

/** 無條件捨去到小數兩位，不會顯示得比實際拿回的多 */
function oddsText(total: number, side: number): string {
  const odds = betOdds(total, side);
  return odds === null ? '尚無賠率' : `${(Math.floor(odds * 100) / 100).toFixed(2)} 倍`;
}

function MyBetNote({ market }: { market: BetMarket }) {
  const { mine, player1, player2, winnerEntryId } = market;
  if (!mine) return null;
  const pick = mine.entryId === player1.entryId ? player1 : player2;
  const other = pick === player1 ? player2 : player1;
  const placed = `你押 ${pick.name} ${points(mine.amount)} 點`;
  if (mine.status === 'won') return <p className={styles.mine}>{placed}，猜中，拿回 {points(mine.payout)} 點。</p>;
  if (mine.status === 'lost') return <p className={styles.mine}>{placed}，未猜中。</p>;
  if (mine.status === 'refunded') return <p className={styles.mine}>先前的下注已退回 {points(mine.payout)} 點。</p>;
  if (other.pool === 0) return <p className={styles.mine}>{placed}。目前只有一方有人下注，維持到截止就全數退回。</p>;
  const back = points(betPayout(mine.amount, pick.pool + other.pool, pick.pool));
  if (winnerEntryId === null) return <p className={styles.mine}>{placed}，依目前賠率猜中可拿回 {back} 點。</p>;
  return <p className={styles.mine}>{placed}，{winnerEntryId === mine.entryId ? `暫定猜中，可拿回 ${back} 點` : '暫定未猜中'}。賽事結束後結算。</p>;
}

function Market({ market, canBet, onPick }: { market: BetMarket; canBet: boolean; onPick: (side: BetSide) => void }) {
  const { player1, player2, mine } = market;
  const total = player1.pool + player2.pool;
  const offer = market.open && canBet && !market.own && mine?.status !== 'open';
  return (
    <li className={styles.market}>
      <div className={styles.sides}>
        {[player1, player2].map((side) => (
          <div key={side.entryId} className={styles.side}>
            <span className={styles.name}>{side.name}</span>
            <strong className={`${styles.odds} num`}>{oddsText(total, side.pool)}</strong>
            <span className="muted num">已押 {points(side.pool)} 點</span>
            {offer && (
              <button type="button" className="btn btn-outline" aria-label={`押 ${side.name} 獲勝`} onClick={() => onPick(side)}>
                押這位
              </button>
            )}
          </div>
        ))}
      </div>
      <MyBetNote market={market} />
      {market.open && market.own && <p className="muted">這是你或自家小孩的場次，不能下注。</p>}
      {!market.open && mine?.status !== 'won' && mine?.status !== 'lost' && market.winnerEntryId === null && <p className="muted">已截止下注。</p>}
    </li>
  );
}

/** 單場與前三名共用：輸入點數、預估派彩、第一次的年齡聲明 */
function BetForm({
  path,
  body,
  data,
  cap,
  open,
  intro,
  preview,
  note,
  onDone,
}: {
  path: string;
  body: Record<string, number>;
  data: EventBets;
  /** 這筆依每場上限還能押幾點 */
  cap: number;
  open: boolean;
  intro: ReactNode;
  preview: (amount: number) => string;
  note: string;
  onDone: (next: EventBets) => void;
}) {
  const viewer = data.viewer!;
  const left = Math.max(0, data.limits.betDailyLimit - viewer.usedToday);
  const max = Math.max(0, Math.min(cap, left, viewer.balance));
  const [amount, setAmount] = useState('');
  const [adult, setAdult] = useState(false);
  const send = useAction((value: number) => post<EventBets>(path, { ...body, amount: value, adult }));
  const value = Number(amount);
  const valid = Number.isInteger(value) && value >= 1 && value <= max;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!valid) return;
    const next = await send.run(value);
    if (next) onDone(next);
  };

  return (
    <form className="stack" onSubmit={submit}>
      <p>{intro}</p>
      <label className="field">
        <span className="field-label">下注點數</span>
        <input className="input num" type="number" inputMode="numeric" min={1} max={max} step={1} required data-autofocus value={amount} onChange={(e) => setAmount(e.target.value)} />
        <span className="field-hint">
          {max > 0
            ? `這次最多 ${points(max)} 點。你有 ${points(viewer.balance)} 點，今天還能下注 ${points(left)} 點。`
            : viewer.balance === 0
              ? '你目前沒有點數。'
              : left === 0
                ? '今天的下注額度已用完，明天再來。'
                : '這場的下注額度已用完。'}
        </span>
      </label>
      <p aria-live="polite">{valid ? preview(value) : '輸入點數後會顯示預估拿回的點數。'}</p>
      <p className="field-hint">{note}</p>
      {viewer.needsAdult && (
        <label className="check">
          <input type="checkbox" checked={adult} required onChange={(e) => setAdult(e.target.checked)} />
          我已滿 18 歲
        </label>
      )}
      {!open && <ErrorNote message="已經截止下注。" />}
      {send.error && <ErrorNote message={send.error} />}
      <div className="cluster">
        <button type="submit" className="btn" disabled={send.pending || !valid || !open || (viewer.needsAdult && !adult)}>
          {send.pending ? '送出中…' : '送出下注'}
        </button>
      </div>
    </form>
  );
}

function matchPreview(market: BetMarket, side: BetSide, amount: number): string {
  const other = side.entryId === market.player1.entryId ? market.player2 : market.player1;
  if (other.pool === 0) return '對手還沒有人押。到截止時仍只有一方有人押，就全數退回。';
  const pool = side.pool + amount;
  return `加上你這筆後的賠率是 ${oddsText(pool + other.pool, pool)}，猜中預估拿回 ${points(betPayout(amount, pool + other.pool, pool))} 點（含本金）。`;
}

/** 賽事頁的下注：猜前三名與單場勝方，浮動賠率、自己的下注與結果 */
export function BetPanel({ eventId, state }: { eventId: number; state: EventState }) {
  const { member, reloadMember } = useApp();
  const live = state === 'running';
  const active = live || state === 'check_in';
  const bets = useResource<EventBets>(`/members/events/${eventId}/bets`, { pollMs: active ? 5000 : undefined });
  const [picked, setPicked] = useState<{ matchId: number; entryId: number } | null>(null);
  const [pickedUser, setPickedUser] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const data = bets.data;

  if (!data) return bets.error && bets.status !== 404 ? <ErrorNote message={bets.error} onRetry={bets.reload} /> : null;
  const { viewer, podium } = data;
  if (!live && data.markets.length === 0 && !podium) return null;
  // 可以下注的排前面，其餘照賽程順序
  const markets = [...data.markets].sort((a, b) => Number(b.open) - Number(a.open));
  const shown = all ? markets : markets.slice(0, FIRST_SHOWN);
  const market = data.markets.find((m) => m.matchId === picked?.matchId);
  const player = podium?.players.find((p) => p.userId === pickedUser);
  const side = market && [market.player1, market.player2].find((s) => s.entryId === picked?.entryId);

  return (
    <section className="section" aria-labelledby="bets-title">
      <PassSectionHead id="bets-title" en="Picks" zh={active ? '賽事下注' : '我的下注'} />
      {active && (
        <div className="stack">
          <p className="muted">
            用商城點數下注，猜中的人分獎池，賽事結束後統一結算。每天合計最多 {points(data.limits.betDailyLimit)} 點。
          </p>
          {!member && (
            <p>
              <Link className="btn btn-outline" to={`/account?next=/events/${eventId}`}>
                登入下注
              </Link>
            </p>
          )}
          {viewer?.blocked && <p className="notice">{viewer.blocked}。</p>}
        </div>
      )}
      {podium && <Podium podium={podium} limit={data.limits.betMatchLimit} canBet={viewer !== null && viewer.blocked === null} onPick={setPickedUser} />}
      {(live || markets.length > 0) && <h3 className={styles.heading}>單場勝方</h3>}
      {live && (
        <p className="muted">
          {markets.length === 0
            ? '目前沒有可以下注的場次。下一場對戰組合確定後會出現在這裡。'
            : `裁判接手該場後截止。每場最多 ${points(data.limits.betMatchLimit)} 點。`}
        </p>
      )}
      {shown.length > 0 && (
        <ul className={styles.list}>
          {shown.map((m) => (
            <Market key={m.matchId} market={m} canBet={viewer !== null && viewer.blocked === null} onPick={(s) => setPicked({ matchId: m.matchId, entryId: s.entryId })} />
          ))}
        </ul>
      )}
      {markets.length > FIRST_SHOWN && !all && (
        <button type="button" className={`btn btn-outline ${styles.more}`} onClick={() => setAll(true)}>
          顯示全部 {markets.length} 場
        </button>
      )}
      <FormDialog open={Boolean(market && side && viewer)} title="下注" onClose={() => setPicked(null)}>
        {market && side && viewer && (
          <BetForm
            key={`${market.matchId}-${side.entryId}`}
            path={`/members/events/${eventId}/bets`}
            body={{ matchId: market.matchId, entryId: side.entryId }}
            data={data}
            cap={data.limits.betMatchLimit}
            open={market.open}
            intro={
              <>
                {market.player1.name} 對 {market.player2.name}，押 <strong>{side.name}</strong> 獲勝。
              </>
            }
            preview={(amount) => matchPreview(market, side, amount)}
            note="賠率會隨大家的下注變動，派彩以截止時為準。猜錯不退點；送出後不能更改或取消。"
            onDone={(next) => {
              bets.setData(next);
              setPicked(null);
              void reloadMember();
            }}
          />
        )}
      </FormDialog>
      <FormDialog open={Boolean(podium && player && viewer)} title="猜前三名" onClose={() => setPickedUser(null)}>
        {podium && player && viewer && (
          <BetForm
            key={player.userId}
            path={`/members/events/${eventId}/podium-bets`}
            body={{ userId: player.userId }}
            data={data}
            cap={data.limits.betMatchLimit - podium.mine.reduce((sum, b) => sum + (b.status === 'open' ? b.amount : 0), 0)}
            open={podium.open}
            intro={
              <>
                押 <strong>{player.name}</strong> 進入這場賽事的前三名。
              </>
            }
            preview={(amount) => podiumPreview(podium, player, amount)}
            note="猜中拿回本金，再分沒猜中的點數；實際點數要看另外兩位前三名是誰，並以截止時的下注為準。選手沒上場會退點，沒進前三名不退；送出後不能更改或取消。"
            onDone={(next) => {
              bets.setData(next);
              setPickedUser(null);
              void reloadMember();
            }}
          />
        )}
      </FormDialog>
    </section>
  );
}
