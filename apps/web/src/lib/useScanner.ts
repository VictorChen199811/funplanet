import { useEffect, useRef, useState } from 'react';
import { errorMessage } from './api';

interface Detector {
  detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (options: { formats: string[] }) => Detector;
  }
}

/** 相機掃描：優先用瀏覽器內建 BarcodeDetector，沒有時改用 html5-qrcode */
export function useScanner(active: boolean, onCode: (code: string) => void) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fallbackId = 'qr-fallback';
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'native' | 'fallback' | null>(null);
  const handler = useRef(onCode);
  handler.current = onCode;

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    let cleanup = () => {};
    setError(null);

    (async () => {
      try {
        if (window.BarcodeDetector) {
          setMode('native');
          const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
          if (stopped) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          const video = videoRef.current!;
          video.srcObject = stream;
          await video.play();
          const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
          let timer = 0;
          const tick = async () => {
            if (stopped) return;
            try {
              const found = await detector.detect(video);
              if (found[0]) handler.current(found[0].rawValue);
            } catch {
              /* 單一畫格辨識失敗時繼續下一格 */
            }
            timer = window.setTimeout(tick, 200);
          };
          void tick();
          cleanup = () => {
            window.clearTimeout(timer);
            stream.getTracks().forEach((t) => t.stop());
          };
        } else {
          setMode('fallback');
          const { Html5Qrcode } = await import('html5-qrcode');
          if (stopped) return;
          const scanner = new Html5Qrcode(fallbackId, { verbose: false });
          await scanner.start(
            { facingMode: 'environment' },
            {
              fps: 8,
              aspectRatio: 1,
              qrbox: (w, h) => {
                const side = Math.floor(Math.min(w, h) * 0.7);
                return { width: side, height: side };
              },
            },
            (text) => handler.current(text),
            () => {},
          );
          cleanup = () => {
            void scanner.stop().catch(() => {});
          };
          if (stopped) cleanup();
        }
      } catch (err) {
        setError((err as Error).name === 'NotAllowedError' ? '沒有相機權限，請在瀏覽器設定允許使用相機，或改用下方手動輸入。' : `無法開啟相機：${errorMessage(err)}`);
      }
    })();

    return () => {
      stopped = true;
      cleanup();
    };
  }, [active]);

  return { videoRef, fallbackId, error, mode };
}
