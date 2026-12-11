import { EventEmitter } from 'node:events';

/**
 * 投屏的即時推播：任何成功的寫入都通知所有開著的投屏重新抓資料。
 * 正式環境只有一台 API，所以放在記憶體就夠了。
 * 一次操作常常連續寫好幾筆（例如判分後自動晉級），合併成一次通知。
 */
const DEBOUNCE_MS = 300;

const emitter = new EventEmitter();
// 每台電視一條連線，不要讓 Node 誤報記憶體洩漏
emitter.setMaxListeners(0);
let timer: NodeJS.Timeout | null = null;

export function notifyDisplays() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    emitter.emit('changed');
  }, DEBOUNCE_MS);
  timer.unref();
}

export function onDisplayChange(listener: () => void): () => void {
  emitter.on('changed', listener);
  return () => emitter.off('changed', listener);
}
