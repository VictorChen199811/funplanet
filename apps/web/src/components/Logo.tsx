import { LOGO_VIEWBOX, MARK_PATH, MARK_VIEWBOX, STAR_HOME, STAR_ORBIT, STAR_PATH, WORDMARK_PATH } from '../brand/logoPaths';
import { useReducedMotion } from '../lib/hooks';

interface Props {
  className?: string;
  title?: string;
}

export function Logo({ className, title = 'FUNPLANET' }: Props) {
  return (
    <svg className={className} viewBox={LOGO_VIEWBOX} role="img" aria-label={title}>
      <path fillRule="evenodd" d={`${STAR_PATH} ${MARK_PATH} ${WORDMARK_PATH}`} />
    </svg>
  );
}

export function Mark({ className, title = 'FUNPLANET' }: Props) {
  return (
    <svg className={className} viewBox={MARK_VIEWBOX} role="img" aria-label={title}>
      <path fillRule="evenodd" d={`${STAR_PATH} ${MARK_PATH}`} />
    </svg>
  );
}

const WORDMARK_VIEWBOX = '205 730 1098 104';

export function Wordmark({ className, title = 'FUNPLANET' }: Props) {
  return (
    <svg className={className} viewBox={WORDMARK_VIEWBOX} role="img" aria-label={title}>
      <path fillRule="evenodd" d={WORDMARK_PATH} />
    </svg>
  );
}

/** 載入時星沿環繞一圈；減少動態時星停在原位 */
export function OrbitingMark({ className, label = '載入中' }: Props & { label?: string }) {
  const reduced = useReducedMotion();
  return (
    <svg className={className} viewBox={MARK_VIEWBOX} role="img" aria-label={label}>
      <path fillRule="evenodd" d={MARK_PATH} />
      <g transform={`translate(${STAR_HOME.x} ${STAR_HOME.y})`}>
        <g>
          <path fillRule="evenodd" d={STAR_PATH} transform={`translate(${-STAR_HOME.x} ${-STAR_HOME.y})`} />
          {!reduced && (
            <animateMotion
              path={STAR_ORBIT}
              dur="1.6s"
              begin="0.15s"
              fill="freeze"
              calcMode="spline"
              keyPoints="0;1"
              keyTimes="0;1"
              keySplines="0.45 0 0.2 1"
            />
          )}
        </g>
      </g>
    </svg>
  );
}
