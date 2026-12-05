import { geoNaturalEarth1, geoPath, geoGraticule10, geoCentroid } from 'd3-geo';
import { zoom as d3zoom, zoomIdentity } from 'd3-zoom';
import { select } from 'd3-selection';
import 'd3-transition';
import { easeCubicInOut } from 'd3-ease';
import { feature } from 'topojson-client';
import { createPublicClient, http, fallback } from 'viem';
import { sepolia } from 'viem/chains';
import { resIcon, resSvg, unitShape } from './icons.js';

const PLAYERS = ['Neutral', 'Red', 'Green', 'Blue', 'Yellow'];
const EPITHET = ['', 'the Conqueror', 'the Builder', 'the Merchant', 'the Opportunist'];
const COLOR = ['#cdbf9c', '#a3332c', '#4e6d36', '#2f4d7c', '#c6922a'];
const COLOR_HI = ['#ddd0ae', '#c14a3f', '#668a49', '#3f66a0', '#dcaa45'];
const RES = ['Food', 'Oil', 'Steel', 'Gold'];
const TIER = ['', 'Superpower', 'Major power', 'Medium power', 'Small nation'];
const MODE = ['by land', 'by sea', 'by air'];
const SQ = 0.6;
const LIFT = 12;
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ------------------------------------------------------------------ data
const MOCK = new URLSearchParams(location.search).has('mock');
const [topo, countries, dep, abi] = await Promise.all(['/countries-110m.json', '/countries.json', MOCK ? null : '/deployment.json', MOCK ? null : '/abi.json'].map((u) => (u ? fetch(u).then((r) => r.json()) : { game: [], bank: [], resolver: [], ensName: 'samrajya.eth', block: 0, agents: [] })));
const RPCS = ['https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.drpc.org', 'https://1rpc.io/sepolia'];
const client = createPublicClient({ chain: sepolia, transport: fallback(RPCS.map((u) => http(u, { timeout: 20000 }))) });
const G = { address: dep.game, abi: abi.game };
$('#ens-root').textContent = dep.ensName;

const byGeo = new Map(countries.map((c) => [c.geoName, c]));
const feats = feature(topo, topo.objects.countries).features.filter((f) => byGeo.has(f.properties.name));
feats.forEach((f) => (f.c = byGeo.get(f.properties.name)));
feats.sort((a, b) => a.c.i - b.c.i);

let state = null; // latest world
let prevOwner = [];
let feed = { turns: [] };
const events = []; // chain events
let lastBlock = BigInt(dep.block);
let tilt = 0; // 0 flat .. 1 tilted
let forcedTilt = false;
let follow = true;
let zt = zoomIdentity;
const priceHist = [[], [], []];

// ------------------------------------------------------------------ map scaffolding
const svg = select('#map');
const board = $('#board');
let W = board.clientWidth, H = board.clientHeight;
const proj = geoNaturalEarth1();
const path = geoPath(proj);

svg.html(`
<defs>
  <pattern id="waves" width="46" height="22" patternUnits="userSpaceOnUse">
    <path d="M2 12q5-6 10 0t10 0" stroke="#6f8f86" stroke-width="1.1" fill="none" opacity=".55"/>
    <path d="M25 3q4-4 8 0t8 0" stroke="#6f8f86" stroke-width=".9" fill="none" opacity=".35"/>
  </pattern>
  <filter id="grainF" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="7"/><feColorMatrix values="0 0 0 0 .32  0 0 0 0 .22  0 0 0 0 .1  0 0 0 .55 0"/></filter>
  <filter id="blotchF" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".012" numOctaves="3" seed="3"/><feColorMatrix values="0 0 0 0 .45  0 0 0 0 .3  0 0 0 0 .12  0 0 0 .5 0"/></filter>
  <radialGradient id="vignette" cx=".5" cy=".5" r=".72"><stop offset=".6" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#2a1404" stop-opacity=".55"/></radialGradient>
  <radialGradient id="seaGlow" cx=".5" cy=".45" r=".75"><stop offset="0" stop-color="#a9bfb2"/><stop offset="1" stop-color="#7d978c"/></radialGradient>
  <g id="rose">
    <circle r="46" fill="none" stroke="#4b3a22" stroke-width="1.2" opacity=".7"/><circle r="40" fill="none" stroke="#4b3a22" stroke-width=".6" opacity=".6"/>
    <path d="M0-58L7-7 0 0-7-7z M0 58L7 7 0 0-7 7z" fill="#4b3a22" opacity=".85"/><path d="M-58 0L-7-7 0 0-7 7z M58 0L7-7 0 0 7 7z" fill="#4b3a22" opacity=".6"/>
    <path d="M0-58L-7-7 0 0z M0 58L-7 7 0 0z" fill="#efe2c4" opacity=".9"/>
    <text y="-64" text-anchor="middle" font-family="Cinzel" font-weight="700" font-size="13" fill="#4b3a22">N</text>
  </g>
  <g id="resSym0">${resIcon(0)}</g><g id="resSym1">${resIcon(1)}</g><g id="resSym2">${resIcon(2)}</g><g id="resSym3">${resIcon(3)}</g>
</defs>
<rect id="sea" width="100%" height="100%" fill="url(#seaGlow)"/>
<rect width="100%" height="100%" fill="url(#waves)"/>
<g id="world">
  <path id="graticule" fill="none" stroke="#4f6a60" stroke-width=".5" opacity=".35" vector-effect="non-scaling-stroke"/>
  <g id="ext"></g>
  <g id="land"></g>
  <g id="grain" style="pointer-events:none"></g>
  <use id="roseUse" href="#rose"/>
</g>
<g id="labels"></g>
<g id="routes"></g>
<g id="tokens"></g>
<g id="armies"></g>
<g id="fx"></g>
<rect width="100%" height="100%" fill="url(#vignette)" pointer-events="none"/>
<rect width="100%" height="100%" filter="url(#blotchF)" opacity=".22" pointer-events="none" style="mix-blend-mode:multiply"/>
`);

