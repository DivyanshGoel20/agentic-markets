import { geoNaturalEarth1, geoPath, geoGraticule10 } from 'd3-geo';
import { zoom as d3zoom, zoomIdentity } from 'd3-zoom';
import { select } from 'd3-selection';
import 'd3-transition';
import { easeCubicInOut } from 'd3-ease';
import { merge } from 'topojson-client';
import { resIcon, resSvg, unitShape } from './icons.js';
import { PLAYERS, EPITHET, COLOR, COLOR_DEEP, COLOR_HI, crest } from './crests.js';
import { client, sepoliaChain, loadAll, readWorld, syncEvents, generalName, RES, TIER, MODE, ROMAN, esc, U } from './data.js';
import { createWalletClient, custom } from 'viem';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const { topo, countries, games, gameId, dep, abi } = await loadAll();
$('#ens-root').textContent = dep.ensName;
document.title = `${dep.title || 'The War'} · Samrajya`;
$('#game-pick').innerHTML = games.map((g) => `<option value="${g.id}" ${g.id === gameId ? 'selected' : ''}>${esc(g.title)} · ${esc(g.ensName)}</option>`).join('');
$('#game-pick').onchange = (e) => { location.search = `?game=${e.target.value}`; };
const N = countries.length;

// one map feature per country (territories merged into the country that governs them)
const geomByName = new Map(topo.objects.countries.geometries.map((g) => [g.properties.name, g]));
const feats = countries.map((c) => {
  const gs = (c.geoParts || []).map((n) => geomByName.get(n)).filter(Boolean);
  return { c, geometry: gs.length ? merge(topo, gs) : null };
});

let state = null;
const events = [];
const ev = { lastBlock: BigInt(dep.block) };
let tilt = 0, tiltTarget = 0, forcedTilt = false, follow = true, zt = zoomIdentity;
const SQ = 0.6, LIFT = 12;
const priceHist = [[1], [1], [1]];
const openMats = new Set();
const memos = {};
let liveStatus = null;
let stepStatus = null;
let reactRun = 0;
let ensuredRunner = false;
const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const runnerBase = () => (localStorage.getItem('samrajya_runner') || (isLocal ? '' : 'http://localhost:8787')).replace(/\/+$/, '');
const wakeAgents = () => fetch(`${runnerBase()}/api/run-agents`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ gameId }),
}).catch(() => {});

// ------------------------------------------------------------------ map scaffold
const svg = select('#map');
const board = $('#board');
let W = board.clientWidth, H = board.clientHeight;
const proj = geoNaturalEarth1();
const path = geoPath(proj);

svg.html(`
<defs>
  <radialGradient id="ocean" cx=".5" cy=".42" r=".8"><stop offset="0" stop-color="#3f7470"/><stop offset=".7" stop-color="#2a5452"/><stop offset="1" stop-color="#173634"/></radialGradient>
  <pattern id="swell" width="60" height="26" patternUnits="userSpaceOnUse"><path d="M2 14q7-8 14 0t14 0" stroke="#8fb8ae" stroke-width="1" fill="none" opacity=".22"/><path d="M33 4q5-5 10 0t10 0" stroke="#8fb8ae" stroke-width=".8" fill="none" opacity=".16"/></pattern>
  <filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 .3 0 0 0 0 .2 0 0 0 0 .08 0 0 0 .6 0"/></filter>
  <filter id="wash" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".008" numOctaves="3" seed="9"/><feColorMatrix values="0 0 0 0 .45 0 0 0 0 .3 0 0 0 0 .12 0 0 0 .55 0"/></filter>
  <filter id="coast" x="-5%" y="-5%" width="110%" height="110%"><feMorphology operator="dilate" radius="2.2" in="SourceAlpha" result="d"/><feGaussianBlur in="d" stdDeviation="2.4" result="b"/><feFlood flood-color="#cfe4d6" flood-opacity=".55"/><feComposite in2="b" operator="in"/></filter>
  <radialGradient id="vig" cx=".5" cy=".5" r=".75"><stop offset=".62" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#0b0602" stop-opacity=".6"/></radialGradient>
  <g id="rose">
    <circle r="50" fill="none" stroke="#d9c79c" stroke-width="1.1" opacity=".55"/><circle r="42" fill="none" stroke="#d9c79c" stroke-width=".6" opacity=".45"/>
    <path d="M0-62L7-7 0 0-7-7z M0 62L7 7 0 0-7 7z" fill="#e9d9b0" opacity=".8"/><path d="M-62 0L-7-7 0 0-7 7z M62 0L7-7 0 0 7 7z" fill="#e9d9b0" opacity=".5"/>
    <path d="M0-62L-7-7 0 0z M0 62L-7 7 0 0z" fill="#1b3433" opacity=".6"/>
    <text y="-70" text-anchor="middle" font-family="Cinzel" font-weight="700" font-size="14" fill="#e9d9b0">N</text>
  </g>
  ${[0, 1, 2, 3].map((r) => `<g id="res${r}">${resIcon(r)}</g>`).join('')}
  <marker id="arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0L10 5 0 10z" fill="context-stroke"/></marker>
</defs>
<rect width="100%" height="100%" fill="url(#ocean)"/>
<rect width="100%" height="100%" fill="url(#swell)"/>
<g id="world">
  <path id="grat" fill="none" stroke="#9cc3b8" stroke-width=".5" opacity=".16" vector-effect="non-scaling-stroke"/>
  <g id="coastglow"></g>
  <g id="ext"></g>
  <g id="land"></g>
  <g id="borders" style="pointer-events:none"></g>
  <use id="roseUse" href="#rose"/>
</g>
<g id="labels"></g>
<g id="dots"></g>
<g id="routes"></g>
<g id="pieces"></g>
<g id="armies"></g>
<g id="fx"></g>
<rect width="100%" height="100%" fill="url(#vig)" pointer-events="none"/>`);

const gWorld = svg.select('#world'), gLand = svg.select('#land'), gExt = svg.select('#ext');

