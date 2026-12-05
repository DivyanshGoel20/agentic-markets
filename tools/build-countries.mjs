// Builds data/countries.json from Natural Earth 110m: id, name, tier, resource,
// land neighbours, coastal flag, label point. Run: node tools/build-countries.mjs
import fs from 'node:fs';
import { feature, neighbors } from 'topojson-client';
import { geoCentroid, geoArea } from 'd3-geo';

const topo = JSON.parse(fs.readFileSync(new URL('../data/countries-110m.json', import.meta.url)));
const SKIP = new Set(['Antarctica', 'Fr. S. Antarctic Lands']);

// tier: 1 superpower, 2 major, 3 medium, 4 small.  resource: F food, O oil, S steel, G gold
const T = {
  // superpowers
  'United States of America': [1, 'O'], China: [1, 'S'], Russia: [1, 'O'], India: [1, 'F'], Brazil: [1, 'F'],
  Canada: [1, 'G'], Australia: [1, 'G'], 'Saudi Arabia': [1, 'O'], Japan: [1, 'S'], Germany: [1, 'S'],
  // majors
  'United Kingdom': [2, 'G'], France: [2, 'F'], Italy: [2, 'F'], 'South Korea': [2, 'S'], Mexico: [2, 'O'],
  Indonesia: [2, 'F'], Turkey: [2, 'S'], Iran: [2, 'O'], Argentina: [2, 'F'], 'South Africa': [2, 'G'],
  Nigeria: [2, 'O'], Egypt: [2, 'F'], Pakistan: [2, 'F'], Spain: [2, 'F'], Poland: [2, 'S'],
  Kazakhstan: [2, 'O'], Netherlands: [2, 'G'], Switzerland: [2, 'G'], Sweden: [2, 'S'], Norway: [2, 'O'],
  'United Arab Emirates': [2, 'O'], Iraq: [2, 'O'], Chile: [2, 'S'], Peru: [2, 'G'], Taiwan: [2, 'S'],
  Thailand: [2, 'F'], Vietnam: [2, 'F'], Israel: [2, 'G'], Algeria: [2, 'O'], Venezuela: [2, 'O'],
  // mediums
  Ukraine: [3, 'O'], Colombia: [3, 'F'], Philippines: [3, 'F'], Malaysia: [3, 'S'], Bangladesh: [3, 'F'],
  Qatar: [3, 'O'], Kuwait: [3, 'O'], Libya: [3, 'O'], Angola: [3, 'O'], Ecuador: [3, 'O'],
  Belgium: [3, 'S'], Austria: [3, 'S'], Czechia: [3, 'S'], Finland: [3, 'S'], Romania: [3, 'O'],
  Denmark: [3, 'O'], Ireland: [3, 'G'], Portugal: [3, 'F'], Greece: [3, 'F'], 'New Zealand': [3, 'F'],
  Morocco: [3, 'F'], Ethiopia: [3, 'F'], Kenya: [3, 'F'], Ghana: [3, 'G'], Mali: [3, 'G'],
  'Dem. Rep. Congo': [3, 'G'], Tanzania: [3, 'G'], Zambia: [3, 'S'], Sudan: [3, 'G'], Myanmar: [3, 'F'],
  Uzbekistan: [3, 'G'], Mongolia: [3, 'S'], 'Papua New Guinea': [3, 'G'], Bolivia: [3, 'G'], Oman: [3, 'O'],
  Turkmenistan: [3, 'O'], Azerbaijan: [3, 'O'], Hungary: [3, 'S'], Belarus: [3, 'S'],
  Cuba: [3, 'S'], Paraguay: [3, 'F'], Uruguay: [3, 'F'], Guyana: [3, 'O'], Mozambique: [3, 'O'],
  Zimbabwe: [3, 'G'], Botswana: [3, 'G'], Namibia: [3, 'G'], Madagascar: [3, 'F'], Afghanistan: [3, 'S'],
  'North Korea': [3, 'S'], Serbia: [3, 'S'], Slovakia: [3, 'S'], Syria: [3, 'O'], Greenland: [3, 'S'],
  'Sri Lanka': [3, 'F'], Cameroon: [3, 'O'], "Côte d'Ivoire": [3, 'F'], Iceland: [3, 'S'], Luxembourg: [3, 'G'],
  // smalls (resource only)
  Fiji: [4, 'F'], 'W. Sahara': [4, 'S'], Uganda: [4, 'F'], Somalia: [4, 'F'], Chad: [4, 'O'],
  Haiti: [4, 'F'], 'Dominican Rep.': [4, 'G'], Bahamas: [4, 'G'], 'Falkland Is.': [4, 'O'], 'Timor-Leste': [4, 'O'],
  Lesotho: [4, 'F'], Panama: [4, 'G'], 'Costa Rica': [4, 'F'], Nicaragua: [4, 'G'], Honduras: [4, 'G'],
  'El Salvador': [4, 'F'], Guatemala: [4, 'O'], Belize: [4, 'F'], Suriname: [4, 'G'], 'Puerto Rico': [4, 'S'],
  Jamaica: [4, 'S'], Senegal: [4, 'F'], Mauritania: [4, 'S'], Benin: [4, 'G'], Niger: [4, 'G'],
  Togo: [4, 'F'], Guinea: [4, 'S'], 'Guinea-Bissau': [4, 'F'], Liberia: [4, 'S'], 'Sierra Leone': [4, 'G'],
  'Burkina Faso': [4, 'G'], 'Central African Rep.': [4, 'G'], Congo: [4, 'O'], Gabon: [4, 'O'], 'Eq. Guinea': [4, 'O'],
  Malawi: [4, 'F'], eSwatini: [4, 'F'], Burundi: [4, 'F'], Lebanon: [4, 'G'], Palestine: [4, 'F'],
  Gambia: [4, 'F'], Tunisia: [4, 'O'], Jordan: [4, 'S'], Vanuatu: [4, 'G'], Cambodia: [4, 'F'],
  Laos: [4, 'S'], Bhutan: [4, 'G'], Nepal: [4, 'F'], Tajikistan: [4, 'S'], Kyrgyzstan: [4, 'G'],
  Armenia: [4, 'S'], Moldova: [4, 'F'], Lithuania: [4, 'S'], Latvia: [4, 'G'], Estonia: [4, 'O'],
  Bulgaria: [4, 'S'], Albania: [4, 'O'], Croatia: [4, 'G'], 'New Caledonia': [4, 'S'], 'Solomon Is.': [4, 'G'],
  Georgia: [4, 'S'], Brunei: [4, 'O'], Slovenia: [4, 'S'], Eritrea: [4, 'G'], Yemen: [4, 'O'],
  'N. Cyprus': [4, 'F'], Cyprus: [4, 'G'], Djibouti: [4, 'S'], Somaliland: [4, 'G'], Rwanda: [4, 'G'],
  'Bosnia and Herz.': [4, 'S'], Macedonia: [4, 'G'], Montenegro: [4, 'G'], Kosovo: [4, 'S'], 'Trinidad and Tobago': [4, 'O'],
  'S. Sudan': [4, 'O'],
};

