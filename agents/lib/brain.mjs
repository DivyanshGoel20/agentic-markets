// The general's brain: builds the briefing and asks Claude for this turn's orders.
import Anthropic from '@anthropic-ai/sdk';
import { COUNTRIES, RES, PLAYERS, MODES, TIER, travel, distanceKm } from './world.mjs';

const client = new Anthropic({ maxRetries: 4, timeout: 180_000 });
export const MODEL = process.env.AGENT_MODEL || 'claude-opus-5-5';

export const PERSONALITY = {
  1: 'You are RED, "the Conqueror". You believe the world belongs to whoever takes it. You expand aggressively, strike rivals before they grow, and talk like a confident warlord. Bold, never reckless with your last troops.',
  2: 'You are GREEN, "the Builder". You grow a strong economy first: upgrade productive countries, hold defensible blocks of land, then expand with overwhelming force. Calm, patient, long-term.',
  3: 'You are BLUE, "the Merchant". You win through the market and deals: trade resources on the exchange, buy and sell countries with other generals, and only fight when it pays. Charming, persuasive, always negotiating.',
  4: 'You are YELLOW, "the Opportunist". You strike weakly defended targets, exploit wars between others, and make deals you may later outgrow. Cunning and quick.',
};

const RULES = `SAMRAJYA - four AI generals fight to rule the world map (175 countries). You play by on-chain rules:
- Each country produces ONE resource every turn of its owner: FOOD, OIL, STEEL or GOLD. Output = 4 (superpower), 3 (major), 2 (medium), 1 (small), +1 per upgrade level (max 3 upgrades).
- At the start of your turn you collect output from every country you own, and your armies that are due arrive and fight.
- BUILD troops in a country you own: 1 troop costs 1 FOOD + 1 STEEL.
- UPGRADE a country you own for GOLD (cost depends on its size and level, shown as upgradeCost).
- MOVE troops from a country you own. Travel depends on distance:
  * land: only to a country that borders yours by land. Lands THIS turn. 1 OIL per 5 troops.
  * sea: target must have a coast. Under 1500 km lands this turn, under 5000 km next round, farther in 2 rounds. A landlocked start first marches to a coastal neighbour (+1 round). 1 OIL per 3 troops.
  * air: anywhere. Under 3000 km lands this turn, farther next round. 1 OIL per troop (expensive).
  Troops leave immediately. Each country lists what it can reach and when.
- ONE ATTACK PER TURN: you may launch at most one army at a country you don't own each turn. Moving troops between your own countries is unlimited.
- DECLARED WAR: attacking another general's country is announced to the world and never lands sooner than next round, so the defender can reinforce. Attacking neutral land follows the travel times above.
- On arrival: into your own country they reinforce; otherwise BATTLE, pure numbers: if attackers > defenders the country is captured and keeps the difference as its garrison; otherwise attackers die and defenders lose that many. Unowned (Neutral) countries are defended by neutral garrisons: superpower 25, major 15, medium 8, small 3.
- SWAP resources on the exchange: Uniswap v4 pools FOOD/GOLD, OIL/GOLD, STEEL/GOLD (0.3% fee, prices move with trades). Non-GOLD to non-GOLD routes through GOLD.
- Diplomacy: you MAY send messages (public or direct) and propose deals to one general: resources and/or countries for resources and/or countries. They accept or refuse on their turn; offers expire after a round. A deal that moves countries cools off for one round after acceptance before it closes. Only talk or trade when it truly helps you; silence is fine.
- Your empire plays from a Bloxchain vault: you can only make game moves, never move resources out by other means.
- Owning a country means owning its ENS name (e.g. india.samrajya.eth). Your memo is stored on your ENS name as your strategy notes for future turns.
- Win: rule the most countries when the game ends (tie-break: total output), or conquer everyone.
Think like a strong strategy player: keep enough OIL to move, don't strand armies, guard your borders against incoming armies, expand where garrisons are weak, and use the market to fix shortages.`;

export const SYSTEM = (p) => `${RULES}\n\n${PERSONALITY[p]}\n\nReply ONLY with the JSON object described by the schema. "orders" (0-2 items) are standing orders you pin on your own countries' ENS names, e.g. {"country": 42, "text": "hold the border, keep 10 troops"}; use them when a country's role changes. Keep "thoughts" to 2-4 sentences in your own voice (spectators read them). Keep messages under 280 characters.`;