function layout() {
  W = board.clientWidth; H = board.clientHeight;
  proj.fitExtent([[40, 70], [W - 40, H - 20]], { type: 'MultiPoint', coordinates: [[-168, 76], [178, 76], [-168, -50], [178, -50], [0, 80], [0, -52]] });
  svg.attr('viewBox', `0 0 ${W} ${H}`);
  svg.select('#grat').attr('d', path(geoGraticule10()));
  const withShape = feats.filter((f) => f.geometry);
  gLand.selectAll('path.country').data(withShape, (f) => f.c.i).join('path').attr('class', 'country').attr('d', (f) => path(f.geometry))
    .attr('stroke', '#5a4126').attr('stroke-width', 0.6).attr('vector-effect', 'non-scaling-stroke').attr('stroke-linejoin', 'round')
    .on('mousemove', (e, f) => tip(e, countryTip(f.c.i))).on('mouseleave', untip).on('click', (e, f) => openCard(f.c.i));
  const landD = withShape.map((f) => path(f.geometry)).join(' ');
  // coastline halo: a wide pale stroke under the land (cheap, no filter)
  svg.select('#coastglow').html(`<path d="${landD}" fill="none" stroke="#cfe4d6" stroke-opacity=".28" stroke-width="5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>`);
  gExt.html([3, 2, 1].map((k) => `<path class="ext" data-k="${k}" d="${landD}" fill="${k === 1 ? '#8a6a3f' : '#5e4528'}"/>`).join(''));
  svg.select('#roseUse').attr('transform', `translate(${proj([-150, -38])}) scale(${Math.min(W, H) / 900})`);
  feats.forEach((f) => { f.px = proj(f.c.label); f.area = f.geometry ? path.area(f.geometry) : 0; });
  apply();
}

const cy = () => H / 2;
function toScreen([x, y]) {
  const q = 1 - (1 - SQ) * tilt;
  return [zt.k * x + zt.x, cy() + (zt.k * y + zt.y - cy()) * q - LIFT * tilt];
}
function apply() {
  const q = 1 - (1 - SQ) * tilt;
  gWorld.attr('transform', `matrix(${zt.k},0,0,${zt.k * q},${zt.x},${cy() + (zt.y - cy()) * q - LIFT * tilt})`);
  gExt.style('display', tilt > 0.01 ? null : 'none').attr('opacity', tilt);
  if (tilt > 0.01) gExt.selectAll('path.ext').attr('transform', function () { return `translate(0,${(+this.dataset.k * LIFT * tilt) / 3 / (zt.k * q)})`; });
  overlays();
}
let zoomRaf = 0;
const zoomer = d3zoom().scaleExtent([1, 14]).on('zoom', (e) => {
  zt = e.transform;
  const want = zt.k > 2.4 ? 1 : 0;
  if (want !== tiltTarget) animateTilt(want);
  if (!zoomRaf) zoomRaf = requestAnimationFrame(() => { zoomRaf = 0; apply(); });
});
svg.call(zoomer).on('dblclick.zoom', null);
let tiltRaf;
function animateTilt(to) {
  tiltTarget = to; cancelAnimationFrame(tiltRaf);
  const from = tilt, t0 = performance.now();
  const step = (t) => { const p = Math.max(0, Math.min(1, (t - t0) / 700)); tilt = from + (to - from) * easeCubicInOut(p); apply(); if (p < 1) tiltRaf = requestAnimationFrame(step); };
  tiltRaf = requestAnimationFrame(step);
}
function flyTo(i, k = 3.4) {
  const f = feats[i]; if (!f?.px) return;
  const [x, y] = f.px;
  svg.transition().duration(1500).ease(easeCubicInOut).call(zoomer.transform, zoomIdentity.translate(W / 2 - k * x, H / 2 - k * y).scale(k));
}
new ResizeObserver(layout).observe(board);

// ------------------------------------------------------------------ pieces, labels, armies
const NEUTRAL_FILL = ['#e8dcb0', '#ddd5c2', '#d8dccb', '#eedba5'];
function paint() {
  if (!state) return;
  gLand.selectAll('path.country').attr('fill', (f) => {
    const c = state.countries[f.c.i];
    return c.owner ? COLOR[c.owner] : NEUTRAL_FILL[c.res];
  });
  const owned = feats.filter((f) => f.geometry && state.countries[f.c.i].owner);
  svg.select('#borders').selectAll('path').data(owned, (f) => f.c.i).join('path').attr('d', (f) => path(f.geometry))
    .attr('fill', 'none').attr('stroke', (f) => COLOR_DEEP[state.countries[f.c.i].owner]).attr('stroke-width', 1.6).attr('vector-effect', 'non-scaling-stroke').attr('opacity', 0.9);
}

function roundPos() {
  if (!state) return 0;
  const idx = state.order.indexOf(state.current);
  return state.round + Math.max(0, idx) / 4;
}

let dataVersion = 0;
// cheap per-frame update: only positions change while panning/zooming
function moveOverlays() {
  svg.select('#labels').selectAll('text').attr('transform', (f) => { const [x, y] = toScreen(f.px); return `translate(${x},${y + 26})`; });
  svg.select('#dots').selectAll('circle').attr('cx', (f) => toScreen(f.px)[0]).attr('cy', (f) => toScreen(f.px)[1]);
  svg.select('#pieces').selectAll('g.piece').attr('transform', (c) => { const [x, y] = toScreen(feats[c.i].px); return `translate(${x},${y})`; });
  moveArmies();
}

function chipStack(c, k) {
  const owned = c.owner > 0;
  const r = (owned ? 11 : 8) * Math.min(1.3, 0.85 + k * 0.12);
  const n = owned ? 1 + Math.min(4, Math.floor(c.troops / 10)) : 1;
  const col = COLOR[c.owner], deep = COLOR_DEEP[c.owner];
  let g = `<ellipse cx="0" cy="${r * 0.35}" rx="${r + 3}" ry="${r * 0.5}" fill="#000" opacity=".35"/>`;
  for (let j = 0; j < n; j++) {
    const y = -j * 4;
    g += `<ellipse cx="0" cy="${y + 2}" rx="${r}" ry="${r * 0.55}" fill="${deep}"/><ellipse cx="0" cy="${y}" rx="${r}" ry="${r * 0.55}" fill="${owned ? col : '#cfc3a2'}" stroke="${owned ? '#e2bf6e' : '#7d6c4c'}" stroke-width="${owned ? 1.8 : 1.2}"/>`;
  }
  const top = -(n - 1) * 4;
  g += `<text y="${top + 4.2}" text-anchor="middle" fill="${owned ? '#fff4dc' : '#3b2a16'}" style="font-size:${owned ? 12.5 : 10.5}px">${c.troops}</text>`;
  if (c.level) g += `<g transform="translate(0,${r * 0.55 + 9})"><rect x="-11" y="-7" width="22" height="13" rx="3" fill="#2a1a0c" stroke="#e2bf6e" stroke-width="1"/><text y="3.5" text-anchor="middle" fill="#f3d897" style="font-size:9.5px">${ROMAN[c.level]}</text></g>`;
  if (k > 2.6) g += `<g transform="translate(${r + 2},${top - r * 0.4}) scale(.5)"><use href="#res${c.res}" x="-16" y="-16"/></g>`;
  return g;
}

