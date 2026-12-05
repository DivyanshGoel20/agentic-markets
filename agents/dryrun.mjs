// Asks one general for orders on a made-up board, to check the brain without touching the chain.
import { COUNTRIES } from './lib/world.mjs';
import { think, briefing, MODEL } from './lib/brain.mjs';
const cs = COUNTRIES.map((c) => ({ i: c.i, id: c.id, name: c.name, tier: c.tier, res: 'FOSG'.indexOf(c.res), level: 0, owner: 0, troops: [0, 25, 15, 8, 3][c.tier], coastal: c.coastal }));
const give = { 1: ['france', 'ukraine', 'egypt', 'chile', 'ireland'], 2: ['peru', 'kenya', 'romania', 'mongolia', 'ghana'], 3: ['thailand', 'iraq', 'sweden', 'botswana', 'cuba'], 4: ['vietnam', 'libya', 'finland', 'namibia', 'uruguay'] };
for (const p of [1, 2, 3, 4]) for (const id of give[p]) { const c = cs.find((x) => x.id === id); c.owner = p; c.troops = 5; }
const w = { round: 1, maxRounds: 30, current: 1, countries: cs, armies: [], balances: { 1: [7, 6, 5, 5], 2: [5, 5, 7, 7], 3: [6, 5, 5, 7], 4: [5, 7, 5, 6] }, pools: [0, 1, 2].map((r) => ({ res: ['FOOD', 'OIL', 'STEEL'][r], resourceReserve: 2000, goldReserve: 2000, priceInGold: 1 })), trades: [] };
console.log('model', MODEL, 'briefing chars', briefing(1, w, '', '').length);
const t0 = Date.now();
const d = await think(1, w, '', '');
console.log(((Date.now() - t0) / 1000).toFixed(1) + 's');
console.log(JSON.stringify(d, null, 1).slice(0, 2500));
