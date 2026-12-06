// Runs the four AI generals. Each turn: read the world from chain, ask Claude for orders,
// check them against the rules, then play the whole turn as one multicall transaction.
// Usage: node run.mjs          (waits for the game to be started, plays until it ends)
import fs from 'node:fs';
import path from 'node:path';
import { encodeFunctionData, decodeEventLog } from 'viem';
import { ROOT, publicClient, wallet } from './lib/chain.mjs';
import { readWorld, EventLog, dep, GAME, ENS, RESOLVER, COUNTRIES, RES, PLAYERS, MODES } from './lib/world.mjs';
import { artifact } from './lib/chain.mjs';
const ARMIES = artifact('SamrajyaArmies');
import { think, MODEL } from './lib/brain.mjs';
import { vaultCall, TURN_OP, ORDERS_OP } from './lib/blox.mjs';
import { travel } from './lib/world.mjs';

const d = dep();
const KEYS = ['RED', 'GREEN', 'BLUE', 'YELLOW'];
const W = { 1: wallet(process.env.AGENT_RED_KEY), 2: wallet(process.env.AGENT_GREEN_KEY), 3: wallet(process.env.AGENT_BLUE_KEY), 4: wallet(process.env.AGENT_YELLOW_KEY) };
const AI_PK = { 1: process.env.AGENT_RED_KEY, 2: process.env.AGENT_GREEN_KEY, 3: process.env.AGENT_BLUE_KEY, 4: process.env.AGENT_YELLOW_KEY };
const BC = { 1: wallet(process.env.AGENT_RED_BROADCASTER), 2: wallet(process.env.AGENT_GREEN_BROADCASTER), 3: wallet(process.env.AGENT_BLUE_BROADCASTER), 4: wallet(process.env.AGENT_YELLOW_BROADCASTER) };
const LABEL = { 1: 'red', 2: 'green', 3: 'blue', 4: 'yellow' };
const U = 10n ** 18n;
const FEED_FILES = [path.join(ROOT, 'web/public/feed.json'), path.join(ROOT, 'data/feed.json')];
const LIVE_STATUS_FILE = path.join(ROOT, 'web/public/live-status.json');
const setLiveStatus = (player, detail) => {
  try { fs.writeFileSync(LIVE_STATUS_FILE, JSON.stringify({ game: d.game, player, detail, at: Date.now() })); } catch {}
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const log = new EventLog(d);
const ADMIN = wallet(process.env.KEEPER_KEY || process.env.SEPOLIA_PRIVATE_KEY); // keeper: settles ENS names
let syncQueue = Promise.resolve();
let memoQueue = Promise.resolve();
// Move ENS names of countries that changed hands in this receipt (runs in the background, one at a time).
function syncNames(rc) {
  const ids = new Set(rc.ids || []);
  const armyIds = new Set(rc.armyIds || []);
  for (const l of rc.logs) {
    if (l.address.toLowerCase() !== d.game.toLowerCase()) continue;
    try {
      const ev = decodeEventLog({ abi: GAME.abi, data: l.data, topics: l.topics });
      if (ev.eventName === 'CountryOwner') ids.add(Number(ev.args.country));
      if (['ArmySent', 'Battle', 'Reinforced'].includes(ev.eventName)) armyIds.add(ev.args.id ?? ev.args.armyId);
    } catch {}
  }
  const list = [...ids];
  syncQueue = syncQueue.then(async () => {
    // armies on the march become armyN.<general>.samrajya.eth; arrived armies are retired
    if (d.armies && armyIds.size) {
      try {
        const args = [[...armyIds].map(BigInt)];
        const est = await publicClient.estimateContractGas({ account: ADMIN.account, address: d.armies, abi: ARMIES.abi, functionName: 'sync', args });
        const h = await ADMIN.client.writeContract({ address: d.armies, abi: ARMIES.abi, functionName: 'sync', args, gas: BigInt(Math.min(Math.ceil(Number(est) * 1.4), 16_000_000)) });
        await publicClient.waitForTransactionReceipt({ hash: h });
        console.log(`  ens: armies ${[...armyIds].join(', ')} synced`);
      } catch (e) { console.log('  army names failed', e.shortMessage || e.message); }
    }
    for (let i = 0; i < list.length; i += 4) {
      const part = list.slice(i, i + 4);
      try {
        const est = await publicClient.estimateContractGas({ account: ADMIN.account, address: d.ens, abi: ENS.abi, functionName: 'sync', args: [part] });
        const h = await ADMIN.client.writeContract({ address: d.ens, abi: ENS.abi, functionName: 'sync', args: [part], gas: BigInt(Math.min(Math.ceil(Number(est) * 1.4), 16_000_000)) });
        await publicClient.waitForTransactionReceipt({ hash: h });
        console.log(`  ens: moved ${part.map((c) => COUNTRIES[c].id + '.' + d.ensName).join(', ')}`);
      } catch (e) { console.log('  ens sync failed', e.shortMessage || e.message); }
    }
  });
}
let feed = { game: d.game, model: MODEL, turns: [] };
try { feed = JSON.parse(fs.readFileSync(FEED_FILES[1])); if (feed.game !== d.game) feed = { game: d.game, model: MODEL, turns: [] }; } catch {}
const saveFeed = () => { for (const f of FEED_FILES) { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(feed)); } };