const DISPLAY = {
  'United States of America': 'United States', 'Dem. Rep. Congo': 'DR Congo', 'Central African Rep.': 'Central African Republic',
  'Dominican Rep.': 'Dominican Republic', 'Eq. Guinea': 'Equatorial Guinea', 'Bosnia and Herz.': 'Bosnia and Herzegovina',
  'S. Sudan': 'South Sudan', 'W. Sahara': 'Western Sahara', 'Falkland Is.': 'Falkland Islands', 'Solomon Is.': 'Solomon Islands',
  'N. Cyprus': 'Northern Cyprus', Macedonia: 'North Macedonia',
};
const SLUG = {
  'United States of America': 'usa', 'United Kingdom': 'uk', 'United Arab Emirates': 'uae', 'Dem. Rep. Congo': 'drcongo',
  'Central African Rep.': 'centralafrica', "Côte d'Ivoire": 'ivorycoast', 'Bosnia and Herz.': 'bosnia', eSwatini: 'eswatini',
};
const slug = (n) => SLUG[n] || n.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z]/g, '');

const geoms = topo.objects.countries.geometries;
const feats = feature(topo, topo.objects.countries).features;
const nb = neighbors(geoms);

// coastal: owns an arc that no other country shares
const arcUse = new Map();
const walk = (a) => (Array.isArray(a) ? a.forEach(walk) : arcUse.set(a < 0 ? ~a : a, (arcUse.get(a < 0 ? ~a : a) || 0) + 1));
geoms.forEach((g) => walk(g.arcs));
const coastal = (g) => { let c = false; const w = (a) => (Array.isArray(a) ? a.forEach(w) : (arcUse.get(a < 0 ? ~a : a) === 1 && (c = true))); w(g.arcs); return c; };

const labelPoint = (f) => {
  if (f.geometry.type === 'Polygon') return geoCentroid(f);
  let best = null, area = -1;
  for (const p of f.geometry.coordinates) { const pf = { type: 'Polygon', coordinates: p }; const a = geoArea(pf); if (a > area) { area = a; best = pf; } }
  return geoCentroid(best);
};

const kept = [];
geoms.forEach((g, i) => { if (!SKIP.has(g.properties.name)) kept.push(i); });
const newIdx = new Map(kept.map((oi, ni) => [oi, ni]));
const missing = [];
const out = kept.map((oi, ni) => {
  const g = geoms[oi], name = g.properties.name, t = T[name];
  if (!t) missing.push(name);
  const [tier, res] = t || [4, 'F'];
  const [lon, lat] = labelPoint(feats[oi]);
  return {
    i: ni, id: slug(name), name: DISPLAY[name] || name, geoName: name, iso: g.id, tier, res,
    coastal: coastal(g), neighbors: nb[oi].filter((j) => newIdx.has(j)).map((j) => newIdx.get(j)),
    label: [Math.round(lon * 100) / 100, Math.round(lat * 100) / 100],
  };
});
if (missing.length) console.warn('no tier/resource for:', missing.join(', '));
const ids = new Set(); out.forEach((c) => { if (ids.has(c.id)) throw new Error('dup slug ' + c.id); ids.add(c.id); });

const OUT = { 1: 4, 2: 3, 3: 2, 4: 1 };
const tot = { F: 0, O: 0, S: 0, G: 0 }, cnt = { F: 0, O: 0, S: 0, G: 0 }, tiers = { 1: 0, 2: 0, 3: 0, 4: 0 };
out.forEach((c) => { tot[c.res] += OUT[c.tier]; cnt[c.res]++; tiers[c.tier]++; });
console.log('countries', out.length, 'tiers', tiers, 'count by res', cnt, 'output by res', tot);
console.log('landlocked (no sea access):', out.filter((c) => !c.coastal).length, '| islands (no land neighbours):', out.filter((c) => !c.neighbors.length).length);
fs.writeFileSync(new URL('../data/countries.json', import.meta.url), JSON.stringify(out));
