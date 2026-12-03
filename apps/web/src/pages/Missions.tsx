import type { MemberMissionView } from '@funplanet/shared';
import { useState } from 'react';
import { MISSION_CATEGORIES, MissionList, missionCategory, type MissionCategory } from '../components/MissionList';
import styles from './Missions.module.css';
import { PassSectionHead } from '../components/PlayerPass';

/** 點數商城的「任務」頁籤：分類篩選、目前任務、已完成 */
export function MissionsPanel({ missions: all }: { missions: MemberMissionView[] }) {
  const [category, setCategory] = useState<MissionCategory | 'all'>('all');
  const inCategory = all.filter((m) => category === 'all' || missionCategory(m) === category);
  // 做完的任務從「目前任務」移到下面的「已完成」；分類同時套用在兩區
  const open = inCategory.filter((m) => !m.completed);
  const done = inCategory.filter((m) => m.completed);
  const label = category === 'all' ? '' : MISSION_CATEGORIES.find((c) => c.value === category)!.label;

  return (
    <>
      {all.length > 0 && (
        <div className={styles.filters} role="group" aria-label="任務分類">
          {[{ value: 'all' as const, label: '全部' }, ...MISSION_CATEGORIES].map((c) => (
            <button
              key={c.value}
              type="button"
              className={styles.filter}
              aria-pressed={category === c.value}
              aria-controls="missions-results"
              onClick={() => setCategory(c.value)}
            >
              <span>{c.label}</span>
              <span className={`${styles.filterCount} num`}>{all.filter((m) => c.value === 'all' || missionCategory(m) === c.value).length}</span>
            </button>
          ))}
        </div>
      )}
      <div id="missions-results">
        <section className="section" aria-labelledby="missions-heading">
          <div className={styles.sectionHeading}>
            <PassSectionHead id="missions-heading" en="Missions" zh="目前任務" />
            <span>{open.length} 個任務</span>
          </div>
          {open.length > 0 ? (
            <MissionList missions={open} />
          ) : (
            <p className="muted" role="status">
              {category === 'all'
                ? done.length > 0
                  ? '目前的任務都完成了，之後再來看看新任務。'
                  : '目前沒有開放的任務，之後再來看看。'
                : done.length > 0
                  ? `「${label}」的任務都完成了，之後再來看看新任務。`
                  : `「${label}」目前沒有開放的任務，之後再來看看。`}
            </p>
          )}
        </section>
        {done.length > 0 && (
          <section className="section" aria-labelledby="missions-done-heading">
            <div className={styles.sectionHeading}>
              <PassSectionHead id="missions-done-heading" en="Cleared" zh="已完成" />
              <span>{done.length} 個任務</span>
            </div>
            <MissionList missions={done} />
          </section>
        )}
      </div>
    </>
  );
}