function recentEvents(w, p) {
  const out = [];
  const items = log.items.slice(-80);
  for (const e of items) {
    const a = e.args;
    if (e.name === 'Message' && (Number(a.to) === 0 || Number(a.to) === p || Number(a.from) === p)) out.push(`${PLAYERS[a.from]} ${Number(a.to) ? 'to ' + PLAYERS[a.to] : 'to all'}: "${a.text}"`);
    else if (e.name === 'Battle') out.push(`Battle at ${COUNTRIES[a.country].name}: ${PLAYERS[a.attacker]} ${a.attackTroops} vs ${a.defender ? PLAYERS[a.defender] : 'neutral'} ${a.defendTroops} -> ${a.captured ? 'CAPTURED by ' + PLAYERS[a.attacker] : 'held'} (${a.troopsLeft} left)`);
    else if (e.name === 'TradeResolved') out.push(`trade #${a.id} ${['open', 'ACCEPTED', 'refused', 'expired'][a.status]}`);
    else if (e.name === 'TradeProposed') out.push(`${PLAYERS[a.from]} offered ${PLAYERS[a.to]} trade #${a.id}: "${a.note}"`);
    else if (e.name === 'Eliminated') out.push(`${PLAYERS[a.player]} was ELIMINATED`);
    else if (e.name === 'WarDeclared') out.push(`WAR: ${PLAYERS[a.attacker]} declared war on ${PLAYERS[a.defender]} over ${COUNTRIES[a.country].name}, strike lands round ${a.strikeRound}`);
    else if (e.name === 'DealClosing') out.push(`land deal #${a.id} accepted, closes in round ${a.closeRound}`);
  }
  return out.slice(-30).join('\n');
}

// the general reads back its own plan by resolving its ENS name (e.g. red.war1.samrajya.eth, text "strategy")
async function memoOf(p) {
  try {
    return (await publicClient.getEnsText({ name: `${LABEL[p]}.${d.ensName}`, key: 'strategy', universalResolverAddress: '0xeEeEEEeE14D718C2B47D9923Deab1335E144EeEe' })) || '';
  } catch { return ''; }
}

