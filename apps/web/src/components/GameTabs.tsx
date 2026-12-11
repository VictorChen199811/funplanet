import { GAME_LABELS, GAMES, type Game } from '@funplanet/shared';

type Value = Game | 'all';

/** 切換遊戲的頁籤；給 includeAll 時多一個「全部」。前台傳入 games 只列出後台開著的遊戲 */
export function GameTabs<T extends Value>({
  value,
  onChange,
  label = '依遊戲篩選',
  includeAll = false,
  games = GAMES,
}: {
  value: T;
  onChange: (game: T) => void;
  label?: string;
  includeAll?: T extends 'all' ? boolean : false;
  games?: readonly Game[];
}) {
  const options = [...(includeAll ? (['all'] as const) : []), ...games] as T[];
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {options.map((g) => (
        <button key={g} type="button" role="tab" className="tab" aria-selected={value === g} onClick={() => onChange(g)}>
          {g === 'all' ? '全部遊戲' : GAME_LABELS[g as Game]}
        </button>
      ))}
    </div>
  );
}
