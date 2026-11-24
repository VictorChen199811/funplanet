const CONTAINER_ID = 'GTM-PN8RVKW4';
/** 容器裡設定的 GA4 評估 ID，只用來在後台停用送出 */
const MEASUREMENT_ID = 'G-V1B3X2TFJ9';

const isAdminPath = (path: string) => path === '/admin' || path.startsWith('/admin/');

/**
 * 後台有會員個資，不追蹤；展示站與本機不混進正式數據。
 * 網址帶 ?c= 是任務領點代碼，不能送到第三方，這次載入就不追蹤。
 */
export function shouldTrack({ hostname, pathname, search }: Pick<Location, 'hostname' | 'pathname' | 'search'>): boolean {
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname.startsWith('funplanet-demo')) return false;
  return !isAdminPath(pathname) && !new URLSearchParams(search).has('c');
}

/** 載入 Google 代碼（GTM 容器，內含 GA4）。換頁由 GA4 的瀏覽記錄事件自動計算 */
export function installAnalytics() {
  if (!shouldTrack(window.location)) return;
  const w = window as Window & { dataLayer?: unknown[] };
  const dataLayer = (w.dataLayer ??= []);
  // GA 每次送出前都會讀這個旗標，從前台按上一頁回到後台時也不會送
  Object.defineProperty(window, `ga-disable-${MEASUREMENT_ID}`, { get: () => isAdminPath(window.location.pathname) });
  // Google 代碼只認 arguments 物件，不能改成陣列
  function gtag(..._args: unknown[]) {
    dataLayer.push(arguments);
  }
  gtag('js', new Date());
  const script = document.createElement('script');
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtm.js?id=${CONTAINER_ID}`;
  document.head.appendChild(script);
}
