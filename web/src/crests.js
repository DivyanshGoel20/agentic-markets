// Heraldic crests for the four generals (viewBox 0 0 64 64), and shared colours.
export const PLAYERS = ['Neutral', 'Red', 'Green', 'Blue', 'Yellow'];
export const EPITHET = ['', 'the Conqueror', 'the Builder', 'the Merchant', 'the Opportunist'];
export const BLURB = [
  '',
  'Believes the world belongs to whoever takes it. Strikes first, strikes hard.',
  'Grows a mighty economy, upgrades everything, then moves with overwhelming force.',
  'Wins with the market and with deals. Fights only when it pays.',
  'Waits for weakness, strikes the unguarded, and profits from everyone else\'s wars.',
];
export const COLOR = ['#cdbf9c', '#b0352c', '#4f7338', '#2d5590', '#c99a28'];
export const COLOR_DEEP = ['#8a7d5c', '#6e1d17', '#2c4620', '#172f57', '#7a5b12'];
export const COLOR_HI = ['#e6dbbd', '#e0574a', '#79a55a', '#5d88cc', '#f0c14e'];

const shield = (c, d) => `<path d="M32 3 L57 11 V31 C57 46 46 56 32 61 C18 56 7 46 7 31 V11 Z" fill="${c}" stroke="#2a1a0c" stroke-width="2.5"/>
  <path d="M32 7 L53 14 V31 C53 44 44 52 32 57 C20 52 11 44 11 31 V14 Z" fill="none" stroke="${d}" stroke-width="1.5" opacity=".7"/>
  <path d="M32 3 L57 11 V31 C57 46 46 56 32 61" fill="none" stroke="#000" stroke-opacity=".18" stroke-width="5"/>`;

const charge = {
  // crossed swords
  1: `<g stroke="#f6e7c4" stroke-width="3.4" stroke-linecap="round"><path d="M20 44 L44 18"/><path d="M44 44 L20 18"/></g>
      <g stroke="#2a1a0c" stroke-width="1.2" fill="#e9c66a"><path d="M15 43 l8 8 3-3-8-8z"/><path d="M49 43 l-8 8-3-3 8-8z"/></g>`,
  // oak tree
  2: `<path d="M32 50 V36" stroke="#3a2412" stroke-width="4" stroke-linecap="round"/><circle cx="32" cy="27" r="11" fill="#e8dcae"/><circle cx="24" cy="31" r="7" fill="#e8dcae"/><circle cx="40" cy="31" r="7" fill="#e8dcae"/><path d="M22 51 h20" stroke="#e8dcae" stroke-width="3" stroke-linecap="round"/>`,
  // balance scales
  3: `<g stroke="#f2e7c9" stroke-width="2.6" fill="none" stroke-linecap="round"><path d="M32 16 V48"/><path d="M18 22 H46"/><path d="M24 50 H40"/><path d="M18 22 l-6 13 h12 z" fill="#f2e7c9" fill-opacity=".25"/><path d="M46 22 l-6 13 h12 z" fill="#f2e7c9" fill-opacity=".25"/></g><circle cx="32" cy="15" r="3" fill="#f2e7c9"/>`,
  // fox head
  4: `<path d="M18 18 L26 28 L32 26 L38 28 L46 18 L44 34 C42 42 36 47 32 48 C28 47 22 42 20 34 Z" fill="#fbecc4" stroke="#2a1a0c" stroke-width="1.4" stroke-linejoin="round"/><circle cx="27" cy="34" r="1.8" fill="#2a1a0c"/><circle cx="37" cy="34" r="1.8" fill="#2a1a0c"/><path d="M30 41 h4 l-2 2z" fill="#2a1a0c"/>`,
};

export const crest = (p, size = 48) =>
  `<svg viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true">${shield(COLOR[p], COLOR_DEEP[p])}${charge[p] || ''}</svg>`;
