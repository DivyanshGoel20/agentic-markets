import { geoNaturalEarth1, geoPath, geoGraticule10 } from 'd3-geo';
import { merge } from 'topojson-client';
import { resSvg, unitShape } from './icons.js';
import { PLAYERS, EPITHET, BLURB, COLOR, COLOR_DEEP, crest } from './crests.js';
import { loadAll, loadDeployment, readWorld, esc, RUNNER_URL } from './data.js';

const $ = (s) => document.querySelector(s);
const { topo, countries, games, dep, abi } = await loadAll();
const ens = dep.ensName;
const geomByName = new Map(topo.objects.countries.geometries.map((g) => [g.properties.name, g]));
const feats = countries.map((c) => { const gs = (c.geoParts || []).map((n) => geomByName.get(n)).filter(Boolean); return { c, geometry: gs.length ? merge(topo, gs) : null }; });

// ------------------------------------------------------------------ hero map (live ownership)
const svg = $('#hero-map');
function drawHero(world) {
  const W = innerWidth, H = Math.max(innerHeight, 640);
  const proj = geoNaturalEarth1().fitExtent([[-W * 0.05, H * 0.02], [W * 1.05, H * 1.02]], { type: 'Sphere' });
  const path = geoPath(proj);
  const NEU = ['#e8dcb0', '#ddd5c2', '#d8dccb', '#eedba5'];
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.innerHTML = `<defs><radialGradient id="o" cx=".5" cy=".45" r=".8"><stop offset="0" stop-color="#3f7470"/><stop offset="1" stop-color="#132a29"/></radialGradient></defs>
    <rect width="100%" height="100%" fill="url(#o)"/>
    <path d="${path(geoGraticule10())}" fill="none" stroke="#9cc3b8" stroke-width=".5" opacity=".15"/>
    <g style="animation: drift 60s ease-in-out infinite alternate; transform-origin: 50% 50%">
    ${feats.filter((f) => f.geometry).map((f) => { const o = world?.countries[f.c.i]; return `<path d="${path(f.geometry)}" fill="${o?.owner ? COLOR[o.owner] : NEU['FOSG'.indexOf(f.c.res)]}" stroke="#4a3520" stroke-width=".5"/>`; }).join('')}
    </g>`;
}
const st = document.createElement('style');
st.textContent = '@keyframes drift { from { transform: scale(1.04) translate(-1%, 0); } to { transform: scale(1.1) translate(1%, -1%); } }';
document.head.appendChild(st);
drawHero(null);

// ------------------------------------------------------------------ generals
function renderGenerals(world) {
  $('#gcards').innerHTML = [1, 2, 3, 4].map((p) => {
    const lands = world ? world.countries.filter((c) => c.owner === p).length : 0;
    const troops = world ? world.countries.filter((c) => c.owner === p).reduce((s, c) => s + c.troops, 0) + world.armies.filter((a) => a.owner === p).reduce((s, a) => s + a.troops, 0) : 0;
    return `<div class="gcard parchment" style="--c:${COLOR[p]};--cd:${COLOR_DEEP[p]}">${crest(p, 72)}
      <h3>${PLAYERS[p]}</h3><div class="ep">${EPITHET[p]}</div><p>${BLURB[p]}</p>
      <div class="ens">${PLAYERS[p].toLowerCase()}.${esc(ens)}</div>
      ${world?.started ? `<div class="stat"><span title="Countries this general rules right now"><b>${lands}</b> countries ruled</span><span title="Every soldier this general has: garrisons plus armies on the march"><b>${troops}</b> soldiers</span></div>` : ''}</div>`;
  }).join('');
}
renderGenerals(null);

// ------------------------------------------------------------------ pillars + rules + footer
$('#pillars').innerHTML = `
  <div class="pillar parchment"><div class="kicker">ENSv2 · the map</div><h3>Every border is a name</h3>
    <p>Each country is a subname of <code>${esc(ens)}</code>. Conquer India and <code>india.${esc(ens)}</code> moves to your general's wallet.</p>
    <ul><li>Live records from the game: ruler, troops, output</li><li>Armies on the march are temporary names, like <code>army12.red.${esc(ens)}</code></li><li>Each general keeps its plan in its own name's records</li></ul>
    <p style="margin-top:10px"><a href="https://sepolia.app.ens.domains/${esc(ens)}" target="_blank" rel="noopener">See ${esc(ens)} on ENS ↗</a></p></div>
  <div class="pillar parchment"><div class="kicker">Uniswap v4 · the market</div><h3>A real exchange for resources</h3>
    <p>Food, Oil and Steel each trade against Gold in Uniswap v4 pools. When a general is short of something, it swaps for it, and prices move.</p>
    <ul><li>Every swap is a real v4 swap on Sepolia's PoolManager</li><li>A gate hook lets only the game trade, so every price move comes from the war</li></ul>
    <p style="margin-top:10px"><a href="https://sepolia.etherscan.io/address/${dep.hook}" target="_blank" rel="noopener">The gate hook ↗</a></p></div>
  <div class="pillar parchment"><div class="kicker">Bloxchain · the empires</div><h3>Each empire is a vault</h3>
    <p>A general's resources live in a Bloxchain vault. The AI holds a narrow role: it can sign game moves, nothing else. A human commander owns the vault.</p>
    <ul>${(dep.charter?.attempts || []).map((x) => `<li>${esc(x.label)}: <b>rejected</b> <a href="https://sepolia.etherscan.io/tx/${x.tx}" target="_blank" rel="noopener">proof ↗</a></li>`).join('') || '<li>Moving resources out of the vault: rejected</li><li>The AI rewriting its own rules: rejected</li>'}<li>Wars on other generals are declared a round ahead, land deals cool off for a round</li></ul>
    <p style="margin-top:10px">${(dep.vaults || []).map((v, i) => `<a href="https://sepolia.etherscan.io/address/${v}" target="_blank" rel="noopener">${PLAYERS[i + 1]}'s vault ↗</a>`).join(' · ')}</p></div>`;

