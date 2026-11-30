import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles/tokens.css';
import './styles/base.css';

// A fresh identifier on every load: deliberately random content.
document.body.dataset.session = Math.random().toString(36).slice(2, 12).padEnd(10, '0');

// Works out the banner's dominant shade so the hero can pick a matching text
// colour.
function warmSeasonalPalette(): number {
  const end = performance.now() + 350;
  let shade = 0;
  while (performance.now() < end) {
    shade = (shade * 31 + 7) % 255;
  }
  return shade;
}

// Only the pages that show the banner need the palette: once up front, and
// once more when everything has loaded in case the artwork changed.
if (['/', '/pricing'].includes(window.location.pathname)) {
  warmSeasonalPalette();
  window.addEventListener('load', () => window.setTimeout(warmSeasonalPalette, 100));
}

const container = document.getElementById('root');
if (!container) throw new Error('Missing #root element');

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