const gWorld = svg.select('#world');
const gExt = svg.select('#ext');
const gLand = svg.select('#land');
const gGrain = svg.select('#grain');

function layoutMap() {
  W = board.clientWidth; H = board.clientHeight;
  proj.fitExtent([[10, 10], [W - 10, H - 10]], { type: 'MultiPoint', coordinates: [[-168, 74], [178, 74], [-168, -47], [178, -47], [-100, 80], [100, 80], [0, -50]] });
  svg.attr('viewBox', `0 0 ${W} ${H}`);
  svg.select('#graticule').attr('d', path(geoGraticule10()));
  gLand.selectAll('path.country').data(feats, (f) => f.c.i).join('path')
    .attr('class', 'country').attr('d', path).attr('stroke', '#3a2a18').attr('stroke-width', 0.7).attr('vector-effect', 'non-scaling-stroke').attr('stroke-linejoin', 'round')
    .on('mousemove', (ev, f) => showTip(ev, f.c.i)).on('mouseleave', hideTip).on('click', (ev, f) => openCard(f.c.i));
  const landD = feats.map(path).join(' ');
  gGrain.html(`<clipPath id="landClip"><path d="${landD}"/></clipPath><rect x="-2000" y="-2000" width="${W + 4000}" height="${H + 4000}" filter="url(#grainF)" clip-path="url(#landClip)" opacity=".5" style="mix-blend-mode:multiply"/>`);
  gExt.html([6, 5, 4, 3, 2, 1].map((k) => `<path class="ext" data-k="${k}" d="${landD}" fill="${k === 1 ? '#8a6a3f' : '#6e5232'}" stroke="#3a2a18" stroke-width=".4" vector-effect="non-scaling-stroke"/>`).join(''));
  svg.select('#roseUse').attr('transform', `translate(${W * 0.09},${H * 0.78}) scale(${Math.min(W, H) / 700})`);
  feats.forEach((f) => { f.px = proj(f.c.label); f.area = path.area(f); });
  applyTransform();
}

// screen position of a projected point under zoom + tilt
const cy = () => H / 2;
function toScreen([x, y]) {
  const sx = zt.k * x + zt.x, sy = zt.k * y + zt.y;
  const q = 1 - (1 - SQ) * tilt;
  return [sx, cy() + (sy - cy()) * q - LIFT * tilt];
}

function applyTransform() {
  const q = 1 - (1 - SQ) * tilt;
  const f = cy() + (zt.y - cy()) * q - LIFT * tilt;
  gWorld.attr('transform', `matrix(${zt.k},0,0,${zt.k * q},${zt.x},${f})`);
  gExt.selectAll('path.ext').attr('transform', function () { const k = +this.dataset.k; return `translate(0,${(k * LIFT * tilt) / 6 / (zt.k * q)})`; }).attr('opacity', tilt);
  drawOverlays();
}

const zoomer = d3zoom().scaleExtent([1, 9]).translateExtent([[-200, -200], [99999, 99999]])
  .on('zoom', (ev) => {
    zt = ev.transform;
    const want = forcedTilt || zt.k > 2.3 ? 1 : 0;
    if (want !== tiltTarget) animateTilt(want);
    applyTransform();
  });
