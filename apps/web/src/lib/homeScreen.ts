const PLAYER_TITLE = 'FUNPLANET Fun星球戰鬥陀螺';

export function applyHomeScreen(admin: boolean) {
  const href = admin ? '/admin.webmanifest' : '/manifest.webmanifest';
  const links = document.querySelectorAll<HTMLLinkElement>('link[rel="manifest"]');
  if (links.length === 0) {
    const link = document.createElement('link');
    link.rel = 'manifest';
    link.href = href;
    document.head.appendChild(link);
  } else {
    links.forEach((link) => {
      link.href = href;
    });
  }
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', admin ? '工作台' : 'FUNPLANET');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', admin ? '#ffffff' : '#070B16');
  const touch = document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]');
  if (touch) touch.href = admin ? '/icons/admin-apple-touch.png' : '/icons/apple-touch-icon.png';
  document.title = admin ? '工作台｜FUNPLANET' : PLAYER_TITLE;
}
