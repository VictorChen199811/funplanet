import { useId } from 'react';
import styles from './PlanetScene.module.css';

/** Decorative orbital scene. Split orbits let the moons pass behind the planet. */
export function PlanetScene() {
  const id = useId();
  const sphere = `${id}-sphere`;
  const shade = `${id}-shade`;
  const halo = `${id}-halo`;
  const moon = `${id}-moon`;
  const surface = `${id}-surface`;
  const back = `${id}-back`;
  const front = `${id}-front`;

  const satellites = (clip: string) => (
    <g clipPath={`url(#${clip})`}>
      <g className={styles.moon}>
        <circle r="12" fill="#e9cd90" opacity=".07" />
        <circle r="6.5" fill={`url(#${moon})`} />
      </g>
      <g className={styles.smallMoon}>
        <circle r="4" fill="#aed8ed" />
        <circle cx="1" cy="1" r="2.5" fill="#6486a5" />
      </g>
    </g>
  );

  return (
    <div className={styles.scene} aria-hidden="true">
      <svg className={styles.art} viewBox="0 0 320 280" fill="none" focusable="false">
        <defs>
          <radialGradient id={sphere} cx="28%" cy="24%" r="80%">
            <stop stopColor="#a4e6ed" />
            <stop offset=".3" stopColor="#429bbd" />
            <stop offset=".64" stopColor="#20527f" />
            <stop offset="1" stopColor="#09182e" />
          </radialGradient>
          <linearGradient id={shade} x1="110" y1="105" x2="208" y2="166" gradientUnits="userSpaceOnUse">
            <stop offset=".25" stopColor="#070e20" stopOpacity="0" />
            <stop offset="1" stopColor="#070e20" stopOpacity=".8" />
          </linearGradient>
          <radialGradient id={halo}>
            <stop offset=".5" stopColor="#49a8d2" stopOpacity=".16" />
            <stop offset="1" stopColor="#49a8d2" stopOpacity="0" />
          </radialGradient>
          <radialGradient id={moon} cx="28%" cy="25%" r="80%">
            <stop stopColor="#fff0c7" />
            <stop offset=".5" stopColor="#d4b67b" />
            <stop offset="1" stopColor="#61533e" />
          </radialGradient>
          <clipPath id={surface}><circle cx="160" cy="140" r="58" /></clipPath>
          <clipPath id={back}><rect width="320" height="140" /></clipPath>
          <clipPath id={front}><rect y="140" width="320" height="140" /></clipPath>
        </defs>

        <circle cx="160" cy="140" r="102" fill={`url(#${halo})`} />
        <g fill="#a7d4e8">
          <circle cx="65" cy="63" r="1.4" opacity=".6" />
          <circle cx="254" cy="204" r="1.2" opacity=".5" />
          <circle cx="98" cy="224" r="1" opacity=".35" />
          <circle cx="235" cy="52" r="1" opacity=".4" />
          <path d="m261 94 1.4 4.6 4.6 1.4-4.6 1.4-1.4 4.6-1.4-4.6-4.6-1.4 4.6-1.4Z" opacity=".7" />
        </g>

        <g transform="rotate(-27 160 140)">
          <ellipse cx="160" cy="140" rx="125" ry="48" stroke="#8fcde4" strokeOpacity=".16" />
          <path d="M47 140a113 38 0 0 1 226 0" stroke="#78c6e0" strokeWidth="8" strokeOpacity=".16" />
          <path d="M47 140a113 38 0 0 1 226 0" stroke="#a4e3ed" strokeWidth="1.2" strokeOpacity=".55" />
          <path d="M57 140a103 31 0 0 1 206 0" stroke="#d9c28b" strokeOpacity=".4" />
          {satellites(back)}
        </g>

        <g clipPath={`url(#${surface})`}>
          <circle cx="160" cy="140" r="58" fill={`url(#${sphere})`} />
          <g transform="rotate(-27 160 140)" stroke="#b0e1ea">
            <path d="M98 111q61 30 124 0" strokeWidth="9" strokeOpacity=".08" />
            <path d="M96 140q63 30 128 0" strokeWidth="15" strokeOpacity=".07" />
            <path d="M101 168q60 23 119-1" strokeWidth="5" strokeOpacity=".09" />
          </g>
          <circle cx="160" cy="140" r="58" fill={`url(#${shade})`} />
        </g>
        <path d="M107 163a58 58 0 0 1 70-78" stroke="#a4e6ed" strokeOpacity=".5" strokeWidth="1.2" strokeLinecap="round" />

        <g transform="rotate(-27 160 140)">
          <path d="M273 140a113 38 0 0 1-226 0" stroke="#78c6e0" strokeWidth="8" strokeOpacity=".3" />
          <path d="M273 140a113 38 0 0 1-226 0" stroke="#b4e9f3" strokeWidth="1.5" strokeOpacity=".9" />
          <path d="M263 140a103 31 0 0 1-206 0" stroke="#d9c28b" strokeOpacity=".65" />
          {satellites(front)}
        </g>
      </svg>
    </div>
  );
}
