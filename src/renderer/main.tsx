import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { LanguageProvider } from './i18n';
// Bundled offline via @fontsource (OFL-1.1) — Vite emits woff2/woff
// subsets into dist/assets; no CDN, no network at runtime.
//  - Source Serif 4: primary English UI face (400/600/700, tabular nums)
//  - Playfair Display: display headings / wordmark (600/700)
//  - Hind Siliguri: Bengali (400/500/600/700)
import '@fontsource/source-serif-4/400.css';
import '@fontsource/source-serif-4/600.css';
import '@fontsource/source-serif-4/700.css';
import '@fontsource/playfair-display/600.css';
import '@fontsource/playfair-display/700.css';
import '@fontsource/hind-siliguri/400.css';
import '@fontsource/hind-siliguri/500.css';
import '@fontsource/hind-siliguri/600.css';
import '@fontsource/hind-siliguri/700.css';
import './styles.css';

// v0.3.0 is light-only: force the light theme before first paint and
// migrate any stored dark preference so it can never resurrect.
try {
  document.documentElement.dataset.theme = 'light';
  if (localStorage.getItem('zorvian.theme') !== 'light')
    localStorage.setItem('zorvian.theme', 'light');
} catch { /* storage unavailable */ }

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <LanguageProvider>
      <App />
    </LanguageProvider>
  </React.StrictMode>,
);