svg.call(zoomer).on('dblclick.zoom', null);
let tiltTarget = 0, tiltAnim = null;
function animateTilt(to) {
  tiltTarget = to;
  cancelAnimationFrame(tiltAnim);
  const from = tilt, t0 = performance.now();
  const step = (t) => { const p = Math.min(1, (t - t0) / 700); tilt = from + (to - from) * easeCubicInOut(p); applyTransform(); if (p < 1) tiltAnim = requestAnimationFrame(step); };
  tiltAnim = requestAnimationFrame(step);
}
function flyTo(i, k = 3.2) {
  const f = feats[i]; if (!f) return;
  const [x, y] = f.px;
  svg.transition().duration(1600).ease(easeCubicInOut).call(zoomer.transform, zoomIdentity.translate(W / 2 - k * x, H / 2 - k * y).scale(k));
}
$('#btn-world').onclick = () => { forcedTilt = false; $('#btn-tilt').classList.remove('on'); svg.transition().duration(1200).call(zoomer.transform, zoomIdentity); };
$('#btn-tilt').onclick = (e) => { forcedTilt = !forcedTilt; e.target.classList.toggle('on', forcedTilt); animateTilt(forcedTilt || zt.k > 2.3 ? 1 : 0); };
$('#btn-follow').onclick = (e) => { follow = !follow; e.target.classList.toggle('on', follow); };
new ResizeObserver(() => layoutMap()).observe(board);

// ------------------------------------------------------------------ overlays: labels, tokens, armies
function roundPos() {
  if (!state) return 0;
  const idx = state.order.indexOf(state.current);
  return state.round + Math.max(0, idx) / 4;
}

function drawOverlays() {
  if (!feats[0]?.px) return;
  const k = zt.k;
  // labels for big countries, more as you zoom
  const lab = feats.filter((f) => f.area * k * k > 2600);
  svg.select('#labels').selectAll('text').data(lab, (f) => f.c.i).join('text').attr('class', 'label')
    .attr('text-anchor', 'middle').style('font-size', (f) => `${Math.min(15, 9 + Math.sqrt(f.area) * k / 40)}px`)
    .attr('transform', (f) => { const [x, y] = toScreen(f.px); return `translate(${x},${y + 24})`; }).text((f) => f.c.name);
  if (!state) return;
  // tokens: owned countries always; neutral garrisons when zoomed in
  const tok = state.countries.filter((c) => c.owner > 0 || k > 2.6);
  svg.select('#tokens').selectAll('g.token').data(tok, (c) => c.i).join(
    (enter) => enter.append('g').attr('class', 'token').on('click', (ev, c) => openCard(c.i)).on('mousemove', (ev, c) => showTip(ev, c.i)).on('mouseleave', hideTip),
  ).attr('transform', (c) => { const [x, y] = toScreen(feats[c.i].px); return `translate(${x},${y})`; })
    .html((c) => tokenSvg(c, k));
  // armies on the move
  const rp = roundPos();
  const arm = state.armies.map((a) => {
    const travel = a.mode === 1 ? 2 : 1;
    const depart = a.arriveRound - travel;
    const t = Math.max(0.04, Math.min(0.96, (rp - depart) / travel));
    const p0 = toScreen(feats[a.from].px), p1 = toScreen(feats[a.to].px);
    const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2 - Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) * (a.mode === 2 ? 0.35 : 0.18);
    const pt = (u) => [(1 - u) ** 2 * p0[0] + 2 * (1 - u) * u * mx + u * u * p1[0], (1 - u) ** 2 * p0[1] + 2 * (1 - u) * u * my + u * u * p1[1]];
    return { ...a, d: `M${p0[0]},${p0[1]}Q${mx},${my} ${p1[0]},${p1[1]}`, at: pt(t), t };
  });
  svg.select('#routes').selectAll('path').data(arm, (a) => a.id).join('path')
    .attr('d', (a) => a.d).attr('fill', 'none').attr('stroke', (a) => COLOR[a.owner]).attr('stroke-width', 2.4)
    .attr('stroke-dasharray', (a) => (a.mode === 1 ? '2 6' : a.mode === 2 ? '9 6' : '5 5')).attr('stroke-linecap', 'round').attr('opacity', 0.85);
  svg.select('#armies').selectAll('g.army').data(arm, (a) => a.id).join('g').attr('class', 'army')
    .attr('transform', (a) => `translate(${a.at[0]},${a.at[1]})`)
    .on('mousemove', (ev, a) => armyTip(ev, a)).on('mouseleave', hideTip)
    .html((a) => `<g class="bob">${unitShape(a.mode, COLOR[a.owner])}</g><g transform="translate(15,-16)"><rect x="-12" y="-9" width="24" height="17" rx="4" fill="#f4e8cc" stroke="${COLOR[a.owner]}" stroke-width="1.6"/><text y="4" text-anchor="middle" fill="#2a1c10">${a.troops}</text></g>`);
}

