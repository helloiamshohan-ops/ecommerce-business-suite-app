import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
// Hind Siliguri (OFL-1.1) bundled offline via @fontsource — Vite emits the
// woff2/woff subsets (Bengali + Latin) into dist/assets; no CDN, no network.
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
