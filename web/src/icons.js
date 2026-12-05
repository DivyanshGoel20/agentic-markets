// Hand-drawn style emblems for resources and units, as SVG strings (viewBox 0 0 32 32).
export const RES_COLORS = ['#7c9a3c', '#2b2b30', '#7d8a96', '#d9a63a'];

export const resIcon = (r) =>
  [
    // FOOD: wheat sheaf
    `<g fill="none" stroke="#6b5a1e" stroke-width="1.4" stroke-linecap="round"><path d="M16 29V9"/><path d="M16 22c-4-1-6-4-6-7 3 0 6 3 6 7zM16 22c4-1 6-4 6-7-3 0-6 3-6 7zM16 15c-3-1-5-3-5-6 3 0 5 2 5 6zM16 15c3-1 5-3 5-6-3 0-5 2-5 6z" fill="#e0b84c"/><path d="M16 9c-1.6-1.4-1.6-4 0-6 1.6 2 1.6 4.6 0 6z" fill="#e0b84c"/></g>`,
    // OIL: drop
    `<path d="M16 3c5 7 9 11.5 9 17a9 9 0 0 1-18 0c0-5.5 4-10 9-17z" fill="#26262c" stroke="#0e0e10" stroke-width="1.2"/><path d="M11.5 20.5a5 5 0 0 0 3.5 5" stroke="#8c8c99" stroke-width="1.8" fill="none" stroke-linecap="round"/>`,
    // STEEL: anvil
    `<path d="M4 10h18c0 3 3 4 6 4v2c-4 0-7 0-9 2l-1 4h3v3H9v-3h3l-1-4c-3-1-6-3-7-8z" fill="#8a96a3" stroke="#3d4650" stroke-width="1.2" stroke-linejoin="round"/><path d="M6 11h14" stroke="#c9d2db" stroke-width="1.2"/>`,
    // GOLD: coin
    `<circle cx="16" cy="16" r="12" fill="#e8b94a" stroke="#8a5f12" stroke-width="1.5"/><circle cx="16" cy="16" r="8.5" fill="none" stroke="#b07f1c" stroke-width="1.2"/><path d="M16 10.5l1.7 3.5 3.8.5-2.8 2.6.7 3.8-3.4-1.9-3.4 1.9.7-3.8-2.8-2.6 3.8-.5z" fill="#fff0b8" stroke="#a5741a" stroke-width=".6"/>`,
  ][r];

export const resSvg = (r, size = 16) => `<svg viewBox="0 0 32 32" width="${size}" height="${size}" aria-hidden="true">${resIcon(r)}</svg>`;

// units drawn around (0,0), about 26px wide
export const unitShape = (mode, color) =>
  mode === 1
    ? // ship
      `<path d="M-15 2h30l-6 8h-18z" fill="#5b3a1e" stroke="#2a1a0c" stroke-width="1.2"/><path d="M-1 1v-20l13 17z" fill="#f7efdc" stroke="#6b5a3c" stroke-width="1"/><path d="M-3 1v-14l-10 11z" fill="${color}" stroke="#2a1a0c" stroke-width="1"/><path d="M-1 -19l6 2-6 2z" fill="${color}"/>`
    : mode === 2
    ? // plane
      `<path d="M0 -14c2 0 3 2 3 5v5l13 6v3l-13-3v7l4 3v2l-7-2-7 2v-2l4-3v-7l-13 3v-3l13-6v-5c0-3 1-5 3-5z" fill="${color}" stroke="#2a1a0c" stroke-width="1.2" stroke-linejoin="round"/>`
    : // marching soldier
      `<circle cx="0" cy="-12" r="4.5" fill="#e8cfa6" stroke="#2a1a0c" stroke-width="1"/><path d="M-5 -14.5h10l-1-3h-8z" fill="${color}" stroke="#2a1a0c" stroke-width=".8"/><path d="M-6 -6c0-2 2-3 6-3s6 1 6 3l1 9h-14z" fill="${color}" stroke="#2a1a0c" stroke-width="1.1"/><path d="M-4 3l-2 8M4 3l2 8" stroke="#2a1a0c" stroke-width="2.4" stroke-linecap="round"/><path d="M7 -8l3 -12" stroke="#5b3a1e" stroke-width="1.6"/>`;
