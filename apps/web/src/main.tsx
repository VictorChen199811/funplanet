import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { installAnalytics } from './lib/analytics';
import { installHomeScreenListener } from './lib/homeScreenInstall';
import './styles/global.css';

installHomeScreenListener();
if (import.meta.env.PROD) installAnalytics();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' });
  });
}
