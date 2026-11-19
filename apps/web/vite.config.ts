import react from '@vitejs/plugin-react';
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
        globIgnores: ['**/IBMPlexSansTC-*'],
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
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': { target: api, changeOrigin: remote },
      '/uploads': { target: api, changeOrigin: remote },
    },
  },
});