// Turn the model's orders into contract calls, enforcing the rules locally so the tx won't revert.
function compile(p, w, actions) {
  const bal = [...w.balances[p]];
  const troops = Object.fromEntries(w.countries.map((c) => [c.i, c.troops]));
  const level = Object.fromEntries(w.countries.map((c) => [c.i, c.level]));
  const owned = (i) => w.countries[i]?.owner === p;
  const calls = [];
  const report = [];
  const pid = (name) => PLAYERS.indexOf(name);
  let attacked = false;
  for (const a of actions || []) {
    const r = { ...a };
    try {
      if (a.type === 'build') {
        if (!owned(a.country)) throw 'not your country';
        const n = Math.min(Math.floor(a.troops || 0), Math.floor(bal[0]), Math.floor(bal[2]));
        if (n <= 0) throw 'not enough FOOD/STEEL';
        bal[0] -= n; bal[2] -= n; troops[a.country] += n; r.troops = n;
        calls.push(['build', [a.country, n]]);
      } else if (a.type === 'upgrade') {
        if (!owned(a.country)) throw 'not your country';
        const c = w.countries[a.country];
        if (level[a.country] >= 3) throw 'max level';
        const cost = [[6, 12, 20], [5, 10, 15], [3, 5, 8], [2, 3, 5]][c.tier - 1][level[a.country]];
        if (bal[3] < cost) throw `needs ${cost} GOLD`;
        bal[3] -= cost; level[a.country]++;
        calls.push(['upgrade', [a.country]]);
      } else if (a.type === 'move') {
        const from = a.country, to = a.to, mode = MODES.indexOf(a.mode);
        if (!owned(from)) throw 'not your country';
        if (!(to >= 0 && to < w.countries.length) || to === from || mode < 0) throw 'bad target';
        const tr = travel(from, to, mode, w);
        if (!tr.ok) throw `no ${a.mode} route`;
        const isAttack = w.countries[to].owner !== p;
        if (isAttack && (attacked || w.attacked[p])) throw 'only one attack per turn';
        if (isAttack) attacked = true;
        let n = Math.min(Math.floor(a.troops || 0), troops[from]);
        const oilFor = (k) => (mode === 0 ? Math.ceil(k / 5) : mode === 1 ? Math.ceil(k / 3) : k);
        while (n > 0 && oilFor(n) > Math.floor(bal[1])) n--;
        if (n <= 0) throw 'no troops or OIL';
        bal[1] -= oilFor(n); troops[from] -= n; r.troops = n;
        calls.push(['move', [from, to, n, mode]]);
      } else if (a.type === 'swap') {
        const i = RES.indexOf(a.from_res), o = RES.indexOf(a.to_res);
        if (i < 0 || o < 0 || i === o) throw 'bad resources';
        const amt = Math.min(Number(a.amount || 0), Math.floor(bal[i] * 100) / 100);
        if (amt <= 0) throw `no ${a.from_res}`;
        const wei = BigInt(Math.floor(amt * 100)) * U / 100n;
        bal[i] -= amt;
        bal[o] += estimateOut(w, i, o, amt) * 0.97; // conservative
        r.amount = amt;
        calls.push(['swap', [i, o, wei, 0n]]);
      } else if (a.type === 'say') {
        const to = a.player === 'all' || !a.player ? 0 : pid(a.player);
        if (to < 0 || !a.text) throw 'bad message';
        calls.push(['say', [to, String(a.text).slice(0, 560)]]);
      } else if (a.type === 'propose') {
        const to = pid(a.player);
        if (to <= 0 || to === p) throw 'bad partner';
        const give = norm4(a.give), want = norm4(a.want);
        const gc = (a.give_countries || []).filter((x) => owned(x));
        const wc = (a.want_countries || []).filter((x) => w.countries[x]?.owner === to);
        if (!give.some(Boolean) && !want.some(Boolean) && !gc.length && !wc.length) throw 'empty deal';
        calls.push(['proposeTrade', [to, give.map(BigInt), want.map(BigInt), gc, wc, String(a.text || '').slice(0, 280)]]);
      } else if (a.type === 'respond') {
        const t = w.trades.find((x) => x.id === a.trade_id);
        if (!t || t.to !== p || t.status !== 0) throw 'no such open offer';
        calls.push(['respondTrade', [BigInt(a.trade_id), !!a.accept]]);
      } else throw 'unknown action';
      r.ok = true;
    } catch (err) {
      r.ok = false; r.error = String(err);
    }
    report.push(r);
  }
  return { calls, report };
}
const norm4 = (x) => [0, 1, 2, 3].map((k) => Math.max(0, Math.floor(Number((x || [])[k] || 0))));
function estimateOut(w, i, o, amt) {
  const viaGold = (r, a, sell) => { const pl = w.pools[r]; return sell ? (a * pl.goldReserve) / (pl.resourceReserve + a) : (a * pl.resourceReserve) / (pl.goldReserve + a); };
  if (o === 3) return viaGold(i, amt, true);
  if (i === 3) return viaGold(o, amt, false);
  return viaGold(o, viaGold(i, amt, true), false);
}