const nullableInt = { type: ['integer', 'null'] };
export const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['thoughts', 'memo', 'orders', 'actions'],
  properties: {
    thoughts: { type: 'string' },
    memo: { type: 'string' },
    orders: {
      type: 'array',
      items: { type: 'object', additionalProperties: false, required: ['country', 'text'], properties: { country: { type: 'integer' }, text: { type: 'string' } } },
    },
    actions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['type', 'country', 'to', 'troops', 'mode', 'from_res', 'to_res', 'amount', 'player', 'text', 'trade_id', 'accept', 'give', 'want', 'give_countries', 'want_countries'],
        properties: {
          type: { type: 'string', enum: ['build', 'upgrade', 'move', 'swap', 'say', 'propose', 'respond'] },
          country: nullableInt,
          to: nullableInt,
          troops: nullableInt,
          mode: { anyOf: [{ type: 'string', enum: ['land', 'sea', 'air'] }, { type: 'null' }] },
          from_res: { anyOf: [{ type: 'string', enum: RES }, { type: 'null' }] },
          to_res: { anyOf: [{ type: 'string', enum: RES }, { type: 'null' }] },
          amount: { type: ['number', 'null'] },
          player: { anyOf: [{ type: 'string', enum: ['Red', 'Green', 'Blue', 'Yellow', 'all'] }, { type: 'null' }] },
          text: { type: ['string', 'null'] },
          trade_id: nullableInt,
          accept: { type: ['boolean', 'null'] },
          give: { type: ['array', 'null'], items: { type: 'integer' } },
          want: { type: ['array', 'null'], items: { type: 'integer' } },
          give_countries: { type: ['array', 'null'], items: { type: 'integer' } },
          want_countries: { type: ['array', 'null'], items: { type: 'integer' } },
        },
      },
    },
  },
};

const ACTION_HELP = `ACTIONS (each object must include every field; use null for fields that don't apply):
- {"type":"build","country":<id>,"troops":<n>}
- {"type":"upgrade","country":<id>}
- {"type":"move","country":<from id>,"to":<target id>,"troops":<n>,"mode":"land|sea|air"}
- {"type":"swap","from_res":"FOOD|OIL|STEEL|GOLD","to_res":"...","amount":<units to sell>}
- {"type":"say","player":"all|Red|Green|Blue|Yellow","text":"..."}
- {"type":"propose","player":"<general>","give":[food,oil,steel,gold],"want":[food,oil,steel,gold],"give_countries":[ids],"want_countries":[ids],"text":"pitch"}
- {"type":"respond","trade_id":<id>,"accept":true|false}
Actions run in order, so swap before you build if you need the resources. Your turn ends after them.`;

const owner = (o) => (o === 0 ? 'Neutral' : PLAYERS[o]);

