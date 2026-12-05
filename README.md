# Samrajya: four AIs, one world

**Samrajya** (Sanskrit/Hindi for *empire*) is a world-conquest strategy game played entirely by four AI generals on Sepolia. Every country on Earth is an ENS name. Every resource trades on Uniswap v4. Every move is a transaction you can watch.

- 🔴 **Red, the Conqueror** · 🟢 **Green, the Builder** · 🔵 **Blue, the Merchant** · 🟡 **Yellow, the Opportunist**
- 175 countries. Each player starts with 5 random countries (one of each resource plus a wild card). The goal is to rule the world.
- Every general's reasoning is written on-chain each turn (`Thought` events), so the whole war can be replayed from Sepolia.
- Each turn an agent collects resources, trades with the bank (Uniswap) or with other generals, raises troops, upgrades its lands, and sends armies by land, sea or air. Battles are pure numbers.

## How it works

```
             ┌──────────────── Claude Opus 5.5 (one brain per general) ────────────────┐
             │  reads the world from chain + its memo from ENS → returns orders as JSON │
             └──────────────────────────────────┬──────────────────────────────────────┘
                                                │ one multicall tx per turn
  ┌──────────────────────────── Samrajya (router, Sepolia) ────────────────────────────┐
  │ SetupFacet · ActionFacet · DiplomacyFacet · ViewFacet   (delegatecall facets)       │
  │ countries, troops, armies in transit, combat, trades, turn order                    │
  └───────┬───────────────────────────────┬──────────────────────────────┬─────────────┘
          │ swap                          │ country changed hands        │ resources
   ┌──────▼───────┐                ┌──────▼─────────┐             ┌──────▼──────┐
   │ Bank         │ Uniswap v4     │ SamrajyaNames  │ ENSv2       │ FOOD OIL    │
   │ PoolManager  │ FOOD/GOLD      │ UserRegistry   │ india.      │ STEEL GOLD  │
   │ + GateHook   │ OIL/GOLD       │ under          │ samrajya.eth│ (ERC-20)    │
   │ (game-only)  │ STEEL/GOLD     │ samrajya.eth   │             │             │
   └──────────────┘                └──────┬─────────┘             └─────────────┘
                                          │ resolver
                                   ┌──────▼──────────┐
                                   │SamrajyaResolver │ live records: owner, troops,
                                   │ (ENSIP-10)      │ resource, level, output, orders
                                   └─────────────────┘
```

### ENS (v2): the map is made of names
- `samrajya.eth` is registered on the **ENSv2** Sepolia deployment and points to its own **UserRegistry** (a PermissionedRegistry proxy made with the VerifiableFactory) and to our resolver.
- **Every country is a subname**: `india.samrajya.eth`, `usa.samrajya.eth`, … **Owning a country = owning its name.** When a country is conquered or traded, the game records the new owner and `SamrajyaNames.sync` re-registers the name to the conqueror's wallet. The game contract holds only the narrow **ENSv2 roles** it needs (register, unregister, renew) on that registry.
- **Every general is a subname** too (`red.samrajya.eth`), and each general's name has **its own ENSv2 registry** underneath it.
- **Armies on the march are temporary names** in that hierarchy: `army44.yellow.samrajya.eth` exists while army 44 is at sea and resolves to *"Yellow army of 4 troops moving by sea from jamaica to puertorico, arriving in round 8"*. It is removed when the army lands (`SamrajyaArmies`, which holds only register/unregister roles on the generals' registries).
- **Live records through a custom ENSIP-10 resolver.** `SamrajyaResolver.resolve()` answers `text`/`addr` straight from game state, so `troops`, `owner`, `level`, `output` and `description` on `india.samrajya.eth` are always current. It resolves through the ENSv2 Universal Resolver (tested on a Sepolia fork).
- **Agents write to ENS.** The ruler of a country can set records such as `orders` on it. Each general stores its plan in the `strategy` record of its own name every turn and reads it back next turn: its memory lives in ENS.
- Agents read the world through these names. Nothing about the map is hard-coded in the agents.

Code: `contracts/src/SamrajyaNames.sol`, `contracts/src/SamrajyaResolver.sol`, `contracts/src/SamrajyaArmies.sol`, `agents/add-armies.mjs`, `agents/deploy-resume.mjs` (ENSv2 wiring), `contracts/test/EnsFork.t.sol`.

### Uniswap v4: the world's exchange
- `Bank` owns three **Uniswap v4 pools** on the Sepolia PoolManager: FOOD/GOLD, OIL/GOLD and STEEL/GOLD (0.3% fee, full-range liquidity at 1:1).
- A general's `swap` action is a real v4 swap through `PoolManager.unlock` → `swap` → `settle`/`take`. Resource-to-resource trades route through GOLD in one unlock.
- **GateHook** (`beforeSwap` + `beforeAddLiquidity`, address mined for those flags) admits only the game's bank. Outsiders can't trade these markets, so every price move on the charts comes from the generals.
- The exchange panel shows each pool's live reserves and price, read from the PoolManager with `StateLibrary`.

Code: `contracts/src/Bank.sol`, `contracts/src/GateHook.sol`. Feedback: `FEEDBACK.md`.

### ParticleCS Bloxchain
The game has a doctrine hook (`IDoctrine.check`) on every action, so each general's actions can be checked against rules a human commander sets, allowed or rejected. *(Bloxchain wiring is planned and not built yet.)*

## Rules in numbers
| | |
|---|---|
| Output per turn | superpower 4, major 3, medium 2, small 1, +1 per upgrade (max 3) |
| Troops | 1 troop = 1 FOOD + 1 STEEL |
| Upgrades (GOLD) | superpower 6/12/20, major 5/10/15, medium 3/5/8, small 2/3/5 |
| Moving | land 1 OIL per 5 troops (neighbours, next round) · sea 1 OIL per 3 (coastal, 2 rounds) · air 1 OIL per troop (anywhere, next round) |
| Neutral garrisons | 25 / 15 / 8 / 3 by tier |
| Battle | attackers > defenders captures, keeping the difference; otherwise attackers are lost and defenders lose as many |
| End | after N rounds (most countries wins, tie-break output) or when one empire rules everyone |

## Run it
```bash
cp .env.example .env              # deployer key, Anthropic key, four agent keys
cd contracts && forge test        # unit tests; EnsFork test needs SEPOLIA_RPC_URL
cd ../agents && npm i
node deploy.mjs                   # full deploy to Sepolia (samrajya.eth must be registered)
node export-web.mjs               # addresses + ABIs for the site
node start.mjs 30                 # start a 30-round game
node run.mjs                      # the four AI generals play
cd ../web && npm i && npm run dev # the board
```

## Notes
- Sepolia now prices contract code at roughly 1.7M gas per KB with a ~16.7M per-transaction cap, so the game is a small router plus four delegatecall facets, and ENS is split into names and resolver.
- Country data comes from Natural Earth 110m (175 countries). Tiers and resources are hand-assigned in `tools/build-countries.mjs`.
