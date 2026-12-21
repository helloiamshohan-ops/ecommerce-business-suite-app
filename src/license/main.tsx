import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// Brand fonts bundled offline via @fontsource (all OFL-1.1) — Vite emits
// the woff2/woff subsets into dist/assets; no CDN, no network.
// Playfair Display (brand/headings) + Source Serif 4 (serif text) +
// Hind Siliguri (Bengali + Latin).
import '@fontsource/playfair-display/500.css';
import '@fontsource/playfair-display/700.css';
import '@fontsource/playfair-display/800.css';
import '@fontsource/source-serif-4/400.css';
import '@fontsource/source-serif-4/600.css';
import '@fontsource/source-serif-4/700.css';
import '@fontsource/hind-siliguri/400.css';
import '@fontsource/hind-siliguri/500.css';
import '@fontsource/hind-siliguri/600.css';
import '@fontsource/hind-siliguri/700.css';
import './styles.css';

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root element');
createRoot(root).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