let overlaySig = '';
function overlays() {
  if (!feats[0]?.px) return;
  const k = zt.k;
  const bucket = Math.round(k * 4) / 4;
  const sig = `${bucket}|${state ? state.round + ':' + state.current + ':' + state.armies.length + ':' + dataVersion : ''}`;
  if (sig === overlaySig) { moveOverlays(); return; }
  overlaySig = sig;
  const lab = feats.filter((f) => f.area * k * k > 3200);
  svg.select('#labels').selectAll('text').data(lab, (f) => f.c.i).join('text')
    .attr('class', (f) => `label${state?.countries[f.c.i].owner ? ' owned' : ''}`).attr('text-anchor', 'middle')
    .style('font-size', (f) => `${Math.min(16, 9 + (Math.sqrt(f.area) * k) / 45)}px`)
    .attr('transform', (f) => { const [x, y] = toScreen(f.px); return `translate(${x},${y + 26})`; }).text((f) => f.c.name);
  // tiny nations as clickable dots
  const tiny = feats.filter((f) => f.area * k * k < 40);
  svg.select('#dots').selectAll('circle').data(tiny, (f) => f.c.i).join('circle')
    .attr('cx', (f) => toScreen(f.px)[0]).attr('cy', (f) => toScreen(f.px)[1]).attr('r', 3.4)
    .attr('fill', (f) => (state ? (state.countries[f.c.i].owner ? COLOR[state.countries[f.c.i].owner] : '#efe2c0') : '#efe2c0'))
    .attr('stroke', '#2a1a0c').attr('stroke-width', 1).style('cursor', 'pointer')
    .on('mousemove', (e, f) => tip(e, countryTip(f.c.i))).on('mouseleave', untip).on('click', (e, f) => openCard(f.c.i));
  if (!state) return;
  const show = state.countries.filter((c) => c.owner > 0 || k > 2.8);
  svg.select('#pieces').selectAll('g.piece').data(show, (c) => c.i).join((en) => en.append('g').attr('class', 'piece')
    .on('click', (e, c) => openCard(c.i)).on('mousemove', (e, c) => tip(e, countryTip(c.i))).on('mouseleave', untip))
    .attr('transform', (c) => { const [x, y] = toScreen(feats[c.i].px); return `translate(${x},${y})`; }).html((c) => chipStack(c, k));
  drawArmies();
}

function armyGeometry() {
  const rp = roundPos();
  const arm = state.armies.map((a) => {
    const total = Math.max(1, a.arriveRound - a.sentRound);
    const t = Math.max(0.05, Math.min(0.95, (rp - a.sentRound) / total));
    const p0 = toScreen(feats[a.from].px), p1 = toScreen(feats[a.to].px);
    const d = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2 - d * (a.mode === 2 ? 0.32 : 0.16);
    const pt = (u) => [(1 - u) ** 2 * p0[0] + 2 * (1 - u) * u * mx + u * u * p1[0], (1 - u) ** 2 * p0[1] + 2 * (1 - u) * u * my + u * u * p1[1]];
    const war = a.targetOwner > 0 && a.targetOwner !== a.owner;
    return { ...a, d: `M${p0[0]},${p0[1]}Q${mx},${my} ${p1[0]},${p1[1]}`, at: pt(t), war, end: p1 };
  });
  return arm;
}

// positions only (every frame while moving)
function moveArmies() {
  if (!state) return;
  const arm = armyGeometry();
  const byId = new Map(arm.map((a) => [a.id, a]));
  svg.select('#routes').selectAll('g').each(function (a) { const g = byId.get(a.id); if (!g) return; this.querySelector('path')?.setAttribute('d', g.d); const r = this.querySelector('circle'); if (r) { r.setAttribute('cx', g.end[0]); r.setAttribute('cy', g.end[1]); } });
  svg.select('#armies').selectAll('g.army').attr('transform', (a) => { const g = byId.get(a.id); return g ? `translate(${g.at[0]},${g.at[1]})` : null; });
}

// full rebuild (when the armies change)
function drawArmies() {
  if (!state) return;
  const arm = armyGeometry();
  svg.select('#routes').selectAll('g').data(arm, (a) => a.id).join('g').html((a) => `
    <path d="${a.d}" fill="none" stroke="${a.war ? '#ff6b57' : COLOR_HI[a.owner]}" stroke-width="${a.war ? 3.2 : 2.4}" stroke-dasharray="${a.mode === 1 ? '2 7' : a.mode === 2 ? '10 6' : '6 5'}" stroke-linecap="round" marker-end="url(#arrow)" opacity=".95"/>
    ${a.war ? `<circle cx="${a.end[0]}" cy="${a.end[1]}" r="16" fill="none" stroke="#ff6b57" stroke-width="2" class="target-ring"/>` : ''}`);
  svg.select('#armies').selectAll('g.army').data(arm, (a) => a.id).join('g').attr('class', 'army')
    .attr('transform', (a) => `translate(${a.at[0]},${a.at[1]})`)
    .on('mousemove', (e, a) => tip(e, armyTip(a))).on('mouseleave', untip)
    .html((a) => `<g class="bob">${unitShape(a.mode, COLOR[a.owner])}</g><g transform="translate(17,-17)"><rect x="-13" y="-10" width="${a.war ? 46 : 26}" height="19" rx="5" fill="${a.war ? '#5a140f' : '#f4e8cc'}" stroke="${a.war ? '#ffb4a6' : COLOR[a.owner]}" stroke-width="1.6"/><text x="0" y="4" text-anchor="middle" fill="${a.war ? '#fff4dc' : '#26190d'}">${a.troops}</text>${a.war ? `<text x="20" y="4" text-anchor="middle" fill="#ffd2c8" style="font-size:10px">R${a.arriveRound}</text>` : ''}</g>`);
}

