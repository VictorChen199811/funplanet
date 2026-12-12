import react from '@vitejs/plugin-react';
import { cpSync, existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { isAdminDocument, rewriteAdminIndexHtml } from './src/homeScreenHtml';

function adminHomeScreen(): Plugin {
  return {
    name: 'admin-home-screen',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const url = ctx.originalUrl ?? '';
        return isAdminDocument(url) ? rewriteAdminIndexHtml(html) : html;
      },
    },
  };
}

// 轉播字卡動畫（repo 根目錄的 motion/，HyperFrames 專案）：開發時直接提供，建置時複製到 dist/motion
const MOTION_DIR = fileURLToPath(new URL('../../motion', import.meta.url));
// 只提供播放需要的檔案；renders、tools、.hyperframes 不對外
const MOTION_PUBLIC = /^\/(?:[\w-]+\.html|assets\/.+|embed\/.+)$/;
const MOTION_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.json': 'application/json',
};

function motionAssets(): Plugin {
  return {
    name: 'motion-assets',
    configureServer(server) {
      server.middlewares.use('/motion', (req, res, next) => {
        const rel = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]!));
        const file = join(MOTION_DIR, rel);
        if (!MOTION_PUBLIC.test(rel) || !file.startsWith(MOTION_DIR) || !existsSync(file) || !statSync(file).isFile()) return next();
        res.setHeader('Content-Type', MOTION_TYPES[extname(file)] ?? 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.end(readFileSync(file));
      });
    },
    writeBundle(options) {
      const out = join(options.dir ?? 'dist', 'motion');
      for (const entry of ['assets', 'embed']) cpSync(join(MOTION_DIR, entry), join(out, entry), { recursive: true });
      // 每一支字卡都是根目錄的一個 .html；新增字卡不用再改這裡
      for (const f of readdirSync(MOTION_DIR)) if (MOTION_PUBLIC.test(`/${f}`)) cpSync(join(MOTION_DIR, f), join(out, f));
    },
  };
}

const api = process.env.API_URL ?? 'http://localhost:3000';
// 指向遠端（例如正式站）時要改 Host，Render 才認得是哪個服務
const remote = !/^https?:\/\/localhost[:/]/.test(api);

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      injectRegister: null,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png}'],
        globIgnores: ['**/IBMPlexSansTC-*', 'motion/**'],
      },
      manifest: {
        id: '/',
        name: 'FUNPLANET 戰鬥陀螺',
        short_name: 'FUNPLANET',
        lang: 'zh-TW',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        background_color: '#070B16',
        theme_color: '#070B16',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      devOptions: { enabled: false },
    }),
    adminHomeScreen(),
    motionAssets(),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: api, changeOrigin: remote },
      '/uploads': { target: api, changeOrigin: remote },
    },
  },
});
