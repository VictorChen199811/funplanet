import { useState } from 'react';
import styles from './EventThumbnail.module.css';

export function EventThumbnail({ url }: { url: string | null }) {
  const [failedUrl, setFailedUrl] = useState<string | null>(null);
  return (
    <span className={styles.thumbnail}>
      {url && url !== failedUrl
        ? <img src={url} alt="" loading="lazy" onError={() => setFailedUrl(url)} />
        : <span className={styles.placeholder}>尚無活動圖</span>}
    </span>
  );
}