// ------------------------------------------------------------------ tooltips + card
function tip(e, html) { const t = $('#tooltip'); t.hidden = false; t.innerHTML = html; t.style.left = `${Math.min(e.clientX + 16, innerWidth - 300)}px`; t.style.top = `${e.clientY + 16}px`; }
function untip() { $('#tooltip').hidden = true; }
function countryTip(i) {
  const C = countries[i];
  if (!state) return `<b>${esc(C.name)}</b>`;
  const c = state.countries[i];
  return `<b>${esc(C.name)}</b> · ${TIER[c.tier]}<br>${resSvg(c.res, 14)} makes <b>${(5 - c.tier) + c.level}</b> ${RES[c.res]} a turn${c.level ? ` (level ${ROMAN[c.level]})` : ''}<br>${c.owner ? `<span style="color:${COLOR[c.owner]}">●</span> ${PLAYERS[c.owner]} · ` : 'Unclaimed · '}${c.troops} troops<br><small>${C.id}.${esc(dep.ensName)}</small>`;
}
function armyTip(a) {
  const C = (i) => esc(countries[i].name);
  return `<b>army${a.id}.${PLAYERS[a.owner].toLowerCase()}.${esc(dep.ensName)}</b><br>${a.troops} ${PLAYERS[a.owner]} troops ${MODE[a.mode]}<br>${C(a.from)} → ${C(a.to)}${a.war ? ` · <b style="color:#b0352c">declared war</b>` : ''}<br>lands in round ${a.arriveRound}`;
}

async function openCard(i) {
  const C = countries[i];
  const card = $('#card');
  const name = `${C.id}.${dep.ensName}`;
  card.hidden = false;
  card.innerHTML = `<button class="x" aria-label="Close">×</button><h3>${esc(C.name)}</h3><div class="ensname">${esc(name)}</div><dl id="cc"><dt>ENS</dt><dd>reading records…</dd></dl>`;
  card.querySelector('.x').onclick = () => (card.hidden = true);
  const keys = ['owner', 'troops', 'resource', 'tier', 'level', 'output', 'upgradeCost', 'orders'];
  try {
    // every record is read through ENS name resolution (Universal Resolver), not from the game directly
    const vals = await Promise.all(keys.map((k) => client.getEnsText({ name, key: k, universalResolverAddress: '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe' }).catch(() => null)));
    const holder = await client.getEnsAddress({ name, universalResolverAddress: '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe' }).catch(() => null);
    const label = { owner: 'Ruler', troops: 'Garrison', resource: 'Produces', tier: 'Class', level: 'Level', output: 'Per turn', upgradeCost: 'Next upgrade', orders: 'Orders' };
    card.querySelector('#cc').innerHTML = keys.map((k, j) => (vals[j] ? `<dt>${label[k]}</dt><dd>${esc(k === 'upgradeCost' ? vals[j] + ' gold' : vals[j])}</dd>` : '')).join('') +
      `<dt>Resolves to</dt><dd>${esc(generalName(holder, dep) || 'the world (unclaimed)')}</dd>`;
    card.insertAdjacentHTML('beforeend', `<div class="links"><a href="https://sepolia.app.ens.domains/${name}" target="_blank" rel="noopener">Open in ENS ↗</a><button class="btn ghost" id="cc-fly" style="height:30px;color:#5a4329">Show on map</button></div>`);
    $('#cc-fly').onclick = () => flyTo(i);
  } catch (e) { card.querySelector('#cc').innerHTML = `<dt>Error</dt><dd>${esc(e.shortMessage || e.message)}</dd>`; }
}

// ------------------------------------------------------------------ panels
function renderTop() {
  if (!state) return;
  $('#round').textContent = state.started ? (state.maxRounds && state.round > state.maxRounds ? state.maxRounds : state.round) : '–';
  $('#of').textContent = state.maxRounds ? ` of ${state.maxRounds}` : '';
  const total = state.maxRounds || 30;
  $('#pips').innerHTML = Array.from({ length: total }, (_, i) => `<i class="${i + 1 < state.round ? 'done' : i + 1 === state.round ? 'now' : ''}"></i>`).join('');
  const alive = (p) => state.countries.some((c) => c.owner === p) || state.armies.some((a) => a.owner === p);
  const seals = (state.order.length ? state.order : [1, 2, 3, 4]).map((p) => `<div class="seal ${state.current === p && !state.finished ? 'now' : ''} ${state.started && !alive(p) ? 'dead' : ''}" style="--c:${COLOR_HI[p]}" title="${PLAYERS[p]}">${crest(p, 34)}</div>`).join('');
  const now = !state.started
    ? 'The generals are taking their seats'
    : state.finished
      ? `<b style="color:${COLOR_HI[state.winner]}">${PLAYERS[state.winner]}</b> rules the world`
      : state.paused
        ? `<span class="paused-pill">❚❚ Paused</span> <b style="color:${COLOR_HI[state.current]}">${PLAYERS[state.current]}</b> moves next`
        : stepStatus
          ? stepStatus
          : liveStatus && liveStatus.game?.toLowerCase() === dep.game.toLowerCase() && Date.now() - liveStatus.at < 60_000
            ? `<b style="color:${COLOR_HI[liveStatus.player]}">${esc(liveStatus.detail)}</b><span class="dots"></span>`
            : `<b style="color:${COLOR_HI[state.current]}">${PLAYERS[state.current]}</b> is planning<span class="dots"></span>`;
  $('#order').innerHTML = seals + `<span class="now-txt">${now}</span>`;
  const wars = state.armies.filter((a) => a.targetOwner > 0 && a.targetOwner !== a.owner);
  $('#wars').innerHTML = wars.map((a) => `<span class="war" data-c="${a.to}">${crest(a.owner, 18)} ${PLAYERS[a.owner]} ⚔ ${PLAYERS[a.targetOwner]} · ${esc(countries[a.to].name)} <small>strikes round ${a.arriveRound}</small></span>`).join('');
  document.querySelectorAll('#wars .war').forEach((el) => (el.onclick = () => flyTo(+el.dataset.c)));
}

