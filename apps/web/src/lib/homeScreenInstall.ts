import { useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

let deferred: BeforeInstallPromptEvent | null = null;
const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((listener) => listener());
}

/** 手機寬度才攔截瀏覽器的安裝提示，改由我們的引導來按。桌面維持瀏覽器自己的行為。 */
export function installHomeScreenListener() {
  window.addEventListener('beforeinstallprompt', (event) => {
    const narrow = window.matchMedia('(max-width: 899px)').matches;
    const phone = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
    if (!narrow && !phone) return;
    event.preventDefault();
    deferred = event as BeforeInstallPromptEvent;
    notify();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notify();
  });
}

export function canPromptInstall() {
  return deferred !== null;
}

export function subscribeInstallPrompt(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export async function promptInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  if (!deferred) return 'unavailable';
  const pending = deferred;
  deferred = null;
  notify();
  await pending.prompt();
  const choice = await pending.userChoice;
  return choice.outcome;
}

export type HomeScreenKind = 'ios-safari' | 'ios-other' | 'android' | 'inapp';

export function homeScreenKind(): HomeScreenKind {
  const ua = navigator.userAgent;
  if (/Line\/|Instagram|FBAN|FBAV|FB_IAB|MicroMessenger/i.test(ua)) return 'inapp';
  const ios = /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);
  if (ios && /CriOS|FxiOS|EdgiOS/i.test(ua)) return 'ios-other';
  if (ios) return 'ios-safari';
  if (/Android/i.test(ua)) return 'android';
  return 'ios-safari';
}

function dismissKey(memberNo: string) {
  return `funplanet.home-screen.dismissed.${memberNo}`;
}

export function homeScreenDismissed(memberNo: string) {
  try {
    return localStorage.getItem(dismissKey(memberNo)) === '1';
  } catch {
    return false;
  }
}

export function rememberHomeScreenDismissed(memberNo: string) {
  try {
    localStorage.setItem(dismissKey(memberNo), '1');
  } catch {
    /* 隱私模式寫不進去時，這次關掉即可 */
  }
}

export function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

export function useMediaQuery(query: string) {
  const [matches, setMatches] = useState(() => window.matchMedia(query).matches);
  useEffect(() => {
    const media = window.matchMedia(query);
    const update = () => setMatches(media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, [query]);
  return matches;
}