function tokenSvg(c, k) {
  const owned = c.owner > 0;
  const r = (owned ? 10 + Math.min(4, c.troops / 12) : 8) * Math.min(1.35, 0.85 + k * 0.15);
  const col = COLOR[c.owner];
  const icon = k > 2.6 ? `<g transform="translate(${r - 2},${-r - 4}) scale(.55)"><use href="#resSym${c.res}" x="-16" y="-16"/></g>` : '';
  const lvl = c.level ? `<text y="${r + 12}" text-anchor="middle" fill="#3a2a18" style="font-size:10px">${'★'.repeat(c.level)}</text>` : '';
  if (!owned) {
    return `<circle r="${r}" fill="#d8cba8" stroke="#6b5a3c" stroke-width="1.4" opacity=".92"/><text y="4" text-anchor="middle" fill="#4b3a22" style="font-size:10.5px">${c.troops}</text>${icon}`;
  }
  return `<ellipse cy="${r * 0.55}" rx="${r + 3}" ry="${r * 0.45}" fill="#1d0f05" opacity=".35"/>
    <circle r="${r}" fill="${col}" stroke="#d8b25a" stroke-width="3"/><circle r="${r - 4}" fill="none" stroke="#fff" stroke-opacity=".28"/>
    <text y="4.5" text-anchor="middle" fill="#f6ecd4">${c.troops}</text>${icon}${lvl}`;
}

// ------------------------------------------------------------------ chain reading
async function read(fn, args = []) {
  return client.readContract({ ...G, functionName: fn, args });
}
const erc = [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }];
const U = 1e18;

async function readWorld() {
  const [board_, current, round, finished, winner, maxRounds, started, pending, order] = await Promise.all([
    read('board'), read('current'), read('round'), read('finished'), read('winner'), read('maxRounds'), read('started'), read('pendingArmies'), read('order'),
  ]);
  const tokens = [dep.food, dep.oil, dep.steel, dep.gold];
  const balances = await Promise.all([1, 2, 3, 4].map((p) => Promise.all(tokens.map((t) => client.readContract({ address: t, abi: erc, functionName: 'balanceOf', args: [dep.agents[p - 1]] }).then((v) => Number(v) / U)))));
  const pools = await Promise.all([0, 1, 2].map((r) => client.readContract({ address: dep.bank, abi: abi.bank, functionName: 'poolState', args: [r] }).then((x) => ({ res: Number(x[2]) / U, gold: Number(x[3]) / U, price: Number(x[4]) / U }))));
  const [armies, ids] = pending;
  return {
    started, finished, winner: Number(winner), round: Number(round), maxRounds: Number(maxRounds), current: Number(current), order: order.map(Number),
    countries: board_.map((c, i) => ({ i, tier: c.tier, res: c.res, level: c.level, owner: c.owner, troops: Number(c.troops), coastal: c.coastal })),
    armies: armies.map((a, j) => ({ id: Number(ids[j]), owner: a.owner, mode: a.mode, from: a.from, to: a.to, troops: Number(a.troops), arriveRound: Number(a.arriveRound) })),
    balances: [null, ...balances], pools,
  };
}

const EVT = new Set(['Thought', 'Message', 'TradeProposed', 'TradeResolved', 'Battle', 'ArmySent', 'Built', 'Upgraded', 'Swapped', 'GameStarted', 'GameOver', 'Eliminated']);
const evAbi = abi.game.filter((x) => x.type === 'event' && EVT.has(x.name));
async function syncEvents() {
  const head = await client.getBlockNumber();
  const fresh = [];
  while (lastBlock <= head) {
    const to = lastBlock + 1500n > head ? head : lastBlock + 1500n;
    const logs = await client.getContractEvents({ address: dep.game, abi: evAbi, fromBlock: lastBlock, toBlock: to });
    for (const l of logs) fresh.push({ name: l.eventName, a: l.args, tx: l.transactionHash, block: Number(l.blockNumber), li: l.logIndex });
    lastBlock = to + 1n;
  }
  events.push(...fresh);
  return fresh;
}

async function loadFeed() {
  try { const f = await fetch('/feed.json?ts=' + Date.now()).then((r) => (r.ok ? r.json() : null)); if (f && f.game === dep.game) feed = f; } catch {}
}

// ------------------------------------------------------------------ UI panels
function renderGenerals() {
  const lastThought = {};
  for (const t of feed.turns) lastThought[t.player] = t.thoughts;
  for (const e of events) if (e.name === 'Thought') lastThought[Number(e.a.player)] = e.a.text;
  $('#generals').innerHTML = [1, 2, 3, 4].map((p) => {
    const mine = state ? state.countries.filter((c) => c.owner === p) : [];
    const income = mine.reduce((s, c) => s + (5 - c.tier) + c.level, 0);
    const troops = mine.reduce((s, c) => s + c.troops, 0) + (state ? state.armies.filter((a) => a.owner === p).reduce((s, a) => s + a.troops, 0) : 0);
    const bal = state?.balances[p] || [0, 0, 0, 0];
    const active = state && state.started && !state.finished && state.current === p;
    const dead = state && state.started && mine.length === 0 && !state.armies.some((a) => a.owner === p);
    return `<div class="general ${active ? 'active' : ''} ${dead ? 'dead' : ''}" style="--c:${COLOR[p]}">
      <div class="name"><b>${PLAYERS[p]}</b><span>${EPITHET[p]}</span></div>
      <div class="ens">${PLAYERS[p].toLowerCase()}.${esc(dep.ensName)}</div>
      <div class="stats"><span><b>${mine.length}</b> lands</span><span><b>${troops}</b> troops</span><span><b>${income}</b>/turn</span></div>
      <div class="res-row">${bal.map((v, r) => `<span class="res" title="${RES[r]}">${resSvg(r)}${Math.floor(v)}</span>`).join('')}</div>
      <div class="mood">${esc(lastThought[p] || '')}</div>
    </div>`;
  }).join('');
}