function renderRail() {
  if (!state) return;
  $('#rail').innerHTML = [1, 2, 3, 4].map((p) => {
    const mine = state.countries.filter((c) => c.owner === p);
    const inc = [0, 0, 0, 0];
    mine.forEach((c) => (inc[c.res] += (5 - c.tier) + c.level));
    const troops = mine.reduce((s, c) => s + c.troops, 0) + state.armies.filter((a) => a.owner === p).reduce((s, a) => s + a.troops, 0);
    const bal = state.balances[p];
    const now = state.started && !state.finished && state.current === p;
    const dead = state.started && !mine.length && !state.armies.some((a) => a.owner === p);
    return `<div class="mat parchment ${now ? 'now' : ''} ${dead ? 'dead' : ''} ${openMats.has(p) ? 'open' : ''}" data-p="${p}" style="--c:${COLOR[p]};--cd:${COLOR_DEEP[p]}">
      <div class="row1">${crest(p, 40)}<div class="who"><b>${PLAYERS[p]}</b><span>${EPITHET[p]}</span></div>
        <div class="score"><b>${mine.length}</b><span>lands</span></div></div>
      <div class="bar" title="${mine.length} of ${N} countries"><i style="width:${(mine.length / N) * 100}%"></i></div>
      <div class="store">${bal.map((v, r) => `<div class="tok" title="${RES[r]}: ${Math.floor(v)} in store, +${inc[r]} each turn">${resSvg(r, 18)}<b>${Math.floor(v)}</b><small>+${inc[r]}</small></div>`).join('')}</div>
      <div class="more">
        <div class="ens">${PLAYERS[p].toLowerCase()}.${esc(dep.ensName)} · ${troops} troops in the field</div>
        <div class="lands">${mine.map((c) => `<span data-c="${c.i}">${esc(countries[c.i].name)}${c.level ? ' ' + ROMAN[c.level] : ''}</span>`).join('') || '<em>no lands</em>'}</div>
        ${memos[p] ? `<div class="memo">${esc(memos[p])}</div>` : ''}
      </div></div>`;
  }).join('');
  document.querySelectorAll('.mat').forEach((el) => {
    el.onclick = (e) => {
      const land = e.target.closest('[data-c]');
      if (land) { flyTo(+land.dataset.c); return; }
      const p = +el.dataset.p; openMats.has(p) ? openMats.delete(p) : openMats.add(p); renderRail();
    };
  });
}

const cname = (i) => esc(countries[i]?.name ?? `#${i}`);
function line(e) {
  const a = e.a;
  switch (e.name) {
    case 'Battle': return a.captured ? `<b>${PLAYERS[a.attacker]}</b> takes <b>${cname(a.country)}</b> from ${a.defender ? PLAYERS[a.defender] : 'its garrison'} (${a.attackTroops} vs ${a.defendTroops})` : `${a.defender ? PLAYERS[a.defender] : 'The garrison'} holds <b>${cname(a.country)}</b> against ${PLAYERS[a.attacker]} (${a.attackTroops} vs ${a.defendTroops})`;
    case 'ArmySent': return `${a.troops} troops ${MODE[a.mode]} ${cname(a.from)} → <b>${cname(a.to)}</b>, lands round ${a.arriveRound}`;
    case 'WarDeclared': return `<b style="color:#8c1d16">declares war</b> on ${PLAYERS[a.defender]} over <b>${cname(a.country)}</b>, strike in round ${a.strikeRound}`;
    case 'Built': return `raises ${a.troops} troops in ${cname(a.country)}`;
    case 'Upgraded': return `upgrades ${cname(a.country)} to level ${ROMAN[a.level]}`;
    case 'Swapped': return `trades ${(Number(a.amountIn) / U).toFixed(1)} ${RES[a.tokenIn]} for ${(Number(a.amountOut) / U).toFixed(1)} ${RES[a.tokenOut]} on the exchange`;
    case 'TradeResolved': return `deal #${a.id} ${['open', 'closed', 'refused', 'fell through'][a.status] || 'updated'}`;
    case 'DealClosing': return `land deal #${a.id} accepted, closes round ${a.closeRound}`;
    case 'Eliminated': return `<b>${PLAYERS[a.player]}</b> has fallen`;
    default: return '';
  }
}
let feedSig = '';
function renderFeed() {
  const sig = events.length + ':' + (state?.round ?? 0);
  if (sig === feedSig) return; feedSig = sig;
  const byTx = new Map();
  for (const e of events) { if (!byTx.has(e.tx)) byTx.set(e.tx, []); byTx.get(e.tx).push(e); }
  const cards = [];
  for (const [tx, evs] of byTx) {
    const th = evs.find((e) => e.name === 'Thought');
    const start = evs.find((e) => e.name === 'GameStarted');
    if (start) cards.push(`<div class="entry"><div class="head">The war begins</div><div class="body">Turn order: ${start.a.order.map((p) => PLAYERS[p]).join(' → ')}${Number(start.a.maxRounds) ? ` · ${start.a.maxRounds} rounds` : ''}</div></div>`);
    if (!th) continue;
    const p = Number(th.a.player);
    const own = evs.filter((e) => !(e.name === 'Battle' && Number(e.a.attacker) !== p));
    const lines = own.map(line).filter(Boolean);
    const war = own.some((e) => e.name === 'WarDeclared');
    let html = `<div class="entry thought ${war ? 'war' : ''}" style="--c:${COLOR[p]};--cd:${COLOR_DEEP[p]}"><div class="head">${crest(p, 20)} ${PLAYERS[p]} · round ${th.a.round}<small><a href="https://sepolia.etherscan.io/tx/${tx}" target="_blank" rel="noopener">tx ↗</a></small></div><div class="body">${esc(th.a.text)}</div>${lines.length ? `<ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>` : ''}</div>`;
    for (const m of evs.filter((e) => e.name === 'Message')) html += `<div class="entry msg" style="--c:${COLOR[m.a.from]};--cd:${COLOR_DEEP[m.a.from]}"><div class="head">${crest(Number(m.a.from), 18)} ${PLAYERS[m.a.from]} to ${Number(m.a.to) ? PLAYERS[m.a.to] : 'the world'}</div><div class="body">${esc(m.a.text)}</div></div>`;
    for (const d of evs.filter((e) => e.name === 'TradeProposed')) html += `<div class="entry msg" style="--c:${COLOR[d.a.from]};--cd:${COLOR_DEEP[d.a.from]}"><div class="head">${crest(Number(d.a.from), 18)} Deal #${d.a.id} · ${PLAYERS[d.a.from]} → ${PLAYERS[d.a.to]}</div><div class="body">${esc(d.a.note || 'An offer')}</div><ul><li>gives ${side(d.a.give, d.a.giveCountries)}</li><li>asks ${side(d.a.want, d.a.wantCountries)}</li></ul></div>`;
    const arrivals = evs.filter((e) => e.name === 'Battle' && Number(e.a.attacker) !== p);
    const byP = {};
    for (const e of arrivals) (byP[e.a.attacker] ||= []).push(e);
    for (const [q, list] of Object.entries(byP)) html += `<div class="entry war" style="--c:${COLOR[q]};--cd:${COLOR_DEEP[q]}"><div class="head">${crest(+q, 18)} ${PLAYERS[q]}'s armies land</div><ul>${list.map((e) => `<li>${line(e)}</li>`).join('')}</ul></div>`;
    cards.push(html);
  }
  $('#feed').innerHTML = cards.reverse().join('') || '<div class="entry"><div class="body">The chronicle is empty. The generals have not spoken yet.</div></div>';
}
const side = (amts, cs) => [...amts.map((v, r) => (Number(v) ? `${v} ${RES[r]}` : '')).filter(Boolean), ...cs.map((c) => cname(c))].join(', ') || 'nothing';

