import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

// Free PWA install: this build IS the top-level public site, so register
// the service worker (app shell offline, static assets cached; private
// CVs and authenticated responses are never cached — see sw.js). No app
// store, no fee: Android/desktop get the install prompt, iPhone uses
// Share → Add to Home Screen.
if (typeof window !== 'undefined' && 'serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* No service worker on this host yet — the app still works online. */
    });
  });
}

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
