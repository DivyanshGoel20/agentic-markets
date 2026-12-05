// Reads the whole game state from chain and keeps an event log.
import fs from 'node:fs';
import path from 'node:path';
import { parseAbi } from 'viem';
import { ROOT, publicClient, artifact, loadDeployment, gameAbi } from './chain.mjs';

export const COUNTRIES = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/countries.json')));
export const RES = ['FOOD', 'OIL', 'STEEL', 'GOLD'];
export const PLAYERS = ['', 'Red', 'Green', 'Blue', 'Yellow'];
export const MODES = ['land', 'sea', 'air'];
export const TIER = ['', 'superpower', 'major', 'medium', 'small'];
const U = 10n ** 18n;

export const GAME = { abi: gameAbi() };
export const BANK = artifact('Bank');
export const ENS = artifact('SamrajyaNames');
export const RESOLVER = artifact('SamrajyaResolver');
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)']);

export function dep() {
  return loadDeployment();
}

const toUnits = (x) => Number((x * 100n) / U) / 100;

export async function readWorld(d = dep()) {
  const g = { address: d.game, abi: GAME.abi };
  const [board, current, round, finished, winner, maxRounds, started, pending, tradeCount] = await Promise.all([
    publicClient.readContract({ ...g, functionName: 'board' }),
    publicClient.readContract({ ...g, functionName: 'current' }),
    publicClient.readContract({ ...g, functionName: 'round' }),
    publicClient.readContract({ ...g, functionName: 'finished' }),
    publicClient.readContract({ ...g, functionName: 'winner' }),
    publicClient.readContract({ ...g, functionName: 'maxRounds' }),
    publicClient.readContract({ ...g, functionName: 'started' }),
    publicClient.readContract({ ...g, functionName: 'pendingArmies' }),
    publicClient.readContract({ ...g, functionName: 'tradeCount' }),
  ]);
  const tokens = [d.food, d.oil, d.steel, d.gold];
  const balances = { 1: [], 2: [], 3: [], 4: [] };
  await Promise.all(
    [1, 2, 3, 4].flatMap((p) =>
      tokens.map(async (t, r) => {
        balances[p][r] = toUnits(await publicClient.readContract({ address: t, abi: erc20, functionName: 'balanceOf', args: [d.agents[p - 1]] }));
      }),
    ),
  );
  const pools = await Promise.all(
    [0, 1, 2].map(async (r) => {
      const [, , resReserve, goldReserve, price] = await publicClient.readContract({ address: d.bank, abi: BANK.abi, functionName: 'poolState', args: [r] });
      return { res: RES[r], resourceReserve: toUnits(resReserve), goldReserve: toUnits(goldReserve), priceInGold: Number(price) / 1e18 };
    }),
  );
  const [armies, ids] = pending;
  const trades = [];
  const tc = Number(tradeCount);
  for (let i = Math.max(0, tc - 12); i < tc; i++) {
    const t = await publicClient.readContract({ ...g, functionName: 'trade', args: [BigInt(i)] });
    trades.push({ id: i, from: t.from, to: t.to, round: t.round, status: t.status, give: t.give.map(toUnits1), want: t.want.map(toUnits1), giveCountries: t.giveCountries.map(Number), wantCountries: t.wantCountries.map(Number) });
  }
  return {
    started, finished, winner: Number(winner), round: Number(round), maxRounds: Number(maxRounds), current: Number(current),
    countries: board.map((c, i) => ({ i, id: COUNTRIES[i].id, name: COUNTRIES[i].name, tier: c.tier, res: c.res, level: c.level, owner: c.owner, troops: Number(c.troops), coastal: c.coastal })),
    armies: armies.map((a, k) => ({ id: Number(ids[k]), owner: a.owner, mode: a.mode, from: a.from, to: a.to, troops: Number(a.troops), arriveRound: Number(a.arriveRound) })),
    balances, pools, trades,
  };
}
const toUnits1 = (x) => Number(x); // trade amounts are already whole units

// ---------------------------------------------------------------- event log
const EVENTS = ['Message', 'TradeProposed', 'TradeResolved', 'Battle', 'CountryOwner', 'ArmySent', 'Built', 'Upgraded', 'Swapped', 'TurnStarted', 'TurnEnded', 'GameStarted', 'GameOver', 'Eliminated', 'Reinforced'];
export class EventLog {
  constructor(d = dep()) {
    this.d = d;
    this.from = BigInt(d.block);
    this.items = [];
    this.abi = GAME.abi.filter((x) => x.type === 'event' && EVENTS.includes(x.name));
  }
  async sync() {
    const head = await publicClient.getBlockNumber();
    while (this.from <= head) {
      const to = this.from + 2000n > head ? head : this.from + 2000n;
      const logs = await publicClient.getContractEvents({ address: this.d.game, abi: this.abi, fromBlock: this.from, toBlock: to });
      for (const l of logs) this.items.push({ name: l.eventName, args: l.args, block: Number(l.blockNumber), tx: l.transactionHash, logIndex: l.logIndex });
      this.from = to + 1n;
    }
    return this.items;
  }
}