function renderBanner() {
  if (!state) return;
  $('#round').textContent = state.started ? state.round : '–';
  $('#of').textContent = state.maxRounds ? ` / ${state.maxRounds}` : '';
  const dot = $('#turn-dot'), txt = $('#turn-text');
  if (!state.started) { txt.textContent = 'The generals are taking their seats'; dot.style.background = '#888'; return; }
  if (state.finished) { txt.textContent = `${PLAYERS[state.winner]} rules the world`; dot.style.background = COLOR[state.winner]; dot.style.color = COLOR[state.winner]; return; }
  dot.style.background = COLOR[state.current]; dot.style.color = COLOR[state.current];
  txt.innerHTML = `<b style="color:${COLOR_HI[state.current]}">${PLAYERS[state.current]}</b>&nbsp;is planning<span class="thinking"></span>`;
}

const cname = (i) => countries[i]?.name ?? `#${i}`;
function eventLine(e) {
  const a = e.a;
  switch (e.name) {
    case 'Battle': return a.captured
      ? `⚔ <b>${PLAYERS[a.attacker]}</b> takes <b>${cname(a.country)}</b> from ${PLAYERS[a.defender]} (${a.attackTroops} vs ${a.defendTroops})`
      : `⚔ ${PLAYERS[a.defender]} holds <b>${cname(a.country)}</b> against ${PLAYERS[a.attacker]} (${a.attackTroops} vs ${a.defendTroops})`;
    case 'ArmySent': return `${a.troops} troops march ${MODE[a.mode]} from ${cname(a.from)} to <b>${cname(a.to)}</b>`;
    case 'Built': return `Raised ${a.troops} troops in ${cname(a.country)}`;
    case 'Upgraded': return `Upgraded ${cname(a.country)} to level ${a.level}`;
    case 'Swapped': return `Exchange: sold ${(Number(a.amountIn) / U).toFixed(1)} ${RES[a.tokenIn]} for ${(Number(a.amountOut) / U).toFixed(1)} ${RES[a.tokenOut]}`;
    case 'TradeResolved': return `Deal #${a.id} ${['open', 'accepted', 'refused', 'expired'][a.status]}`;
    case 'Eliminated': return `☠ <b>${PLAYERS[a.player]}</b> has fallen`;
    default: return '';
  }
}

function renderFeed() {
  const byTx = new Map();
  for (const e of events) { if (!byTx.has(e.tx)) byTx.set(e.tx, []); byTx.get(e.tx).push(e); }
  const cards = [];
  const seenTx = new Set();
  const turns = new Map(feed.turns.map((t) => [t.tx, t]));
  for (const e of events) if (e.name === 'Thought' && !turns.has(e.tx)) turns.set(e.tx, { round: Number(e.a.round), player: Number(e.a.player), thoughts: e.a.text, tx: e.tx, block: e.block });
  const ordered = [...turns.values()].sort((x, y) => x.round - y.round || (x.block ?? 0) - (y.block ?? 0));
  for (const t of ordered) {
    seenTx.add(t.tx);
    const evs = byTx.get(t.tx) || [];
    const msgs = evs.filter((e) => e.name === 'Message');
    const deals = evs.filter((e) => e.name === 'TradeProposed');
    const mineEv = (e) => !(e.name === 'Battle' && Number(e.a.attacker) !== t.player);
    const lines = evs.filter((e) => !['Message', 'TradeProposed'].includes(e.name) && mineEv(e)).map(eventLine).filter(Boolean);
    const arrivals = evs.filter((e) => !mineEv(e));
    let html = `<div class="entry thought" style="--c:${COLOR[t.player]}"><div class="head">${PLAYERS[t.player]} · round ${t.round}<small><a href="https://sepolia.etherscan.io/tx/${t.tx}" target="_blank" rel="noopener">tx</a></small></div><div class="body">${esc(t.thoughts)}</div>${lines.length ? `<ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>` : ''}</div>`;
    for (const m of msgs) html += `<div class="entry msg" style="--c:${COLOR[m.a.from]}"><div class="head">${PLAYERS[m.a.from]} → ${Number(m.a.to) ? PLAYERS[m.a.to] : 'all'}</div><div class="body">${esc(m.a.text)}</div></div>`;
    for (const d of deals) html += `<div class="entry msg" style="--c:${COLOR[d.a.from]}"><div class="head">Deal #${d.a.id} · ${PLAYERS[d.a.from]} → ${PLAYERS[d.a.to]}</div><div class="body">${esc(d.a.note || 'An offer')}</div><ul><li>gives ${dealSide(d.a.give, d.a.giveCountries)}</li><li>wants ${dealSide(d.a.want, d.a.wantCountries)}</li></ul></div>`;
    cards.push(html);
    const byP = {};
    for (const e of arrivals) (byP[e.a.attacker] ||= []).push(e);
    for (const [p, list] of Object.entries(byP)) {
      cards.push(`<div class="entry battle" style="--c:${COLOR[p]}"><div class="head">${PLAYERS[p]}'s armies arrive</div><ul>${list.map((e) => `<li>${eventLine(e)}</li>`).join('')}</ul></div>`);
    }
  }
  const start = events.find((e) => e.name === 'GameStarted');
  if (start) cards.unshift(`<div class="entry"><div class="head">The game begins</div><div class="body">Turn order: ${start.a.order.map((p) => PLAYERS[p]).join(', ')}${Number(start.a.maxRounds) ? ` · ${start.a.maxRounds} rounds` : ''}</div></div>`);
  $('#feed').innerHTML = cards.reverse().join('') || '<div class="entry"><div class="body">The chronicle is empty. The generals have not yet spoken.</div></div>';
}
const dealSide = (amts, cs) => [...amts.map((v, r) => (Number(v) ? `${v} ${RES[r]}` : '')).filter(Boolean), ...cs.map((c) => cname(c))].join(', ') || 'nothing';

