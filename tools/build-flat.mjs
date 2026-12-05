// Flattens data/countries.json into arrays the deploy script can read.
import fs from 'node:fs';
const c = JSON.parse(fs.readFileSync(new URL('../data/countries.json', import.meta.url)));
const RES = { F: 0, O: 1, S: 2, G: 3 };
const mask = (n) => '0x' + n.reduce((m, j) => m | (1n << BigInt(j)), 0n).toString(16).padStart(64, '0');
const flat = { tier: c.map((x) => x.tier), res: c.map((x) => RES[x.res]), coastal: c.map((x) => x.coastal), mask: c.map((x) => mask(x.neighbors)), ids: c.map((x) => x.id), lat: c.map((x) => Math.round(x.label[1] * 100)), lon: c.map((x) => Math.round(x.label[0] * 100)) };
fs.writeFileSync(new URL('../data/countries.flat.json', import.meta.url), JSON.stringify(flat));
console.log('flat', flat.tier.length);
