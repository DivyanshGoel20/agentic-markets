// Chain access shared by the home page and the war board.
import { createPublicClient, http, fallback } from 'viem';
import { sepolia } from 'viem/chains';

export const RES = ['Food', 'Oil', 'Steel', 'Gold'];
export const TIER = ['', 'Superpower', 'Major power', 'Medium power', 'Small nation'];
export const MODE = ['by land', 'by sea', 'by air'];
export const ROMAN = ['', 'I', 'II', 'III'];
export const U = 1e18;
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export const sepoliaChain = {
  ...sepolia,
  rpcUrls: {
    default: { http: ['https://ethereum-sepolia-rpc.publicnode.com', 'https://sepolia.gateway.tenderly.co'] },
  },
};

export const client = createPublicClient({
  chain: sepoliaChain,
  transport: fallback([http('https://ethereum-sepolia-rpc.publicnode.com', { timeout: 20000 }), http('https://sepolia.gateway.tenderly.co', { timeout: 20000 })]),
});

export const RUNNER_URL = (import.meta.env.VITE_RUNNER_URL || '').replace(/\/+$/, '');

const DIRECTORY_ABI = [
  { type: 'function', name: 'ids', stateMutability: 'view', inputs: [], outputs: [{ type: 'string[]' }] },
  { type: 'function', name: 'record', stateMutability: 'view', inputs: [{ type: 'string' }], outputs: [{ type: 'string' }] },
];
const directoryCache = new Map();
const romanSort = (a, b) => a.title.localeCompare(b.title, 'en', { numeric: true });

/** Every war: the on-chain WarDirectory (survives server restarts), merged with the static list. */
export async function loadGames() {
  const games = await fetch('/games.json').then((r) => r.json()).catch(() => []);
  try {
    const { address } = await fetch('/war-directory.json').then((r) => r.json());
    const ids = await client.readContract({ address, abi: DIRECTORY_ABI, functionName: 'ids' });
    await Promise.all(ids.map(async (id) => {
      const dep = JSON.parse(await client.readContract({ address, abi: DIRECTORY_ABI, functionName: 'record', args: [id] }));
      directoryCache.set(id, dep);
      if (!games.some((g) => g.id === id)) games.push({ id, title: dep.title || dep.ensName, ensName: dep.ensName, game: dep.game });
    }));
  } catch (e) { console.warn('war directory', e); }
  return games.sort(romanSort);
}

/** Loads the map, the list of games, and the selected game (?game=<id>, default the first). */
export async function loadAll(id = new URLSearchParams(location.search).get('game')) {
  const [topo, countries, games, abi] = await Promise.all([
    fetch('/countries-50m.json').then((r) => r.json()),
    fetch('/countries.json').then((r) => r.json()),
    loadGames(),
    fetch('/abi.json').then((r) => r.json()),
  ]);
  const gameId = games.some((g) => g.id === id) ? id : games[0].id;
  const dep = await loadDeployment(gameId);
  return { topo, countries, games, gameId, dep, abi };
}
export const loadDeployment = async (id) => {
  if (directoryCache.has(id)) return directoryCache.get(id);
  const r = await fetch(`/games/${id}/deployment.json`).catch(() => null);
  if (r?.ok) return r.json();
  await loadGames();
  return directoryCache.get(id);
};

const COLORS = ['red', 'green', 'blue', 'yellow'];
/** Names instead of addresses: a general's vault or wallet shows as red.samrajya.eth. */
export function generalName(addr, dep) {
  if (!addr) return null;
  const a = addr.toLowerCase();
  for (let i = 0; i < 4; i++) {
    if (dep.vaults?.[i]?.toLowerCase() === a || dep.generals?.[i]?.toLowerCase() === a || dep.agents?.[i]?.toLowerCase() === a) return `${COLORS[i]}.${dep.ensName}`;
  }
  if (dep.ens?.toLowerCase() === a) return `${dep.ensName} (unclaimed)`;
  if (dep.game?.toLowerCase() === a) return dep.ensName;
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

const erc = [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ type: 'address' }], outputs: [{ type: 'uint256' }] }];
export async function readWorld(dep, abi) {
  const G = { address: dep.game, abi: abi.game };
  const r = (fn, args = []) => client.readContract({ ...G, functionName: fn, args });
  const [board, current, round, finished, winner, maxRounds, started, pending, order, paused] = await Promise.all([
    r('board'), r('current'), r('round'), r('finished'), r('winner'), r('maxRounds'), r('started'), r('pendingArmies'), r('order'), r('paused').catch(() => false),
  ]);
  const tokens = [dep.food, dep.oil, dep.steel, dep.gold];
  const players = dep.vaults || dep.agents;
  const balances = [null, ...(await Promise.all(players.map((pl) => Promise.all(tokens.map((t) => client.readContract({ address: t, abi: erc, functionName: 'balanceOf', args: [pl] }).then((v) => Number(v) / U))))))];
  const pools = await Promise.all([0, 1, 2].map((x) => client.readContract({ address: dep.bank, abi: abi.bank, functionName: 'poolState', args: [x] }).then((s) => ({ res: Number(s[2]) / U, gold: Number(s[3]) / U, price: Number(s[4]) / U }))));
  const [armies, ids] = pending;
  return {
    started, finished, paused, winner: Number(winner), round: Number(round), maxRounds: Number(maxRounds), current: Number(current), order: started ? order.map(Number) : [],
    countries: board.map((c, i) => ({ i, tier: c.tier, res: c.res, level: c.level, owner: c.owner, troops: Number(c.troops), coastal: c.coastal })),
    armies: armies.map((a, j) => ({ id: Number(ids[j]), owner: a.owner, mode: a.mode, from: a.from, to: a.to, troops: Number(a.troops), arriveRound: Number(a.arriveRound) })),
    balances, pools,
  };
}

const EVT = new Set(['Thought', 'Message', 'TradeProposed', 'TradeResolved', 'DealClosing', 'Battle', 'ArmySent', 'WarDeclared', 'Built', 'Upgraded', 'Swapped', 'GameStarted', 'GameOver', 'Eliminated']);
export async function syncEvents(dep, abi, cursor) {
  const evAbi = abi.game.filter((x) => x.type === 'event' && EVT.has(x.name));
  const head = await client.getBlockNumber();
  const out = [];
  while (cursor.lastBlock <= head) {
    const to = cursor.lastBlock + 2000n > head ? head : cursor.lastBlock + 2000n;
    const logs = await client.getContractEvents({ address: dep.game, abi: evAbi, fromBlock: cursor.lastBlock, toBlock: to });
    for (const l of logs) out.push({ name: l.eventName, a: l.args, tx: l.transactionHash, block: Number(l.blockNumber) });
    cursor.lastBlock = to + 1n;
  }
  return out;
}