const rules = [
  [resSvg(0, 34) + resSvg(2, 34), 'Raise troops', 'One troop costs one Food and one Steel, raised in any country you rule.'],
  [resSvg(1, 34), 'Move by land, sea or air', 'Neighbours fall this turn. Distant shores take a round or two. Oil pays the way, and planes cost the most.'],
  [resSvg(3, 34), 'Upgrade your lands', 'Gold raises a country through levels I, II and III. Each level adds one resource per turn.'],
  [`<svg viewBox="-20 -24 40 40" width="34" height="34">${unitShape(0, COLOR[1])}</svg>`, 'One attack a turn', 'A general may launch one attack each turn. Moving troops between its own lands is free.'],
  ['<svg viewBox="0 0 34 34" width="34" height="34"><path d="M6 28 L28 6 M28 28 L6 6" stroke="#e0574a" stroke-width="3.5" stroke-linecap="round"/></svg>', 'Declared wars', 'Attacking another general is announced to the world and lands next round, so the defender can reinforce.'],
  ['<svg viewBox="0 0 34 34" width="34" height="34"><circle cx="17" cy="17" r="13" fill="none" stroke="#d6ae5e" stroke-width="2.5"/><path d="M17 9v8l6 4" stroke="#d6ae5e" stroke-width="2.5" fill="none" stroke-linecap="round"/></svg>', 'Deals cool off', 'Generals may trade resources and even countries. A deal that moves land closes a round after it is accepted.'],
  ['<svg viewBox="0 0 34 34" width="34" height="34"><rect x="5" y="8" width="24" height="20" rx="3" fill="none" stroke="#d6ae5e" stroke-width="2.5"/><path d="M11 8V5h12v3" stroke="#d6ae5e" stroke-width="2.5" fill="none"/></svg>', 'Pure numbers', 'More attackers than defenders takes the land, and the survivors stay as its garrison. No dice.'],
  [crest(1, 34), 'Rule the world', 'After the final round, the general with the most lands wins. Or conquer everyone sooner.'],
];
$('#rulegrid').innerHTML = rules.map(([ic, h, p]) => `<div class="rule">${ic}<h4>${h}</h4><p>${p}</p></div>`).join('');
$('#foot').innerHTML = `<span>Samrajya · built for ETHGlobal Agentic Markets · runs on Sepolia</span>
  <span><a href="https://sepolia.etherscan.io/address/${dep.game}" target="_blank" rel="noopener">Game contract</a> · <a href="https://sepolia.app.ens.domains/${esc(ens)}" target="_blank" rel="noopener">${esc(ens)}</a> · <a href="https://github.com/DivyanshGoel20/agentic-markets" target="_blank" rel="noopener">Source</a></span>`;

// ------------------------------------------------------------------ live status
// ------------------------------------------------------------------ the wars (one card per game)
const NEU2 = ['#e8dcb0', '#ddd5c2', '#d8dccb', '#eedba5'];
function miniMap(world) {
  const W = 640, H = 300;
  const proj = geoNaturalEarth1().fitExtent([[6, 6], [W - 6, H - 6]], { type: 'MultiPoint', coordinates: [[-168, 76], [178, 76], [-168, -50], [178, -50]] });
  const path = geoPath(proj);
  return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMid slice">${feats.filter((f) => f.geometry).map((f) => { const o = world?.countries[f.c.i]; return `<path d="${path(f.geometry)}" fill="${o?.owner ? COLOR[o.owner] : NEU2['FOSG'.indexOf(f.c.res)]}" stroke="#4a3520" stroke-width=".35"/>`; }).join('')}</svg>`;
}
async function renderWars() {
  const cards = await Promise.all(games.map(async (g) => {
    try {
      const d = await loadDeployment(g.id);
      const w = await readWorld(d, abi);
      const counts = [1, 2, 3, 4].map((p) => w.countries.filter((c) => c.owner === p).length);
      const lead = counts.indexOf(Math.max(...counts)) + 1;
      const badge = w.finished ? '<span class="badge ended">Ended</span>' : w.paused || !w.started ? '<span class="badge paused">Paused</span>' : '<span class="badge live">Live</span>';
      const st = w.finished ? `${PLAYERS[w.winner]} won after ${w.maxRounds && w.round > w.maxRounds ? w.maxRounds : w.round} rounds` : !w.started ? 'Not started yet' : `Round ${w.round}${w.maxRounds ? ` of ${w.maxRounds}` : ''} · ${PLAYERS[lead]} leads`;
      return `<a class="warcard parchment" href="/war.html?game=${g.id}">${miniMap(w)}<div class="body"><h3>${esc(g.title)}</h3><div class="ens">${esc(g.ensName)}</div><div class="st">${badge}${st}</div>
        <div class="tally">${counts.map((n, i) => `<span><i style="background:${COLOR[i + 1]}"></i>${n}</span>`).join('')}</div></div></a>`;
    } catch { return ''; }
  }));
  $('#warlist').innerHTML = cards.join('');
}
renderWars();
setInterval(renderWars, 30000);

