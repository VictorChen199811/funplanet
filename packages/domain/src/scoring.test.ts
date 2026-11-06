import { describe, expect, it } from 'vitest';
import { canCorrectMatch, decideLock, decidedWinner, REFEREE_LOCK_STALE_MS, tallyScores } from './scoring.js';

describe('判分', () => {
  it('依結束方式加總比分', () => {
    const { score1, score2 } = tallyScores(
      [
        { entryId: 10, finish: 'xtreme' },
        { entryId: 20, finish: 'spin' },
        { entryId: 10, finish: 'burst' },
      ],
      10,
      20,
    );
    expect(score1).toBe(5);
    expect(score2).toBe(1);
  });

  it('未達勝利分數或平手時不能確認勝方', () => {
    expect(decidedWinner(3, 1, 4, 10, 20)).toBeNull();
    expect(decidedWinner(4, 4, 4, 10, 20)).toBeNull();
    expect(decidedWinner(5, 3, 4, 10, 20)).toBe(10);
    expect(decidedWinner(2, 4, 4, 10, 20)).toBe(20);
  });
});

describe('裁判鎖', () => {
  const now = new Date('2026-11-04T12:00:00Z');

  it('沒有人判分時可以接手', () => {
    expect(decideLock({ lockedBy: null, lockedAt: null }, 1, 'referee', now)).toBe('granted');
  });

  it('其他裁判正在判分時不能接手', () => {
    expect(decideLock({ lockedBy: 2, lockedAt: now }, 1, 'referee', now)).toBe('held_by_other');
  });

  it('鎖閒置過久或由管理員接手時可以接手', () => {
    const stale = new Date(now.getTime() - REFEREE_LOCK_STALE_MS - 1);
    expect(decideLock({ lockedBy: 2, lockedAt: stale }, 1, 'referee', now)).toBe('granted');
    expect(decideLock({ lockedBy: 2, lockedAt: now }, 1, 'admin', now)).toBe('granted');
  });
});

describe('修正比分', () => {
  const base = { matchDone: true, downstreamStarted: false, roundComplete: false, judgedBySelf: true, role: 'referee' as const };

  it('裁判可在該輪完賽前修正自己判的場次', () => {
    expect(canCorrectMatch(base)).toBe(true);
    expect(canCorrectMatch({ ...base, judgedBySelf: false })).toBe(false);
  });

  it('該輪全部完賽後只有管理員能修正', () => {
    expect(canCorrectMatch({ ...base, roundComplete: true })).toBe(false);
    expect(canCorrectMatch({ ...base, roundComplete: true, role: 'admin' })).toBe(true);
  });

  it('後續場次開打後任何人都不能修正', () => {
    expect(canCorrectMatch({ ...base, downstreamStarted: true, role: 'admin' })).toBe(false);
  });
});
