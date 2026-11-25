import { useState } from 'react';
import { thumbnailUrl } from '../lib/thumbnail';
import { Mark } from './Logo';
import styles from './EventThumbnail.module.css';

export function EventThumbnail({ url }: { url: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <span className={styles.thumbnail}>
      {url && url !== failedUrl
        ? <img src={thumbnailUrl(url)} alt="" loading="lazy" onError={() => setFailedUrl(url)} />
        : <span className={styles.placeholder} aria-hidden="true"><Mark className={styles.mark} /></span>}
    </span>
  );
}