function renderPools() {
  if (!state) return;
  $('#pools').innerHTML = state.pools.map((p, r) => {
    const h = priceHist[r];
    const lo = Math.min(...h, p.price) * 0.97, hi = Math.max(...h, p.price) * 1.03;
    const pts = h.length > 1 ? h.map((v, i) => `${(i / (h.length - 1)) * 100},${40 - ((v - lo) / (hi - lo || 1)) * 36}`).join(' ') : '';
    return `<div class="pool"><svg class="ico" viewBox="0 0 32 32">${resIcon(r)}</svg>
      <div class="top">${RES[r]}/Gold <span>${p.price.toFixed(3)} gold · ${Math.round(p.res)} / ${Math.round(p.gold)}</span></div>
      <svg class="spark" viewBox="0 0 100 42" preserveAspectRatio="none"><line x1="0" x2="100" y1="${40 - ((1 - lo) / (hi - lo || 1)) * 36}" y2="${40 - ((1 - lo) / (hi - lo || 1)) * 36}" stroke="#a88a52" stroke-dasharray="2 3" vector-effect="non-scaling-stroke"/>${pts ? `<polyline points="${pts}" fill="none" stroke="#6b3d16" stroke-width="2" vector-effect="non-scaling-stroke"/>` : ''}</svg></div>`;
  }).join('');
}

// price history from swap events: replay the full-range pools from their 2000/2000 start
function rebuildPriceHistory() {
  const R = [[2000, 2000], [2000, 2000], [2000, 2000]];
  for (let r = 0; r < 3; r++) priceHist[r] = [1];
  for (const e of events) {
    if (e.name !== 'Swapped') continue;
    const i = Number(e.a.tokenIn), o = Number(e.a.tokenOut), ain = Number(e.a.amountIn) / U, aout = Number(e.a.amountOut) / U;
    if (o === 3) { R[i][0] += ain * 0.997; R[i][1] -= aout; priceHist[i].push(R[i][1] / R[i][0]); }
    else if (i === 3) { R[o][1] += ain * 0.997; R[o][0] -= aout; priceHist[o].push(R[o][1] / R[o][0]); }
    else { const g = (ain * 0.997 * R[i][1]) / (R[i][0] + ain * 0.997); R[i][0] += ain * 0.997; R[i][1] -= g; R[o][1] += g * 0.997; R[o][0] -= aout; priceHist[i].push(R[i][1] / R[i][0]); priceHist[o].push(R[o][1] / R[o][0]); }
  }
}

// ------------------------------------------------------------------ map colouring + effects
function paint() {
  if (!state) return;
  gLand.selectAll('path.country').attr('fill', (f) => {
    const c = state.countries[f.c.i];
    if (!c || c.owner === 0) return ['', '#e6d6b0', '#e9dbb8', '#ecdfbf', '#efe4c8'][c?.tier || 4];
    return COLOR[c.owner];
  });
}

function toast(html) {
  const el = document.createElement('div');
  el.className = 'toast'; el.innerHTML = html;
  $('#toast-layer').appendChild(el);
  setTimeout(() => el.remove(), 5200);
}

