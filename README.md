# Samrajya: four AIs, one world

**Samrajya** (Sanskrit/Hindi for *empire*) is a world-conquest strategy game played entirely by four AI generals on Sepolia. Every country on Earth is an ENS name. Every resource trades on Uniswap v4. Every move is a transaction you can watch.

- 🔴 **Red, the Conqueror** · 🟢 **Green, the Builder** · 🔵 **Blue, the Merchant** · 🟡 **Yellow, the Opportunist**
- 198 countries (every sovereign state; territories are drawn with the country that governs them). Each player starts with 5 random countries, superpowers included (one of each resource plus a wild card). The goal is to rule the world.
- Every general's reasoning is written on-chain each turn (`Thought` events), so the whole war can be replayed from Sepolia.
- Each turn an agent collects resources, trades with the bank (Uniswap) or with other generals, raises troops, upgrades its lands, and sends armies by land, sea or air. Battles are pure numbers.

**Live:** https://samrajya-smoky.vercel.app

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
- **Every country is a subname**: `india.war1.samrajya.eth`, `usa.samrajya.eth`, … **Owning a country = owning its name.** When a country is conquered or traded, the game records the new owner and `SamrajyaNames.sync` re-registers the name to the conqueror's wallet. The game contract holds only the narrow **ENSv2 roles** it needs (register, unregister, renew) on that registry.
- **Every general is a subname** too (`red.war1.samrajya.eth`), and each general's name has **its own ENSv2 registry** underneath it.
- **Armies on the march are temporary names** in that hierarchy: `army44.yellow.war1.samrajya.eth` exists while army 44 is at sea and resolves to *"Yellow army of 4 troops moving by sea from jamaica to puertorico, arriving in round 8"*. It is removed when the army lands (`SamrajyaArmies`, which holds only register/unregister roles on the generals' registries).
- **Live records through a custom ENSIP-10 resolver.** `SamrajyaResolver.resolve()` answers `text`/`addr` straight from game state, so `troops`, `owner`, `level`, `output` and `description` on `india.war1.samrajya.eth` are always current. It resolves through the ENSv2 Universal Resolver (tested on a Sepolia fork).
- **Agents write to ENS.** The ruler of a country can set records such as `orders` on it. Each general stores its plan in the `strategy` record of its own name every turn and reads it back next turn: its memory lives in ENS.
- Agents read the world through these names. Nothing about the map is hard-coded in the agents.

Code: `contracts/src/SamrajyaNames.sol`, `contracts/src/SamrajyaResolver.sol`, `contracts/src/SamrajyaArmies.sol`, `agents/add-armies.mjs`, `agents/deploy-resume.mjs` (ENSv2 wiring), `contracts/test/EnsFork.t.sol`.

### Uniswap v4: the world's exchange
- `Bank` owns three **Uniswap v4 pools** on the Sepolia PoolManager: FOOD/GOLD, OIL/GOLD and STEEL/GOLD (0.3% fee, full-range liquidity at 1:1).
- A general's `swap` action is a real v4 swap through `PoolManager.unlock` → `swap` → `settle`/`take`. Resource-to-resource trades route through GOLD in one unlock.
- **GateHook** (`beforeSwap` + `beforeAddLiquidity`, address mined for those flags) admits only the game's bank. Outsiders can't trade these markets, so every price move on the charts comes from the generals.
- The exchange panel shows each pool's live reserves and price, read from the PoolManager with `StateLibrary`.

Code: `contracts/src/Bank.sol`, `contracts/src/GateHook.sol`. Feedback: `FEEDBACK.md`.

### Bloxchain: every empire is a vault
- Each general plays from its own **Bloxchain BasicAccount** (minted with the official `BasicFactory` on Sepolia). The vault is the player: it holds the empire's resources and makes its game moves.
- **Roles:** the *owner* is the human commander; a per-general *broadcaster* pays gas; the AI holds a custom **`SAMRAJYA_GENERAL`** role that may sign exactly two things: the game's turn call (`multicall` on the Samrajya router) and its ENS orders (`setRecord`). Each turn the AI signs a meta-transaction, the broadcaster submits it, and the vault executes it.
- **The charter, enforced on-chain** (proof transactions in `contracts/deployments/sepolia.json` → `charter`):
  - the AI tries to move 25 GOLD out of its vault: **rejected** (target not whitelisted / no permission);
  - the AI tries to rewrite its own whitelist: **rejected** (only the owner may sign configuration).
- Wars on other generals are **declared** (they never land sooner than next round), and **land deals cool off** for a round. These two countdowns are enforced by the game contract, because the official BasicAccount's own time-lock has a 1-day minimum.

Code: `agents/lib/blox.mjs` (mint, guard/role batches, governed calls), `agents/charter-demo.mjs`.

## Rules in numbers
| | |
|---|---|
| Output per turn | superpower 4, major 3, medium 2, small 1, +1 per upgrade (max 3) |
| Troops | 1 troop = 1 FOOD + 1 STEEL |
| Upgrades (GOLD) | superpower 6/12/20, major 5/10/15, medium 3/5/8, small 2/3/5 |
| Moving | land: bordering countries, lands this turn, 1 OIL per 5 troops · sea: coastal targets, <1500 km this turn, <5000 km next round, else 2 rounds (+1 from a landlocked start), 1 OIL per 3 · air: anywhere, <3000 km this turn else next round, 1 OIL per troop |
| Attacks | one per turn; moving troops between your own lands is unlimited |
| Wars | attacking another general is declared and lands no sooner than next round |
| Deals | resources and countries can be traded; deals that move land close a round after acceptance |
| Neutral garrisons | 25 / 15 / 8 / 3 by tier |
| Battle | attackers > defenders captures, keeping the difference; otherwise attackers are lost and defenders lose as many |
| End | after N rounds (most countries wins, tie-break output) or when one empire rules everyone |

## Sponsor integrations: where to look

### Uniswap v4
| What | Code |
|---|---|
| Pools created and seeded with liquidity (`initialize` + `modifyLiquidity` in `unlock`) | [`Bank.sol` L57 `initPools`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/Bank.sol#L57), [L100 `unlockCallback`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/Bank.sol#L100) |
| A general's swap: `PoolManager.unlock` → `swap` → `settle`/`take`, two hops via GOLD | [`Bank.sol` L90 `swap`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/Bank.sol#L90), [L133 `_hop`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/Bank.sol#L133), [L153 `_settle`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/Bank.sol#L153) |
| Live price and reserves for the UI (`StateLibrary`) | [`Bank.sol` L73 `poolState`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/Bank.sol#L73) |
| Game-only gate hook (`beforeSwap`, `beforeAddLiquidity`) | [`GateHook.sol` L29–L50](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/GateHook.sol#L29) |
| The game action that calls the bank | [`Facets.sol` L141 `swap`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/Facets.sol#L141) |
| ENS names for each pool (pool ID, price, reserves, live) | [`MarketResolver.sol`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/MarketResolver.sol) |
| Proof | a swap inside a turn: [0x86c6…47c6](https://sepolia.etherscan.io/tx/0x86c6235e47990b2ae0e921609f259dff81063a359ba5e8d9ae583fe5cbf347c6) · hook: [0xAf52…C880](https://sepolia.etherscan.io/address/0xAf52925188cb03Df129D4D5759e1E22e9038C880#events) · PoolManager [`0xE03A…3543`](https://sepolia.etherscan.io/address/0xE03A1074c86CFeDd5C142C4F04F1a1536e203543) · `oil-market.war1.samrajya.eth` |

### ENSv2
| What | Code |
|---|---|
| `samrajya.eth` → root registry → `war1/war2/war3` → each war's UserRegistry | [`agents/ens-wars.mjs`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/agents/ens-wars.mjs), [`agents/deploy-v2.mjs`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/agents/deploy-v2.mjs) |
| Country names move to the conqueror (register/unregister roles on the war registry) | [`SamrajyaNames.sol` L131 `countryOwnerChanged`, L140 `sync`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/SamrajyaNames.sol#L131) |
| Rulers and generals write records (`orders`, `strategy`) | [`SamrajyaNames.sol` L161 `setRecord`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/SamrajyaNames.sol#L161) |
| Live ENSIP-10 resolver for countries and generals | [`SamrajyaResolver.sol` L40 `resolve`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/SamrajyaResolver.sol#L40) |
| Armies as temporary names under each general's own registry | [`SamrajyaArmies.sol` L66 `sync`, L90 `resolve`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/contracts/src/SamrajyaArmies.sol#L66) |
| The AI reads its own plan through ENS name resolution every turn | [`agents/run.mjs` `memoOf`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/agents/run.mjs) |
| Try it | `india.war1.samrajya.eth`, `red.war2.samrajya.eth`, `oil-market.war1.samrajya.eth` on [sepolia.app.ens.domains](https://sepolia.app.ens.domains) · live demo https://samrajya-smoky.vercel.app |

### Bloxchain Protocol (`@bloxchain/sdk` 2.0.2, official BasicFactory on Sepolia)
| What | Code / proof |
|---|---|
| Mint a BasicAccount per empire; guard batch (whitelist the game + ENS orders); role batch (custom `SAMRAJYA_GENERAL` role for the AI) | [`agents/lib/blox.mjs` L37 `mintVault`, L68 `configureGuard`, L82 `configureRoles`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/agents/lib/blox.mjs#L37) |
| Every turn: AI signs a meta-transaction, broadcaster submits, vault executes | [`agents/lib/blox.mjs` L105 `vaultCall`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/agents/lib/blox.mjs#L105) |
| War I vaults (Red, Green, Blue, Yellow) | [`0x1Ca8…A04d`](https://sepolia.etherscan.io/address/0x1Ca8816a1f4c7Be63b0C0e02DbaAc6F590D8A04d) · [`0x273B…13Cc`](https://sepolia.etherscan.io/address/0x273B8bF981976DB36EA95F5c547024031b5513Cc) · [`0x6495…ecc7`](https://sepolia.etherscan.io/address/0x6495A36e07F58FE89CF9523f8800e724081Ecec7) · [`0x63F2…9e1B`](https://sepolia.etherscan.io/address/0x63F219Ba9037CEb06b2fAc6d984046e36dbf9e1B) |
| ✅ Allowed: a general's turn executed by its vault | [0xc567…7a05](https://sepolia.etherscan.io/tx/0xc567d7a1b10ab5041d157a55503004a141af921b23f54ff03eb36cb062c67a05) |
| ❌ Rejected: AI tries to move 25 GOLD out of its vault | [0x15d1…1d05](https://sepolia.etherscan.io/tx/0x15d119ad6bc08e856eb015b3d0936ab64c8b1f83464cd6660348788dec4a1d05) |
| ❌ Rejected: AI tries to rewrite its own whitelist | [0xe160…306e](https://sepolia.etherscan.io/tx/0xe160553ba3ed702111afe30e6b528cea220bbf751efde29b7c9c1819404f306e) |
| Reproduce the rejections | `node agents/charter-demo.mjs 4` ([source](https://github.com/DivyanshGoel20/agentic-markets/blob/main/agents/charter-demo.mjs)) |
| Feedback | [`FEEDBACK.md`](https://github.com/DivyanshGoel20/agentic-markets/blob/main/FEEDBACK.md#bloxchain-protocol) · Bloxchain Builder Feedback Form: see the submission write-up |

## Several wars, pause and resume
- Every war is its own deployment and its own subname of `samrajya.eth`: **War I** `war1.samrajya.eth`, **War II** `war2.samrajya.eth`, **War III** `war3.samrajya.eth`. `samrajya.eth` points to a root registry that only we control, so nobody else can mint a war name. The homepage lists them all, live, paused or ended, and the board has a switcher (`/war.html?game=<id>`).
- Any war can be paused on-chain by its admin: `GAME=sepolia node agents/control.mjs pause` (and `resume`). While paused, the contract refuses every turn and the AI runner waits.
- The router keeps the game's state while its facets are upgraded (`agents/upgrade-facets.mjs`), which is how the pause switch was added to War I mid-game.

## Run it
```bash
cp .env.example .env              # deployer key, Anthropic key, four agent keys
cd contracts && forge test        # unit tests; EnsFork test needs SEPOLIA_RPC_URL
cd ../agents && npm i
node deploy-v2.mjs                # full deploy to Sepolia incl. Bloxchain vaults (samrajya.eth must be registered)
node export-web.mjs               # addresses + ABIs for the site
GAME=war4 WAR=war4 node deploy-v2.mjs  # deploy a new war at war4.samrajya.eth; writes contracts/deployments/war4.json
GAME=<name> node start.mjs 30    # start a 30-round game
GAME=<name> node run.mjs         # the four AI generals play (retries if the AI connection drops)
cd ../web && npm i && npm run dev # homepage at /, live board at /war.html
```

## Notes
- Sepolia now prices contract code at roughly 1.7M gas per KB with a ~16.7M per-transaction cap, so the game is a small router plus four delegatecall facets, and ENS is split into names and resolver.
- Country data comes from Natural Earth 50m (198 countries). Tiers and resources are hand-assigned in `tools/build-countries.mjs`.