function renderPools() {
  if (!state) return;
  $('#pools').innerHTML = state.pools.map((p, r) => {
    const h = priceHist[r].length > 1 ? priceHist[r] : [1, p.price];
    const lo = Math.min(...h, 0.9), hi = Math.max(...h, 1.1);
    const y = (v) => 44 - ((v - lo) / (hi - lo)) * 40;
    const pts = h.map((v, i) => `${(i / (h.length - 1)) * 100},${y(v)}`).join(' ');
    const ch = ((p.price - 1) * 100).toFixed(1);
    return `<div class="pool"><div class="top"><svg viewBox="0 0 32 32">${resIcon(r)}</svg><b>${RES[r]}</b><span class="px">${p.price.toFixed(3)} <small>gold each · ${ch >= 0 ? '+' : ''}${ch}%</small></span></div>
      <svg class="spark" viewBox="0 0 100 46" preserveAspectRatio="none"><line x1="0" x2="100" y1="${y(1)}" y2="${y(1)}" stroke="#a88a52" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/><polyline points="${pts}" fill="none" stroke="#6b3d16" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>
      <div class="res"><span>${Math.round(p.res)} ${RES[r].toLowerCase()} in pool</span><span>${Math.round(p.gold)} gold</span></div>
      ${dep.pools?.[r] ? `<div class="poolname" title="Uniswap v4 Pool ID ${dep.pools[r].poolId}">${esc(dep.pools[r].name)}</div>
      <div class="poollinks"><a href="https://sepolia.app.ens.domains/${dep.pools[r].name}" target="_blank" rel="noopener">ENS ↗</a><a href="https://sepolia.etherscan.io/address/${dep.hook}#events" target="_blank" rel="noopener" title="Every swap in these pools passes the game's gate hook">Swaps ↗</a><a href="https://sepolia.etherscan.io/address/${dep.poolManager}" target="_blank" rel="noopener" title="The Uniswap v4 PoolManager that holds the pool">PoolManager ↗</a></div>` : ''}</div>`;
  }).join('');
}
function rebuildPrices() {
  const R = [[2000, 2000], [2000, 2000], [2000, 2000]];
  for (let r = 0; r < 3; r++) priceHist[r] = [1];
  for (const e of events) {
    if (e.name !== 'Swapped') continue;
    const i = Number(e.a.tokenIn), o = Number(e.a.tokenOut), ain = Number(e.a.amountIn) / U * 0.997, aout = Number(e.a.amountOut) / U;
    if (o === 3) { R[i][0] += ain; R[i][1] -= aout; priceHist[i].push(R[i][1] / R[i][0]); }
    else if (i === 3) { R[o][1] += ain; R[o][0] -= aout; priceHist[o].push(R[o][1] / R[o][0]); }
    else { const g = (ain * R[i][1]) / (R[i][0] + ain); R[i][0] += ain; R[i][1] -= g; R[o][1] += g * 0.997; R[o][0] -= aout; priceHist[i].push(R[i][1] / R[i][0]); priceHist[o].push(R[o][1] / R[o][0]); }
  }
}