const enc = ([fn, args]) => encodeFunctionData({ abi: GAME.abi, functionName: fn, args });

// simulate the whole turn as the empire's vault (the vault is the player on-chain)
async function estimate(p, calls) {
  return publicClient.estimateContractGas({ account: d.vaults[p - 1], address: d.game, abi: GAME.abi, functionName: 'multicall', args: [[...calls.map(enc), enc(['endTurn', []])]] });
}

async function playTurn(p, w) {
  const w8 = W[p];
  const t0 = Date.now();
  let decision;
  try {
    setLiveStatus(p, `${PLAYERS[p]} is reading ENS strategy & planning moves…`);
    decision = await think(p, w, recentEvents(w, p), await memoOf(p));
  } catch (e) {
    console.log(`  ${PLAYERS[p]} brain error: ${e.message}`);
    decision = { thoughts: '(the general hesitated this turn)', memo: '', actions: [] };
  }
  let { calls, report } = compile(p, w, decision.actions);
  const summary = report.filter((r) => r.ok && r.type !== 'note').map((r) => r.type).join(' → ');
  setLiveStatus(p, summary ? `${PLAYERS[p]} planned: ${summary}` : `${PLAYERS[p]} is simulating turn…`);
  if (decision.thoughts) calls.unshift(['note', [String(decision.thoughts).slice(0, 1200)]]), report.unshift({ type: 'note', ok: true });

  // drop any call that would still revert (find the first failing prefix)
  let gas;
  for (let tries = 0; tries < 8; tries++) {
    try { gas = await estimate(p, calls); break; } catch {
      let bad = calls.length - 1;
      for (let k = 1; k <= calls.length; k++) {
        try { await estimate(p, calls.slice(0, k)); } catch { bad = k - 1; break; }
      }
      const okIdx = report.map((r, i) => (r.ok ? i : -1)).filter((i) => i >= 0);
      if (okIdx[bad] !== undefined) { report[okIdx[bad]].ok = false; report[okIdx[bad]].error = 'reverted on chain'; }
      calls.splice(bad, 1);
    }
  }
  if (!gas) gas = await estimate(p, []);
  // the AI signs, its broadcaster submits, the Bloxchain vault executes the turn
  setLiveStatus(p, `${PLAYERS[p]} signed vault meta-tx — submitting to Sepolia…`);
  const turnData = encodeFunctionData({ abi: GAME.abi, functionName: 'multicall', args: [[...calls.map(enc), enc(['endTurn', []])]] });
  let res = await vaultCall(d.vaults[p - 1], W[p].account.address, AI_PK[p], BC[p], d.game, turnData, TURN_OP, BigInt(Math.ceil(Number(gas) * 1.6)) + 2_000_000n);
  if (!res.ok) {
    // a big turn can run past the gas we gave the vault: try once more with plenty before giving up
    console.log(`  ${PLAYERS[p]} turn refused (${res.error}), retrying with more gas`);
    res = await vaultCall(d.vaults[p - 1], W[p].account.address, AI_PK[p], BC[p], d.game, turnData, TURN_OP, BigInt(Math.ceil(Number(gas) * 3)) + 10_000_000n);
  }
  if (!res.ok) {
    console.log(`  ${PLAYERS[p]} turn refused again (${res.error}), ending turn only`);
    res = await vaultCall(d.vaults[p - 1], W[p].account.address, AI_PK[p], BC[p], d.game, encodeFunctionData({ abi: GAME.abi, functionName: 'multicall', args: [[enc(['endTurn', []])]] }), TURN_OP);
  }
  const rc = res.receipt, hash = res.hash;
  console.log(`  ${PLAYERS[p]} r${w.round}: ${calls.length} actions via vault, ${res.ok ? 'ok' : 'FAILED'}, gas ${rc.gasUsed}, ${((Date.now() - t0) / 1000).toFixed(0)}s`);

  syncNames(rc);
  setLiveStatus(p, `${PLAYERS[p]} turn confirmed on-chain — syncing ENSv2 names…`);
  feed.turns.push({ round: w.round, player: p, thoughts: decision.thoughts, memo: decision.memo, actions: report, tx: hash, status: rc.status, at: Date.now() });
  saveFeed();

  // remember the plan on the general's ENS name (does not block the next general)
  if (decision.memo) {
    const data = encodeFunctionData({ abi: ENS.abi, functionName: 'setRecord', args: [LABEL[p], 'strategy', String(decision.memo).slice(0, 900)] });
    memoQueue = memoQueue.then(() => vaultCall(d.vaults[p - 1], W[p].account.address, AI_PK[p], BC[p], d.ens, data, ORDERS_OP, 6_000_000n)).catch((e) => console.log('  memo failed', e.shortMessage || e.message));
  }
  // standing orders pinned on the general's own countries' ENS names
  for (const o of (decision.orders || []).slice(0, 2)) {
    const c = w.countries[o.country];
    if (!c || c.owner !== p || !o.text) continue;
    const data = encodeFunctionData({ abi: ENS.abi, functionName: 'setRecord', args: [COUNTRIES[o.country].id, 'orders', String(o.text).slice(0, 280)] });
    memoQueue = memoQueue.then(async () => { const r = await vaultCall(d.vaults[p - 1], W[p].account.address, AI_PK[p], BC[p], d.ens, data, ORDERS_OP, 6_000_000n); if (r.ok) console.log(`  orders on ${COUNTRIES[o.country].id}.${d.ensName}: "${o.text}"`); }).catch((e) => console.log('  orders failed', e.shortMessage || e.message));
  }
}

