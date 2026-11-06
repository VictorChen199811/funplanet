/** /admin 的第一份 HTML 就要帶工作台清單。手機加入主畫面時不會採用之後用腳本改掉的清單。 */
export function isAdminDocument(pathname: string) {
  const path = pathname.split('?')[0] ?? '';
  return path === '/admin' || path.startsWith('/admin/');
}

export function rewriteAdminIndexHtml(html: string) {
  let out = html.replace(/(<link rel="apple-touch-icon" href=")[^"]*(")/, '$1/icons/admin-apple-touch.png$2');
  if (out.includes('name="apple-mobile-web-app-title"')) {
    out = out.replace(/(<meta name="apple-mobile-web-app-title" content=")[^"]*(")/, '$1工作台$2');
  } else {
    out = out.replace('</head>', '    <meta name="apple-mobile-web-app-title" content="工作台">\n  </head>');
  }
  out = out.replace(/<title>[^<]*<\/title>/, '<title>工作台</title>');
  if (/<link rel="manifest" href="/.test(out)) {
    out = out.replace(/(<link rel="manifest" href=")[^"]*(")/g, '$1/admin.webmanifest$2');
  } else {
    out = out.replace('</head>', '    <link rel="manifest" href="/admin.webmanifest">\n  </head>');
  }
  return out;
}
