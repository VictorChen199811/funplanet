import { describe, expect, it } from 'vitest';
import { buildRoster, seatStatusForNewEntry, waitlistPosition, waitlistPromotions, type EntryState } from './registration.js';

const entry = (id: number, status: EntryState['status'], extra: Partial<EntryState> = {}): EntryState => ({
  id,
  status,
  position: id,
  checkedIn: false,
  reserved: false,
  ...extra,
});

describe('報名', () => {
  it('名額未滿為正取，額滿進候補', () => {
    expect(seatStatusForNewEntry(31, 32)).toBe('confirmed');
    expect(seatStatusForNewEntry(32, 32)).toBe('waitlisted');
  });

  it('取消後依報名順序遞補', () => {
    const entries = [entry(1, 'confirmed'), entry(2, 'cancelled'), entry(4, 'waitlisted'), entry(3, 'waitlisted')];
    expect(waitlistPromotions(entries, 2)).toEqual([3]);
  });

  it('名額加大時一次遞補多位', () => {
    const entries = [entry(1, 'confirmed'), entry(2, 'waitlisted'), entry(3, 'waitlisted'), entry(4, 'waitlisted')];
    expect(waitlistPromotions(entries, 3)).toEqual([2, 3]);
  });

  it('名額已滿時不遞補', () => {
    expect(waitlistPromotions([entry(1, 'confirmed'), entry(2, 'waitlisted')], 1)).toEqual([]);
  });

  it('候補順位從 1 起算，略過已取消', () => {
    const entries = [entry(1, 'confirmed'), entry(2, 'waitlisted'), entry(3, 'cancelled'), entry(4, 'waitlisted')];
    expect(waitlistPosition(entries, 4)).toBe(2);
    expect(waitlistPosition(entries, 1)).toBeNull();
  });
});

describe('開賽名單', () => {
  it('未報到的正取記未到，已報到的候補補上空位', () => {
    const entries = [
      entry(1, 'confirmed', { checkedIn: true }),
      entry(2, 'confirmed'),
      entry(3, 'confirmed', { reserved: true }),
      entry(4, 'waitlisted', { checkedIn: true }),
      entry(5, 'waitlisted', { checkedIn: true }),
      entry(6, 'waitlisted'),
    ];
    const plan = buildRoster(entries, 3);
    expect(plan.noShows).toEqual([2]);
    expect(plan.promoted).toEqual([4]);
    expect(plan.participants).toEqual([1, 3, 4]);
  });

  it('候補未報到不會入場', () => {
    const plan = buildRoster([entry(1, 'confirmed', { checkedIn: true }), entry(2, 'waitlisted')], 4);
    expect(plan.participants).toEqual([1]);
    expect(plan.promoted).toEqual([]);
  });
});
