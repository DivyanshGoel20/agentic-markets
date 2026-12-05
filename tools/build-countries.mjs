// Builds data/countries.json from Natural Earth 110m: id, name, tier, resource,
// land neighbours, coastal flag, label point. Run: node tools/build-countries.mjs
import fs from 'node:fs';
import { feature, neighbors } from 'topojson-client';
import { geoCentroid, geoArea } from 'd3-geo';

const topo = JSON.parse(fs.readFileSync(new URL('../data/countries-50m.json', import.meta.url)));
const SKIP = new Set(['Antarctica', 'Siachen Glacier']);
// territories are drawn as part of the country that governs them
const MERGE = {
  Greenland: 'Denmark', 'Faeroe Is.': 'Denmark',
  'Puerto Rico': 'United States of America', Guam: 'United States of America', 'N. Mariana Is.': 'United States of America', 'U.S. Virgin Is.': 'United States of America', 'American Samoa': 'United States of America',
  'Fr. Polynesia': 'France', 'New Caledonia': 'France', 'Wallis and Futuna Is.': 'France', 'St-Martin': 'France', 'St-Barthélemy': 'France', 'St. Pierre and Miquelon': 'France', 'Fr. S. Antarctic Lands': 'France',
  'Hong Kong': 'China', Macao: 'China',
  Bermuda: 'United Kingdom', 'Cayman Is.': 'United Kingdom', 'British Virgin Is.': 'United Kingdom', Anguilla: 'United Kingdom', Montserrat: 'United Kingdom', 'Turks and Caicos Is.': 'United Kingdom', 'Falkland Is.': 'United Kingdom', 'S. Geo. and the Is.': 'United Kingdom', 'Saint Helena': 'United Kingdom', 'Pitcairn Is.': 'United Kingdom', 'Br. Indian Ocean Ter.': 'United Kingdom', 'Isle of Man': 'United Kingdom', Jersey: 'United Kingdom', Guernsey: 'United Kingdom',
  Aruba: 'Netherlands', 'Curaçao': 'Netherlands', 'Sint Maarten': 'Netherlands',
  'Åland': 'Finland',
  'Norfolk Island': 'Australia', 'Indian Ocean Ter.': 'Australia', 'Ashmore and Cartier Is.': 'Australia', 'Heard I. and McDonald Is.': 'Australia',
  'Cook Is.': 'New Zealand', Niue: 'New Zealand',
  'N. Cyprus': 'Cyprus', Somaliland: 'Somalia',
};
// countries too small for the map data: drawn as a marker at this point
const EXTRA = { Tuvalu: [179.2, -8.5] };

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
  Singapore: [3, 'G'], Bahrain: [4, 'O'], Monaco: [4, 'G'], Liechtenstein: [4, 'G'], Malta: [4, 'G'], Andorra: [4, 'G'], 'San Marino': [4, 'G'],
  Vatican: [4, 'G'], Maldives: [4, 'F'], Mauritius: [4, 'F'], Seychelles: [4, 'F'], 'Cabo Verde': [4, 'F'], Comoros: [4, 'F'],
  'São Tomé and Principe': [4, 'F'], Barbados: [4, 'F'], 'Antigua and Barb.': [4, 'G'], Dominica: [4, 'F'], Grenada: [4, 'F'], 'Saint Lucia': [4, 'F'],
  'St. Kitts and Nevis': [4, 'G'], 'St. Vin. and Gren.': [4, 'F'], Samoa: [4, 'F'], Tonga: [4, 'F'], Kiribati: [4, 'F'], 'Marshall Is.': [4, 'S'],
  Micronesia: [4, 'F'], Palau: [4, 'G'], Nauru: [4, 'S'], Tuvalu: [4, 'F'],
};

const DISPLAY = {
  'United States of America': 'United States', 'Dem. Rep. Congo': 'DR Congo', 'Central African Rep.': 'Central African Republic',
  'Dominican Rep.': 'Dominican Republic', 'Eq. Guinea': 'Equatorial Guinea', 'Bosnia and Herz.': 'Bosnia and Herzegovina',
  'S. Sudan': 'South Sudan', 'W. Sahara': 'Western Sahara', 'Falkland Is.': 'Falkland Islands', 'Solomon Is.': 'Solomon Islands',
  Macedonia: 'North Macedonia', 'Antigua and Barb.': 'Antigua and Barbuda', 'St. Kitts and Nevis': 'Saint Kitts and Nevis', 'St. Vin. and Gren.': 'Saint Vincent', 'Marshall Is.': 'Marshall Islands', 'São Tomé and Principe': 'São Tomé and Príncipe', Vatican: 'Vatican City',
};
const SLUG = {
  'United States of America': 'usa', 'United Kingdom': 'uk', 'United Arab Emirates': 'uae', 'Dem. Rep. Congo': 'drcongo',
  'Central African Rep.': 'centralafrica', "Côte d'Ivoire": 'ivorycoast', 'Bosnia and Herz.': 'bosnia', eSwatini: 'eswatini',
  'Antigua and Barb.': 'antigua', 'St. Kitts and Nevis': 'stkitts', 'St. Vin. and Gren.': 'stvincent', 'São Tomé and Principe': 'saotome', 'Marshall Is.': 'marshallislands',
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

const nameIdx = new Map(geoms.map((g, i) => [g.properties.name, i]));
const sovereign = geoms.map((g, i) => i).filter((i) => !SKIP.has(geoms[i].properties.name) && !MERGE[geoms[i].properties.name]);
const parts = new Map(sovereign.map((i) => [i, [i]]));
for (const [t, owner] of Object.entries(MERGE)) if (nameIdx.has(t)) parts.get(nameIdx.get(owner)).push(nameIdx.get(t));
const ownerOf = new Map();
for (const [i, ps] of parts) for (const j of ps) ownerOf.set(j, i);
const order = [...sovereign.map((i) => geoms[i].properties.name), ...Object.keys(EXTRA)];
const newIdx = new Map(sovereign.map((oi, ni) => [oi, ni]));
const missing = [];
const out = order.map((name, ni) => {
  const t = T[name];
  if (!t) missing.push(name);
  const [tier, res] = t || [4, 'F'];
  if (EXTRA[name]) {
    const [lon, lat] = EXTRA[name];
    return { i: ni, id: slug(name), name: DISPLAY[name] || name, geoName: name, geoParts: [], tier, res, coastal: true, neighbors: [], label: [lon, lat], point: true };
  }
  const oi = sovereign[ni];
  const nbs = new Set();
  let isCoastal = false;
  for (const j of parts.get(oi)) {
    for (const k of nb[j]) { const o = ownerOf.get(k); if (o !== undefined && o !== oi) nbs.add(newIdx.get(o)); }
    if (coastal(geoms[j])) isCoastal = true;
  }
  const [lon, lat] = labelPoint(feats[oi]);
  return {
    i: ni, id: slug(name), name: DISPLAY[name] || name, geoName: name, geoParts: parts.get(oi).map((j) => geoms[j].properties.name), iso: geoms[oi].id, tier, res,
    coastal: isCoastal, neighbors: [...nbs].sort((a, b) => a - b), label: [Math.round(lon * 100) / 100, Math.round(lat * 100) / 100],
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
