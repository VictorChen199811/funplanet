import { betPayout, type BetMarket, type BetSide, type EventBets, type EventState, type WinRecord } from '@funplanet/shared';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router';
import { post } from '../lib/api';
import { useApp } from '../lib/app';
import { useAction, useResource } from '../lib/hooks';
import styles from './BetPanel.module.css';
import { Explain } from './Explain';
import { FormDialog } from './FormDialog';
import { ErrorNote, Loading } from './marks';
import { PassSectionHead } from './PlayerPass';
import { Podium, podiumPreview } from './PodiumBets';

/** 循環賽一次會排出很多場，先列前幾場 */
const FIRST_SHOWN = 6;

const points = (n: number) => n.toLocaleString('zh-TW');

const oddsText = (odds: number) => `${(odds / 100).toFixed(2)} 倍`;

function MyBetNote({ market }: { market: BetMarket }) {
  const { mine, player1, player2, winnerEntryId } = market;
  if (!mine) return null;
  const pick = mine.entryId === player1.entryId ? player1 : player2;
  const placed = `你猜 ${pick.name} 獲勝，投入 ${points(mine.amount)} 點${mine.odds === null ? '' : `，倍數 ${oddsText(mine.odds)}`}`;
  if (mine.status === 'won') {
    const stake = Math.min(mine.amount, mine.payout);
    return <p className={styles.mine}>{placed}，猜中，退回本金 {points(stake)} 點，另得獎勵點數 {points(mine.payout - stake)} 點。</p>;
  }
  if (mine.status === 'lost') return <p className={styles.mine}>{placed}，未猜中。</p>;
  if (mine.status === 'refunded') return <p className={styles.mine}>先前投入的點數已退回 {points(mine.payout)} 點。</p>;
  const back = points(betPayout(mine.amount, mine.odds!));
  if (winnerEntryId === null) return <p className={styles.mine}>{placed}，猜中可拿回 {back} 點。</p>;
  return <p className={styles.mine}>{placed}，{winnerEntryId === mine.entryId ? `暫定猜中，可拿回 ${back} 點` : '暫定未猜中'}。賽事結束後結算。</p>;
}

const winRate = (r: WinRecord) => (r.played > 0 ? (r.won / r.played) * 100 : null);
const rateText = (rate: number | null) => (rate === null ? '尚無戰績' : `${rate.toFixed(1)}%`);

/** 雙方過去的勝率、勝敗與前三名次數；數字較高的一方加粗 */
function Compare({ left, right }: { left: BetSide; right: BetSide }) {
  const rates = [winRate(left.record), winRate(right.record)] as const;
  const rows = [
    { label: '勝率', values: rates.map(rateText), compare: rates.map((r) => r ?? -1) },
    { label: '戰績', values: [left, right].map(({ record: r }) => `${points(r.won)} 勝 ${points(r.played - r.won)} 敗`), compare: [0, 0] },
    { label: '前三名', values: [left, right].map(({ record: r }) => `${points(r.podiums)} 次`), compare: [left.record.podiums, right.record.podiums] },
  ];
  return (
    <div className={styles.compare}>
      <table className={styles.compareTable}>
        <caption className="visually-hidden">
          {left.name} 與 {right.name} 的戰績比較
        </caption>
        <thead className="visually-hidden">
          <tr>
            <th scope="col">{left.name}</th>
            <th scope="col">項目</th>
            <th scope="col">{right.name}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ label, values, compare }) => (
            <tr key={label}>
              <td className={`num ${compare[0]! > compare[1]! ? styles.ahead : ''}`}>{values[0]}</td>
              <th scope="row">{label}</th>
              <td className={`num ${compare[1]! > compare[0]! ? styles.ahead : ''}`}>{values[1]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className={styles.bars} aria-hidden="true">
        {rates.map((rate, i) => (
          <span key={i} className={styles.bar}>
            <span style={{ width: `${rate ?? 0}%` }} />
          </span>
        ))}
      </div>
    </div>
  );
}

