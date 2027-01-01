export function TeamScoringLimit({ value, onChange, disabled }: { value: string; onChange: (value: string) => void; disabled?: boolean }) {
  return (
    <label className="field">
      <span className="field-label">每隊計分人數</span>
      <input
        className="input num"
        type="number"
        inputMode="numeric"
        min={1}
        step={1}
        max={2147483647}
        placeholder="全員計分"
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

export const TEAM_SCORING_HINT = '依隊員本季為該隊累積的分數排序。例如填 5，每隊只計前 5 人，未滿 5 人就全計。留空計入全員。各遊戲分開排名，共用此人數。';
