import { useState } from 'react';
import { useScanner } from '../lib/useScanner';
import { ErrorNote } from './marks';
import styles from './ScannerCamera.module.css';

/** 開關相機的按鈕加上取景畫面；掃到的內容交給 onCode */
export function ScannerCamera({ onCode, openLabel = '開啟相機掃描' }: { onCode: (code: string) => void; openLabel?: string }) {
  const [camera, setCamera] = useState(false);
  const scanner = useScanner(camera, onCode);
  return (
    <div className={styles.camera}>
      {camera ? (
        <>
          <video ref={scanner.videoRef} className={styles.video} hidden={scanner.mode !== 'native'} muted playsInline />
          {scanner.mode !== 'native' && <div id={scanner.fallbackId} className={scanner.mode === 'fallback' ? styles.fallback : undefined} />}
          <button type="button" className="btn btn-outline" onClick={() => setCamera(false)}>
            關閉相機
          </button>
        </>
      ) : (
        <button type="button" className="btn" onClick={() => setCamera(true)}>
          {openLabel}
        </button>
      )}
      {scanner.error && <ErrorNote message={scanner.error} />}
    </div>
  );
}