function Market({ market, canBet, onPick }: { market: BetMarket; canBet: boolean; onPick: (side: BetSide) => void }) {
  const { player1, player2, mine } = market;
  const offer = market.open && canBet && !market.own && mine?.status !== 'open';
  return (
    <li className={styles.market}>
      <div className={styles.sides}>
        {[player1, player2].map((side) => (
          <div key={side.entryId} className={styles.side}>
            <span className={styles.name}>{side.name}</span>
            <strong className={`${styles.odds} num`}>{oddsText(side.odds)}</strong>
            <span className="muted num">已投入 {points(side.pool)} 點</span>
            {offer && (
              <button type="button" className="btn btn-outline" aria-label={`猜 ${side.name} 獲勝`} onClick={() => onPick(side)}>
                猜這位
              </button>
            )}
          </div>
        ))}
      </div>
      <Compare left={player1} right={player2} />
      <MyBetNote market={market} />
      {market.open && market.own && <p className="muted">這是你或自家小孩的場次，不能猜。</p>}
      {!market.open && mine?.status !== 'won' && mine?.status !== 'lost' && market.winnerEntryId === null && <p className="muted">已截止。</p>}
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
  // 獎勵點數和商城點數都能下注，先扣獎勵點數
  const wallet = viewer.balance + viewer.bonusBalance;
  const max = Math.max(0, Math.min(cap, left, wallet));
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
        <span className="field-label">投入點數</span>
        <input className="input num" type="number" inputMode="numeric" min={1} max={max} step={1} required data-autofocus value={amount} onChange={(e) => setAmount(e.target.value)} />
        <span className="field-hint">
          {max > 0
            ? `這次最多 ${points(max)} 點。你有點數 ${points(viewer.balance)} 點${viewer.bonusBalance > 0 ? `、獎勵點數 ${points(viewer.bonusBalance)} 點（先扣）` : ''}，今天還能投入 ${points(left)} 點。`
            : wallet === 0
              ? '你目前沒有點數。'
              : left === 0
                ? '今天的猜誰贏額度已用完，明天再來。'
                : '這場的猜誰贏額度已用完。'}
        </span>
      </label>
      <p aria-live="polite">{valid ? preview(value) : '輸入點數後會顯示預估拿回的點數。'}</p>
      <p className="field-hint">{note}猜中時本金照原本扣的點數退回，贏的部分發成獎勵點數，可以再猜誰贏或兌換數位裝飾，不能兌換實體商品。</p>
      {viewer.needsAdult && (
        <label className="check">
          <input type="checkbox" checked={adult} required onChange={(e) => setAdult(e.target.checked)} />
          我已滿 18 歲
        </label>
      )}
      {!open && <ErrorNote message="已經截止。" />}
      {send.error && <ErrorNote message={send.error} />}
      <div className="cluster">
        <button type="submit" className="btn" disabled={send.pending || !valid || !open || (viewer.needsAdult && !adult)}>
          {send.pending ? '送出中…' : '送出預測'}
        </button>
      </div>
    </form>
  );
}