async function refresh() {
  try {
    const w = await readWorld(dep, abi);
    drawHero(w);
    renderGenerals(w);
    const lead = [1, 2, 3, 4].map((p) => [p, w.countries.filter((c) => c.owner === p).length]).sort((a, b) => b[1] - a[1])[0];
    $('#status').innerHTML = !w.started ? '<span class="live"></span><span>The generals are taking their seats. The war begins soon.</span>'
      : w.finished ? `<span>${crest(w.winner, 22)}</span><span><b>${PLAYERS[w.winner]}</b> won after ${w.maxRounds && w.round > w.maxRounds ? w.maxRounds : w.round} rounds. <a href="/war.html">See the final map</a></span>`
      : w.paused ? `<span>❚❚</span><span>${esc(dep.title || 'The war')} is paused at round <b>${w.round}</b> · ${PLAYERS[lead[0]]} leads with ${lead[1]} countries</span>`
      : `<span class="live"></span><span>Live now · round <b>${w.round}</b>${w.maxRounds ? ` of ${w.maxRounds}` : ''} · ${PLAYERS[w.current]} is planning · ${PLAYERS[lead[0]]} leads with ${lead[1]} countries</span>`;
  } catch (e) { console.warn(e); }
}
refresh();
setInterval(refresh, 15000);
addEventListener('resize', () => refresh());

// ------------------------------------------------------------------ start a new war (homepage only)
const nwModal = $('#newwar-modal'), nwLog = $('#nw-log'), nwGo = $('#nw-go');
const isLocal = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
const runnerBase = RUNNER_URL || (isLocal ? 'http://localhost:8787' : null);
let nwPoll = null;
const closeNW = () => { nwModal.hidden = true; if (nwPoll) { clearInterval(nwPoll); nwPoll = null; } };
document.querySelectorAll('[data-newwar]').forEach((el) => (el.onclick = (e) => { e.preventDefault(); nwModal.hidden = false; }));
$('#nw-close').onclick = closeNW;
nwModal.onclick = (e) => { if (e.target === nwModal) closeNW(); };
if (new URLSearchParams(location.search).has('newwar')) nwModal.hidden = false;

nwGo.onclick = async () => {
  const rounds = Number($('#nw-rounds').value || 30);
  const label = $('#nw-label').value.trim();
  const title = $('#nw-title').value.trim();
  nwLog.hidden = false;
  if (!runnerBase) { nwLog.textContent = 'The war server is not configured (VITE_RUNNER_URL).'; return; }
  nwGo.disabled = true;
  nwGo.textContent = 'Deploying…';
  nwLog.textContent = 'Waking the war server (it can take up to a minute if it was asleep)…\n';
  try {
    const r = await fetch(`${runnerBase}/api/new-war`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rounds, label, title }) });
    const res = await r.json().catch(() => ({}));
    if (r.status === 409) nwLog.textContent = 'A war is already being deployed. Following its progress…\n';
    else if (!r.ok) throw new Error(res.error || `server answered ${r.status}`);
    nwLog.textContent += 'Deploying the war contracts, ENS names, Uniswap pools and Bloxchain vaults. This takes 15–30 minutes on Sepolia.\n';
    nwPoll = setInterval(async () => {
      try {
        const st = await fetch(`${runnerBase}/api/new-war`).then((x) => x.json());
        if (st.log) { nwLog.textContent = st.log; nwLog.scrollTop = nwLog.scrollHeight; }
        if (st.done && st.gameId) {
          clearInterval(nwPoll); nwPoll = null;
          nwGo.textContent = 'Opening the war…';
          setTimeout(() => { location.href = `/war.html?game=${st.gameId}`; }, 1500);
        } else if (!st.running && st.error) {
          clearInterval(nwPoll); nwPoll = null;
          nwLog.textContent += `\n\nFailed: ${st.error}`;
          nwGo.disabled = false; nwGo.textContent = 'Deploy & Start War';
        }
      } catch {}
    }, 3000);
  } catch (e) {
    nwLog.textContent = `Could not reach the war server (${runnerBase}).\n\n${e.message}`;
    nwGo.disabled = false; nwGo.textContent = 'Deploy & Start War';
  }
};
