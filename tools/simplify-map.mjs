// Lighter map geometry for smooth panning: simplify the 50m topology but keep every country.
import fs from 'node:fs';
import { presimplify, simplify, quantile } from 'topojson-simplify';
import { quantize } from 'topojson-client';
const src = JSON.parse(fs.readFileSync(new URL('../data/countries-50m.json', import.meta.url)));
const pre = presimplify(src);
let out = simplify(pre, quantile(pre, Number(process.argv[2] || 0.18)));
// drop the per-point weights added by presimplify
for (const arc of out.arcs) for (const p of arc) p.length = 2;
out = quantize(out, 1e5);
fs.writeFileSync(new URL('../web/public/countries-50m.json', import.meta.url), JSON.stringify(out));
const pts = (t) => t.arcs.reduce((s, a) => s + a.length, 0);
console.log('points', pts(src), '->', pts(out), 'bytes', fs.statSync(new URL('../web/public/countries-50m.json', import.meta.url)).size);