/** 賽事頁的「猜誰贏」頁籤：猜前三名與單場勝方的賠率、自己的下注與結果 */
export function BetPanel({ eventId, state }: { eventId: number; state: EventState }) {
  const { member, reloadMember } = useApp();
  const live = state === 'running';
  const active = live || state === 'check_in';
  const bets = useResource<EventBets>(`/members/events/${eventId}/bets`, { pollMs: active ? 5000 : undefined });
  const [picked, setPicked] = useState<{ matchId: number; entryId: number } | null>(null);
  const [pickedUser, setPickedUser] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  const [query, setQuery] = useState('');
  const data = bets.data;

  if (!data) return bets.error && bets.status !== 404 ? <ErrorNote message={bets.error} onRetry={bets.reload} /> : bets.loading ? <Loading label="正在載入猜誰贏" /> : <p className="muted">這場賽事目前沒有開放猜誰贏。</p>;
  const { viewer, podium } = data;
  if (!live && data.markets.length === 0 && !podium) return <p className="muted">{active ? '這場賽事開賽後才開放猜誰贏。' : '賽事已結束，你在這場沒有猜誰贏紀錄。'}</p>;
  // 可以下注的排前面，其餘照賽程順序
  const markets = [...data.markets].sort((a, b) => Number(b.open) - Number(a.open));
  const q = query.trim().toLowerCase();
  const found = markets.filter((m) => [m.player1, m.player2].some((p) => p.name.toLowerCase().includes(q)));
  const shown = all || q ? found : markets.slice(0, FIRST_SHOWN);
  const market = data.markets.find((m) => m.matchId === picked?.matchId);
  const player = podium?.players.find((p) => p.userId === pickedUser);
  const side = market && [market.player1, market.player2].find((s) => s.entryId === picked?.entryId);

  return (
    <section className="section" aria-labelledby="bets-title">
      {active ? (
        <Explain title="猜誰贏" heading={<PassSectionHead id="bets-title" en="Picks" zh="猜誰贏" />}>
          用點數猜誰贏，賽事結束後統一結算。每天合計最多 {points(data.limits.betDailyLimit)} 點。
        </Explain>
      ) : (
        <PassSectionHead id="bets-title" en="Picks" zh="我的預測" />
      )}
      {active && (!member || viewer?.blocked) && (
        <div className="stack">
          {!member && (
            <p>
              <Link className="btn btn-outline" to={`/account?next=${encodeURIComponent(`/events/${eventId}?tab=bets`)}`}>
                登入參加
              </Link>
            </p>
          )}
          {viewer?.blocked && <p className="notice">{viewer.blocked}。</p>}
        </div>
      )}
      {(markets.length > 0 || (active && podium && podium.players.length > 0)) && (
        <input className={`input ${styles.search}`} type="search" value={query} placeholder="搜尋選手" aria-label="搜尋選手" autoComplete="off" onChange={(e) => setQuery(e.target.value)} />
      )}
      {podium && <Podium podium={podium} query={query} limit={data.limits.betMatchLimit} canBet={viewer !== null && viewer.blocked === null} onPick={setPickedUser} />}
      {live ? (
        <Explain title="單場勝方" heading={<h3 className={styles.heading}>單場勝方</h3>}>
          倍數依雙方過去的勝率與前三名次數計算，含本金，送出時鎖定。裁判接手該場後截止。每場最多 {points(data.limits.betMatchLimit)} 點。
        </Explain>
      ) : (
        markets.length > 0 && <h3 className={styles.heading}>單場勝方</h3>
      )}
      {live && markets.length === 0 && <p className="muted">目前沒有可以猜的場次。下一場對戰組合確定後會出現在這裡。</p>}
      {markets.length > 0 && shown.length === 0 && <p className="muted">找不到「{query.trim()}」的場次。</p>}
      {shown.length > 0 && (
        <ul className={styles.list}>
          {shown.map((m) => (
            <Market key={m.matchId} market={m} canBet={viewer !== null && viewer.blocked === null} onPick={(s) => setPicked({ matchId: m.matchId, entryId: s.entryId })} />
          ))}
        </ul>
      )}
      {markets.length > FIRST_SHOWN && !all && !q && (
        <button type="button" className={`btn btn-outline ${styles.more}`} onClick={() => setAll(true)}>
          顯示全部 {markets.length} 場
        </button>
      )}
      <FormDialog open={Boolean(market && side && viewer)} title="猜誰贏" onClose={() => setPicked(null)}>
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
                {market.player1.name} 對 {market.player2.name}，猜 <strong>{side.name}</strong> 獲勝。
              </>
            }
            preview={(amount) => `倍數 ${oddsText(side.odds)}，猜中拿回 ${points(betPayout(amount, side.odds))} 點（含本金）。`}
            note="倍數依雙方過去的勝率與前三名次數計算，送出時鎖定。猜錯不退點；送出後不能更改或取消。"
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
                猜 <strong>{player.name}</strong> 進入這場賽事的前三名。
              </>
            }
            preview={(amount) => podiumPreview(podium, player, amount)}
            note="倍數至少 2 倍（含本金）；實際點數要看另外兩位前三名是誰，並以截止時大家投入的點數為準。選手沒上場會退點，沒進前三名不退；送出後不能更改或取消。"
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