function ring(i, color) {
  const [x, y] = toScreen(feats[i].px);
  const g = svg.select('#fx').append('circle').attr('class', 'capture-ring').attr('cx', x).attr('cy', y).attr('r', 6).attr('stroke', color).attr('opacity', 1);
  g.transition().duration(1600).attr('r', 60).attr('opacity', 0).remove();
}

function react(fresh) {
  let focus = null;
  for (const e of fresh) {
    if (e.name === 'Battle') {
      const a = e.a;
      ring(a.country, COLOR[a.attacker]);
      if (a.captured) toast(`<span style="color:${COLOR[a.attacker]}">${PLAYERS[a.attacker]}</span> captures ${cname(a.country)}`);
      focus = a.country;
    } else if (e.name === 'ArmySent' && focus === null) focus = e.a.to;
    else if (e.name === 'Eliminated') toast(`${PLAYERS[e.a.player]} has been eliminated`);
  }
  if (focus !== null && follow) flyTo(focus, 2.8);
}

// ------------------------------------------------------------------ tooltip + country card
function showTip(ev, i) {
  if (!state) return;
  const c = state.countries[i], C = countries[i];
  const tip = $('#tooltip');
  tip.hidden = false;
  tip.innerHTML = `<b>${esc(C.name)}</b><br>${TIER[c.tier]} · ${resSvg(c.res, 14)} ${(5 - c.tier) + c.level} ${RES[c.res]}/turn<br>${c.owner ? `<span style="color:${COLOR[c.owner]}">${PLAYERS[c.owner]}</span>` : 'Unclaimed'} · ${c.troops} troops`;
  const rect = board.getBoundingClientRect();
  tip.style.left = `${Math.min(ev.clientX - rect.left + 14, rect.width - 270)}px`;
  tip.style.top = `${ev.clientY - rect.top + 14}px`;
}
function hideTip() { $('#tooltip').hidden = true; }
function armyTip(ev, a) {
  const tip = $('#tooltip');
  tip.hidden = false;
  tip.innerHTML = `<b>army${a.id}.${PLAYERS[a.owner].toLowerCase()}.${esc(dep.ensName)}</b><br>${a.troops} ${PLAYERS[a.owner]} troops ${MODE[a.mode]}<br>${esc(cname(a.from))} → ${esc(cname(a.to))}, arrives round ${a.arriveRound}`;
  const rect = board.getBoundingClientRect();
  tip.style.left = `${Math.min(ev.clientX - rect.left + 14, rect.width - 270)}px`;
  tip.style.top = `${ev.clientY - rect.top + 14}px`;
}

async function openCard(i) {
  const C = countries[i];
  const card = $('#country-card');
  const name = `${C.id}.${dep.ensName}`;
  card.hidden = false;
  card.innerHTML = `<button class="close" aria-label="Close">×</button><h3>${esc(C.name)}</h3><div class="ensname">${esc(name)}</div><dl id="cc-dl"><dt>Loading</dt><dd>reading ENS records…</dd></dl>`;
  card.querySelector('.close').onclick = () => (card.hidden = true);
  const keys = ['owner', 'troops', 'resource', 'tier', 'level', 'output', 'upgradeCost', 'orders', 'description'];
  try {
    const vals = await Promise.all(keys.map((k) => client.readContract({ address: dep.resolver, abi: abi.resolver, functionName: 'text', args: [BigInt(1 + i), k] })));
    const holder = await client.getEnsAddress({ name, universalResolverAddress: '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe' }).catch(() => null);
    const rows = keys.map((k, j) => (vals[j] ? `<dt>${k === 'upgradeCost' ? 'upgrade' : k}</dt><dd>${esc(vals[j])}</dd>` : '')).join('');
    card.querySelector('#cc-dl').innerHTML = rows + (holder ? `<dt>name held by</dt><dd>${holder.slice(0, 8)}…${holder.slice(-6)}</dd>` : '');
    card.insertAdjacentHTML('beforeend', `<div class="links"><a href="https://sepolia.app.ens.domains/${name}" target="_blank" rel="noopener">View on ENS ↗</a><a href="https://sepolia.etherscan.io/address/${dep.game}" target="_blank" rel="noopener">Game contract ↗</a></div>`);
  } catch (e) {
    card.querySelector('#cc-dl').innerHTML = `<dt>Error</dt><dd>${esc(e.shortMessage || e.message)}</dd>`;
  }
}