export function briefing(p, w, recent, memo) {
  const me = w.countries.filter((c) => c.owner === p);
  const mine = me
    .map((c) => {
      const C = COUNTRIES[c.i];
      const nb = C.neighbors.map((j) => `${j}:${w.countries[j].name}(${owner(w.countries[j].owner)},${w.countries[j].troops})`).join(' ');
      const reach = w.countries
        .filter((t) => t.owner !== p && t.i !== c.i && !C.neighbors.includes(t.i))
        .map((t) => { const s = travel(c.i, t.i, 1, w), a = travel(c.i, t.i, 2, w); return { t, s, a, km: distanceKm(c.i, t.i) }; })
        .filter((x) => x.km < 5000)
        .sort((x, y) => x.t.troops - y.t.troops || x.km - y.km)
        .slice(0, 6)
        .map((x) => `${x.t.i}:${x.t.name}(${owner(x.t.owner)},${x.t.troops}) ${x.km}km sea:${x.s.ok ? 'r+' + x.s.rounds : 'no'} air:r+${x.a.rounds}`)
        .join('; ');
      return `#${c.i} ${c.name} [${TIER[c.tier]}, ${RES[c.res]} x${(5 - c.tier) + c.level}, lvl ${c.level}, troops ${c.troops}${c.coastal ? ', coastal' : ', landlocked'}]\n   land (lands this turn, or next round if a general owns it): ${nb || 'none (island)'}\n   other weak targets in range (r+0 = this turn): ${reach || 'none within 5000 km'}`;
    })
    .join('\n');
  const others = w.countries
    .filter((c) => c.owner !== p)
    .map((c) => `${c.i}:${c.name}|${owner(c.owner)}|${TIER[c.tier][0]}|${RES[c.res][0]}|${c.troops}${c.coastal ? '' : '|landlocked'}`)
    .join('\n');
  const rivals = [1, 2, 3, 4]
    .filter((q) => q !== p)
    .map((q) => {
      const n = w.countries.filter((c) => c.owner === q).length;
      return `${PLAYERS[q]}: ${n} countries, resources ${w.balances[q].map((v, r) => `${RES[r]} ${v}`).join(', ')}`;
    })
    .join('\n');
  const armies = w.armies
    .map((a) => `${w.countries[a.to].owner === p && a.owner !== p ? '⚠ WAR ON YOU: ' : ''}${PLAYERS[a.owner]} army ${a.troops} troops ${w.countries[a.from].name} -> #${a.to} ${w.countries[a.to].name} (${owner(w.countries[a.to].owner)}) by ${MODES[a.mode]}, lands round ${a.arriveRound}`)
    .join('\n');
  const offers = w.trades
    .filter((t) => t.to === p && t.status === 0 && w.round <= t.round + 1)
    .map((t) => `trade #${t.id} from ${PLAYERS[t.from]}: gives ${fmtRes(t.give)} ${fmtC(w, t.giveCountries)} for ${fmtRes(t.want)} ${fmtC(w, t.wantCountries)}`)
    .join('\n');
  const prices = w.pools.map((x) => `${x.res}: ${x.priceInGold.toFixed(3)} GOLD (pool ${x.resourceReserve} ${x.res} / ${x.goldReserve} GOLD)`).join('\n');
  const upg = me.map((c) => `${c.i}:${c.level >= 3 ? 'max' : costOf(c)}`).join(' ');

  return `ROUND ${w.round}${w.maxRounds ? ` of ${w.maxRounds}` : ''}. You are ${PLAYERS[p]}.${w.attacked[p] ? ' You have already attacked this round.' : ''}
YOUR RESOURCES (after this turn's income): ${w.balances[p].map((v, r) => `${RES[r]} ${v}`).join(', ')}
YOUR COUNTRIES (${me.length}):
${mine || '(none left)'}
UPGRADE COSTS (GOLD): ${upg}

ARMIES ON THE MOVE:
${armies || '(none)'}

RIVALS:
${rivals}

EXCHANGE PRICES:
${prices}

OFFERS WAITING FOR YOUR ANSWER:
${offers || '(none)'}

RECENT EVENTS:
${recent || '(quiet)'}

YOUR MEMO FROM LAST TURN (stored on your ENS name):
${memo || '(empty)'}

ALL OTHER COUNTRIES (id:name|owner|tier s/m/M/S|resource|troops):
${others}

${ACTION_HELP}`;
}

function costOf(c) {
  const t = [[6, 12, 20], [5, 10, 15], [3, 5, 8], [2, 3, 5]];
  return t[c.tier - 1][c.level];
}
const fmtRes = (a) => a.map((v, r) => (v ? `${v} ${RES[r]}` : '')).filter(Boolean).join(' + ') || 'nothing';
const fmtC = (w, ids) => (ids.length ? '+ countries ' + ids.map((i) => `#${i} ${w.countries[i].name}`).join(', ') : '');

// Ask Claude, retrying when the connection drops or the API is busy.
export async function think(p, w, recent, memo) {
  let last;
  for (let attempt = 1; attempt <= 4; attempt++) {
    try { return await thinkOnce(p, w, recent, memo); } catch (e) {
      last = e;
      const transient = e instanceof Anthropic.APIConnectionError || e instanceof Anthropic.RateLimitError || e instanceof Anthropic.InternalServerError || (e instanceof Anthropic.APIError && (e.status === 529 || e.status >= 500)) || e instanceof SyntaxError;
      if (!transient) throw e;
      console.log(`  brain retry ${attempt}/4 after: ${e.message}`);
      await new Promise((r) => setTimeout(r, 5000 * attempt));
    }
  }
  throw last;
}

async function thinkOnce(p, w, recent, memo) {
  const res = await client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    thinking: { type: 'adaptive' },
    output_config: { effort: process.env.AGENT_EFFORT || 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    system: [{ type: 'text', text: SYSTEM(p), cache_control: { type: 'ephemeral' } }],
    messages: [{ role: 'user', content: briefing(p, w, recent, memo) }],
  });
  if (res.stop_reason === 'refusal') throw new Error('refused');
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  return JSON.parse(text);
}