// Settle any ENS names still owed to a conqueror (e.g. after a restart).
async function sweepNames() {
  const owed = [];
  for (let c = 0; c < COUNTRIES.length; c++) {
    const p = await publicClient.readContract({ address: d.ens, abi: ENS.abi, functionName: 'pendingOwner', args: [c] });
    if (p !== '0x0000000000000000000000000000000000000000') owed.push(c);
  }
  const [, pendingIds] = await publicClient.readContract({ address: d.game, abi: GAME.abi, functionName: 'pendingArmies' });
  syncNames({ logs: [], ids: owed, armyIds: pendingIds.map(Number) });
}

async function main() {
  console.log(`Samrajya generals online. Game ${d.game} (${d.ensName}), model ${MODEL}`);
  sweepNames().catch(() => {});
  let last = '';
  for (;;) {
    let w;
    try { await log.sync(); w = await readWorld(d); } catch (e) { console.log('read error', e.shortMessage || e.message); await sleep(5000); continue; }
    if (!w.started || w.paused) { await sleep(8000); continue; }
    if (w.finished) {
      feed.winner = w.winner; saveFeed();
      console.log(`GAME OVER. ${PLAYERS[w.winner]} wins in round ${w.round}.`);
      return;
    }
    const key = `${w.round}:${w.current}`;
    if (key === last) { await sleep(3000); continue; }
    last = key;
    try { await playTurn(w.current, w); } catch (e) { console.log(`  turn error: ${e.shortMessage || e.message}`); last = ''; await sleep(5000); }
  }
}

main();