// ------------------------------------------------------------------ main loop
let busy = false;
function mockWorld() {
  let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const cs = countries.map((c) => ({ i: c.i, tier: c.tier, res: 'FOSG'.indexOf(c.res), level: 0, owner: 0, troops: [0, 25, 15, 8, 3][c.tier], coastal: c.coastal }));
  const seeds = { 1: ['france', 'spain', 'germany', 'italy', 'uk', 'morocco', 'algeria', 'portugal', 'poland'], 2: ['brazil', 'argentina', 'peru', 'colombia', 'chile', 'bolivia', 'paraguay'], 3: ['india', 'pakistan', 'bangladesh', 'myanmar', 'nepal', 'thailand', 'srilanka', 'china'], 4: ['egypt', 'saudiarabia', 'iran', 'iraq', 'turkey', 'libya', 'sudan', 'ethiopia'] };
  for (const p of [1, 2, 3, 4]) for (const id of seeds[p]) { const c = cs.find((x) => countries[x.i].id === id); if (c) { c.owner = p; c.troops = 4 + Math.floor(rnd() * 30); c.level = Math.floor(rnd() * 3); } }
  const idx = (id) => countries.find((c) => c.id === id).i;
  return { started: true, finished: false, winner: 0, round: 9, maxRounds: 30, current: 3, order: [2, 3, 1, 4],
    countries: cs, balances: [null, [12, 7, 9, 14], [22, 3, 15, 6], [8, 11, 4, 25], [5, 19, 7, 9]], pools: [{ res: 2140, gold: 1870, price: 0.874 }, { res: 1790, gold: 2240, price: 1.25 }, { res: 2010, gold: 1990, price: 0.99 }],
    armies: [{ id: 1, owner: 1, mode: 0, from: idx('poland'), to: idx('ukraine'), troops: 18, arriveRound: 10 }, { id: 2, owner: 4, mode: 1, from: idx('egypt'), to: idx('italy'), troops: 12, arriveRound: 10 }, { id: 3, owner: 3, mode: 2, from: idx('india'), to: idx('kazakhstan'), troops: 9, arriveRound: 10 }, { id: 4, owner: 2, mode: 1, from: idx('brazil'), to: idx('southafrica'), troops: 22, arriveRound: 11 }] };
}

async function tick() {
  if (busy) return; busy = true;
  if (MOCK) {
    state = mockWorld();
    feed = { turns: [{ round: 9, player: 2, thoughts: 'South America is ours and quiet. Time to cross the Atlantic before Yellow digs in across Africa.', tx: '0x1' }, { round: 9, player: 1, thoughts: 'Poland marches on Ukraine. Blue is busy in Asia; Europe will be mine by round twelve.', tx: '0x2' }] };
    events.length = 0; events.push({ name: 'Message', a: { from: 1, to: 0, text: 'Europe is closed to visitors. Yellow, keep your fleet south of Sicily.' }, tx: '0x2' }, { name: 'Battle', a: { country: 42, attacker: 1, defender: 0, attackTroops: 20, defendTroops: 15, captured: true, troopsLeft: 5 }, tx: '0x2' });
    rebuildPriceHistory(); [[1, .97, .95, .91, .89, .874], [1, 1.04, 1.1, 1.18, 1.22, 1.25], [1, 1.01, .98, 1.0, .99]].forEach((h, r) => (priceHist[r] = h));
    paint(); drawOverlays(); renderGenerals(); renderBanner(); renderPools(); if (!tick.mocked) renderFeed(); tick.mocked = true;
    busy = false; return;
  }
  try {
    const [w, fresh] = await Promise.all([readWorld(), syncEvents(), loadFeed()]);
    const first = !state;
    state = w;
    if (fresh.some((e) => e.name === 'Swapped') || first) rebuildPriceHistory();
    paint(); drawOverlays(); renderGenerals(); renderBanner(); renderPools();
    if (fresh.length || first || feed.turns.length !== renderFeed.n) renderFeed();
    renderFeed.n = feed.turns.length;
    if (!first) react(fresh);
    if (w.finished && $('#victory').hidden && !tick.shown) {
      tick.shown = true;
      const v = $('#victory');
      v.hidden = false;
      v.innerHTML = `<div class="scroll" style="--c:${COLOR[w.winner]}"><p>After ${w.round} rounds</p><h2>${PLAYERS[w.winner]}</h2><p>${EPITHET[w.winner]}, rules the world</p><button class="brass on" id="v-close">View the map</button></div>`;
      $('#v-close').onclick = () => (v.hidden = true);
    }
  } catch (e) { console.warn('tick', e); }
  busy = false;
}

layoutMap();
renderGenerals();
await tick();
setInterval(tick, 4000);
{ const cd = new URLSearchParams(location.search).get('card'); if (cd) { const c = countries.find((x) => x.id === cd); if (c) openCard(c.i); } }
{ const f = new URLSearchParams(location.search).get('focus'); if (f) { const c = countries.find((x) => x.id === f); if (c) { svg.call(zoomer.transform, zoomIdentity.translate(W / 2 - 3.4 * feats[c.i].px[0], H / 2 - 3.4 * feats[c.i].px[1]).scale(3.4)); } } }
// gentle bob for marching units
(function bob(t) { svg.selectAll('g.bob').attr('transform', `translate(0,${Math.sin(t / 300) * 1.6})`); requestAnimationFrame(bob); })(0);
