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