function toast(html) { const el = document.createElement('div'); el.className = 'toast parchment'; el.innerHTML = html; $('#toasts').appendChild(el); setTimeout(() => el.remove(), 5200); }
function ring(i, color) {
  const [x, y] = toScreen(feats[i].px);
  svg.select('#fx').append('circle').attr('cx', x).attr('cy', y).attr('r', 6).attr('fill', 'none').attr('stroke', color).attr('stroke-width', 3).transition().duration(1700).attr('r', 70).attr('opacity', 0).remove();
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function react(fresh) {
  const steps = [];
  for (const e of fresh) {
    const a = e.a;
    if (e.name === 'Swapped') {
      const amt = Math.round(Number(a.amountIn) / U);
      steps.push({ txt: `<b style="color:${COLOR_HI[a.player]}">${PLAYERS[a.player]}</b> swapped ${amt} ${RES[a.tokenIn]} → ${RES[a.tokenOut]}` });
    } else if (e.name === 'Built') {
      steps.push({ c: a.country, p: a.player, txt: `<b style="color:${COLOR_HI[a.player]}">${PLAYERS[a.player]}</b> raised ${a.troops} troops in ${cname(a.country)}` });
    } else if (e.name === 'Upgraded') {
      steps.push({ c: a.country, p: a.player, txt: `<b style="color:${COLOR_HI[a.player]}">${PLAYERS[a.player]}</b> upgraded ${cname(a.country)} to ${ROMAN[a.level]}` });
    } else if (e.name === 'WarDeclared') {
      steps.push({ c: a.country, p: a.attacker, txt: `⚔ <b style="color:${COLOR_HI[a.attacker]}">${PLAYERS[a.attacker]}</b> declared war on ${PLAYERS[a.defender]} (${cname(a.country)})` });
    } else if (e.name === 'ArmySent') {
      steps.push({ c: a.to, p: a.player, txt: `<b style="color:${COLOR_HI[a.player]}">${PLAYERS[a.player]}</b> sent ${a.troops} troops ${cname(a.from)} → ${cname(a.to)}` });
    } else if (e.name === 'Battle') {
      steps.push({ c: a.country, p: a.attacker, txt: `<b style="color:${COLOR_HI[a.attacker]}">${PLAYERS[a.attacker]}</b> ${a.captured ? 'captured' : 'attacked'} ${cname(a.country)}` });
    } else if (e.name === 'Message') {
      steps.push({ txt: `💬 <b style="color:${COLOR_HI[a.from]}">${PLAYERS[a.from]}</b>: "${esc(String(a.text).slice(0, 60))}"` });
    } else if (e.name === 'TradeProposed') {
      steps.push({ txt: `🤝 <b style="color:${COLOR_HI[a.from]}">${PLAYERS[a.from]}</b> offered a deal to ${PLAYERS[a.to]}` });
    } else if (e.name === 'Eliminated') {
      steps.push({ txt: `💀 ${PLAYERS[a.player]} has fallen` });
    }
  }
  if (!steps.length) return;
  const runId = ++reactRun;
  for (const s of steps) {
    if (runId !== reactRun) return;
    stepStatus = s.txt;
    renderTop();
    toast(s.txt);
    if (s.c !== undefined) {
      if (follow) flyTo(s.c, 2.8);
      ring(s.c, COLOR_HI[s.p] || '#f3d897');
    }
    await sleep(1300);
  }
  if (runId === reactRun) { stepStatus = null; renderTop(); }
}

// ------------------------------------------------------------------ legend + controls
$('#legend').innerHTML = `<div class="sheet parchment"><h3>How to read the board</h3><div class="grid">
  <div class="item"><svg width="46" height="40" viewBox="-23 -24 46 40">${chipStack({ owner: 1, troops: 24, level: 0, res: 0 }, 1)}</svg><div><b>Garrison.</b> Coloured chips are a general's troops in that country. Taller stacks mean more troops.</div></div>
  <div class="item"><svg width="46" height="40" viewBox="-23 -24 46 40">${chipStack({ owner: 0, troops: 8, level: 0, res: 0 }, 1)}</svg><div><b>Unclaimed land.</b> Grey stones are the neutral garrison you must beat to take it (shown when zoomed in).</div></div>
  <div class="item"><svg width="46" height="40" viewBox="-23 -16 46 34"><rect x="-11" y="-7" width="22" height="13" rx="3" fill="#2a1a0c" stroke="#e2bf6e"/><text y="3.5" text-anchor="middle" fill="#f3d897" font-family="Cinzel" font-size="9.5">II</text></svg><div><b>Upgrade level.</b> Each level (I, II, III) adds one more resource per turn.</div></div>
  <div class="item"><svg width="46" height="40" viewBox="-23 -24 46 40">${unitShape(0, COLOR[2])}</svg><div><b>Army on the march.</b> Soldiers go by land, ships by sea, planes by air. Hover to see its ENS name and landing round.</div></div>
  <div class="item"><svg width="46" height="30" viewBox="0 0 46 30"><path d="M4 22 Q23 2 42 18" fill="none" stroke="#ff6b57" stroke-width="3" stroke-dasharray="10 6"/></svg><div><b>Declared war.</b> A red route is an attack on another general. It is announced and lands no sooner than next round.</div></div>
  <div class="item">${resSvg(0, 26)}${resSvg(1, 26)}${resSvg(2, 26)}${resSvg(3, 26)}<div><b>Resources.</b> Food + Steel raise troops, Oil moves them, Gold buys upgrades. "+3" is what a general earns each turn.</div></div>
  </div><p style="margin:14px 0 0;color:#5a4329">Every country is an ENS name (<i>india.${esc(dep.ensName)}</i>), every trade is a Uniswap v4 swap, and every general plays from a Bloxchain vault that only allows game moves.</p>
  <div style="margin-top:14px;text-align:right"><button class="btn" id="lg-close">Close</button></div></div>`;
$('#lg-close').onclick = () => ($('#legend').hidden = true);
$('#legend').onclick = (e) => { if (e.target.id === 'legend') $('#legend').hidden = true; };
$('#t-legend').onclick = () => ($('#legend').hidden = false);

$('#t-follow').onclick = (e) => { follow = !follow; e.currentTarget.classList.toggle('on', follow); };
const drawer = (btn, el) => { const b = $(btn), d = $(el); b.onclick = () => { d.classList.toggle('closed'); b.classList.toggle('on', !d.classList.contains('closed')); }; };
drawer('#t-chronicle', '#chronicle'); drawer('#t-exchange', '#exchange');
$('#c-close').onclick = () => { $('#chronicle').classList.add('closed'); $('#t-chronicle').classList.remove('on'); };
$('#e-close').onclick = () => { $('#exchange').classList.add('closed'); $('#t-exchange').classList.remove('on'); };

// ------------------------------------------------------------------ commander tx helper + pause / resume
async function sendCommanderTx(functionName, args) {
  if (!window.ethereum) throw new Error('Connect the commander wallet (e.g. MetaMask) first');
  const wallet = createWalletClient({ chain: sepoliaChain, transport: custom(window.ethereum) });
  const [account] = await wallet.requestAddresses();
  if (account.toLowerCase() !== dep.admin.toLowerCase()) {
    throw new Error(`Only the commander of ${dep.title || 'this war'} can do this`);
  }
  await wallet.switchChain({ id: sepoliaChain.id }).catch(() => {});
  const [nonce, est] = await Promise.all([
    client.getTransactionCount({ address: account, blockTag: 'pending' }),
    client.estimateContractGas({ account, address: dep.game, abi: abi.game, functionName, args }),
  ]);
  const gas = BigInt(Math.min(Math.ceil(Number(est) * 1.35), 99_000_000));
  const hash = await wallet.writeContract({ account, address: dep.game, abi: abi.game, functionName, args, nonce, gas });
  await client.waitForTransactionReceipt({ hash });
  return hash;
}

function renderPause() {
  const b = $('#t-pause');
  if (!state || state.finished) { b.hidden = true; return; }
  b.hidden = false;
  if (!state.started) {
    b.textContent = '▶ Start';
    b.classList.add('on');
    return;
  }
  b.textContent = state.paused ? '▶ Resume' : '❚❚ Pause';
  b.classList.toggle('on', !!state.paused);
}
$('#t-pause').onclick = async () => {
  if (!state?.started) {
    const rounds = Number(prompt('Start this war! Max rounds (0 = play until world conquest):', '30') ?? -1);
    if (!Number.isFinite(rounds) || rounds < 0) return;
    try {
      $('#t-pause').textContent = 'Starting…';
      const seed = BigInt(Math.floor(Math.random() * 1e9)) * BigInt(Date.now());
      await sendCommanderTx('start', [rounds, seed]);
      wakeAgents();
      toast('⚔ The war has begun!');
      tick();
    } catch (e) { toast(esc(e.shortMessage || e.message)); renderPause(); }
    return;
  }
  const want = !state?.paused;
  try {
    $('#t-pause').textContent = want ? 'Pausing…' : 'Resuming…';
    await sendCommanderTx('setPaused', [want]);
    if (!want) wakeAgents();
    toast(want ? '❚❚ The war is paused' : '▶ The war resumes');
    tick();
  } catch (e) { toast(esc(e.shortMessage || e.message)); renderPause(); }
};

// ------------------------------------------------------------------ loop
async function loadMemos() {
  await Promise.all([1, 2, 3, 4].map(async (p) => {
    try { memos[p] = await client.getEnsText({ name: `${PLAYERS[p].toLowerCase()}.${dep.ensName}`, key: 'strategy', universalResolverAddress: '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe' }); } catch {}
  }));
}
let busy = false, first = true, shownVictory = false;
async function tick() {
  if (busy) return; busy = true;
  try {
    const base = runnerBase();
    const statusUrl = base ? `${base}/api/live-status` : '/live-status.json';
    const [w, fresh, ls] = await Promise.all([
      readWorld(dep, abi),
      syncEvents(dep, abi, ev),
      fetch(statusUrl).then((r) => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    liveStatus = ls;
    if (w.started && !w.paused && !w.finished && !ensuredRunner) {
      ensuredRunner = true;
      wakeAgents();
    }
    events.push(...fresh);
    // when each army was sent (for its position along the route)
    const txRound = new Map(events.filter((e) => e.name === 'Thought').map((e) => [e.tx, Number(e.a.round)]));
    const sent = new Map(events.filter((e) => e.name === 'ArmySent').map((e) => [Number(e.a.id), e]));
    w.armies.forEach((a) => { const s = sent.get(a.id); a.sentRound = (s && txRound.get(s.tx)) || a.arriveRound - 1; a.targetOwner = w.countries[a.to].owner; });
    state = w;
    dataVersion++;
    if (first || fresh.some((e) => e.name === 'Swapped')) rebuildPrices();
    if (first || fresh.some((e) => e.name === 'Thought')) loadMemos().then(renderRail);
    paint(); overlays(); renderTop(); renderRail(); renderPools(); renderFeed(); renderPause();
    if (!first) react(fresh);
    first = false;
    if (w.finished && !shownVictory) {
      shownVictory = true;
      const v = $('#victory'); v.hidden = false;
      v.innerHTML = `<div class="scroll parchment" style="--c:${COLOR[w.winner]}">${crest(w.winner, 90)}<p>After ${w.maxRounds && w.round > w.maxRounds ? w.maxRounds : w.round} rounds</p><h2>${PLAYERS[w.winner]}</h2><p>${EPITHET[w.winner]}, rules the world</p><button class="btn" id="v-x">View the map</button></div>`;
      $('#v-x').onclick = () => (v.hidden = true);
    }
  } catch (e) { console.warn('tick', e); }
  busy = false;
}

layout();
await tick();
setInterval(tick, 5000);
(function bob(t) { svg.selectAll('g.bob').attr('transform', `translate(0,${Math.sin(t / 280) * 1.6})`); svg.selectAll('.target-ring').attr('r', 14 + Math.sin(t / 260) * 4); requestAnimationFrame(bob); })(0);
if (params.get('focus')) { const c = countries.find((x) => x.id === params.get('focus')); if (c) flyTo(c.i, Number(params.get('k') || 3.4)); }
if (params.get('card')) { const c = countries.find((x) => x.id === params.get('card')); if (c) openCard(c.i); }
if (params.has('legend')) $('#legend').hidden = false;

// ------------------------------------------------------------------ start new war modal
const nwModal = $('#newwar-modal');
const nwLog = $('#nw-log');
const nwGo = $('#nw-go');
let nwPoll = null;

function openNewWar() {
  $('#nw-runner').value = localStorage.getItem('samrajya_runner') || (isLocal ? '' : 'http://localhost:8787');
  nwModal.hidden = false;
}
function closeNewWar() { nwModal.hidden = true; if (nwPoll) { clearInterval(nwPoll); nwPoll = null; } }
$('#t-newwar').onclick = openNewWar;
$('#nw-close').onclick = closeNewWar;
nwModal.onclick = (e) => { if (e.target === nwModal) closeNewWar(); };
if (params.has('newwar')) openNewWar();

nwGo.onclick = async () => {
  const rounds = Number($('#nw-rounds').value || 30);
  const label = $('#nw-label').value.trim();
  const title = $('#nw-title').value.trim();
  const customRunner = $('#nw-runner').value.trim();
  if (customRunner) localStorage.setItem('samrajya_runner', customRunner);
  else localStorage.removeItem('samrajya_runner');
  const base = runnerBase();
  nwLog.hidden = false;
  nwGo.disabled = true;
  nwGo.textContent = 'Deploying…';
  nwLog.textContent = 'Starting deployment…\n';
  try {
    const r = await fetch(`${base}/api/new-war`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rounds, label, title }),
    });
    if (r.status === 404 || r.status === 405) {
      throw new Error('Runner API not found at this URL');
    }
    const res = await r.json();
    if (!r.ok) throw new Error(res.error || 'Failed to start');
    nwPoll = setInterval(async () => {
      try {
        const st = await fetch(`${base}/api/new-war`).then((x) => x.json());
        if (st.log) { nwLog.textContent = st.log; nwLog.scrollTop = nwLog.scrollHeight; }
        if (st.done && st.gameId) {
          clearInterval(nwPoll); nwPoll = null;
          nwGo.textContent = 'Opening War…';
          setTimeout(() => { location.search = `?game=${st.gameId}`; }, 1000);
        } else if (!st.running && st.error) {
          clearInterval(nwPoll); nwPoll = null;
          nwGo.disabled = false;
          nwGo.textContent = 'Deploy & Start War';
        }
      } catch {}
    }, 1500);
  } catch (e) {
    nwLog.textContent = `Could not reach the Samrajya runner (${base || location.origin}).\n\nStart it once in a terminal:\n  cd agents && node server.mjs\n\nThen click "Deploy & Start War" again (or enter your hosted runner URL above).\n\nDetails: ${e.message}`;
    nwGo.disabled = false;
    nwGo.textContent = 'Deploy & Start War';
  }
};
