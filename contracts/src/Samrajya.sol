// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Resource} from "./Resource.sol";

interface IBank {
    function swap(address agent, uint8 tokenIn, uint8 tokenOut, uint256 amountIn, uint256 minOut)
        external
        returns (uint256 amountOut);
}

/// @notice Receives ownership changes so territory ENS names follow the map.
interface ITerritoryNames {
    function countryOwnerChanged(uint16 country, address newOwner) external;
}

/// @notice Optional doctrine check (Bloxchain governed account / policy). Reverts to reject.
interface IDoctrine {
    function check(uint8 player, bytes4 action, uint256 a, uint256 b, uint256 c) external view;
}

/// @title Samrajya: four AI generals fight for the world.
/// @dev One resource per country. Turns run in a random order; a round is one turn each.
contract Samrajya {
    // ---------------------------------------------------------------- constants
    uint8 public constant FOOD = 0;
    uint8 public constant OIL = 1;
    uint8 public constant STEEL = 2;
    uint8 public constant GOLD = 3;
    uint8 public constant NEUTRAL = 0;
    uint8 public constant LAND = 0;
    uint8 public constant SEA = 1;
    uint8 public constant AIR = 2;
    uint256 internal constant U = 1e18; // one whole resource unit
    uint8 public constant MAX_LEVEL = 3;

    // ---------------------------------------------------------------- types
    struct Country {
        uint8 tier; // 1 superpower .. 4 small
        uint8 res; // FOOD/OIL/STEEL/GOLD
        uint8 level; // upgrades done, 0..3
        uint8 owner; // 0 neutral, 1..4 player
        bool coastal;
        uint32 troops;
    }

    struct Army {
        uint8 owner;
        uint8 mode;
        uint16 from;
        uint16 to;
        uint32 troops;
        uint32 arriveRound;
        bool done;
    }

    struct Trade {
        uint8 from;
        uint8 to;
        uint32 round;
        uint8 status; // 0 open, 1 accepted, 2 rejected, 3 expired/failed
        uint256[4] give;
        uint256[4] want;
        uint16[] giveCountries;
        uint16[] wantCountries;
    }

    // ---------------------------------------------------------------- state
    address public immutable admin;
    Resource[4] public tokens;
    IBank public bank;
    ITerritoryNames public names;
    IDoctrine public doctrine;

    uint16 public countryCount;
    mapping(uint16 => Country) internal _countries;
    mapping(uint16 => uint256) public landMask; // bitmap of land neighbours (175 < 256)

    address[5] public agents; // index 1..4
    string[5] public playerName; // "Red", "Green", "Blue", "Yellow"
    mapping(address => uint8) public playerOf;
    uint8[4] public order; // random turn order of player ids
    uint8 public turnPos; // index into order
    uint32 public round; // starts at 1
    uint32 public maxRounds; // 0 = play until one empire rules the world
    bool public started;
    bool public finished;
    uint8 public winner;

    Army[] public armies;
    uint256[] internal _pending; // army ids still travelling
    Trade[] internal _trades;

    // ---------------------------------------------------------------- events
    event GameStarted(uint8[4] order, uint32 maxRounds);
    event TurnStarted(uint32 indexed round, uint8 indexed player, uint256[4] income);
    event TurnEnded(uint32 indexed round, uint8 indexed player);
    event Built(uint8 indexed player, uint16 indexed country, uint32 troops);
    event Upgraded(uint8 indexed player, uint16 indexed country, uint8 level, uint256 cost);
    event ArmySent(uint256 indexed id, uint8 indexed player, uint16 from, uint16 to, uint32 troops, uint8 mode, uint32 arriveRound, uint256 oilCost);
    event Battle(uint256 indexed armyId, uint16 indexed country, uint8 attacker, uint8 defender, uint32 attackTroops, uint32 defendTroops, bool captured, uint32 troopsLeft);
    event Reinforced(uint256 indexed armyId, uint16 indexed country, uint32 troops);
    event CountryOwner(uint16 indexed country, uint8 oldOwner, uint8 newOwner);
    event Swapped(uint8 indexed player, uint8 tokenIn, uint8 tokenOut, uint256 amountIn, uint256 amountOut);
    event Message(uint32 indexed round, uint8 indexed from, uint8 indexed to, string text);
    event TradeProposed(uint256 indexed id, uint8 indexed from, uint8 indexed to, uint256[4] give, uint256[4] want, uint16[] giveCountries, uint16[] wantCountries, string note);
    event TradeResolved(uint256 indexed id, uint8 status);
    event Eliminated(uint8 indexed player, uint32 round);
    event GameOver(uint8 indexed winner, uint32 round);

    // ---------------------------------------------------------------- errors
    error NotAdmin();
    error NotYourTurn();
    error BadInput();
    error NotOwner();
    error NotEnoughTroops();
    error MaxLevel();
    error Unreachable();
    error GameNotLive();

    constructor(Resource[4] memory tokens_) {
        admin = msg.sender;
        tokens = tokens_;
    }

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    modifier onTurn() {
        if (!started || finished) revert GameNotLive();
        if (playerOf[msg.sender] != current()) revert NotYourTurn();
        _;
    }

    // ================================================================ setup
    function setWiring(IBank bank_, ITerritoryNames names_, IDoctrine doctrine_) external onlyAdmin {
        bank = bank_;
        names = names_;
        doctrine = doctrine_;
    }

    /// @notice Load countries in batches, in data order (ids are 0..n-1).
    function addCountries(uint8[] calldata tier, uint8[] calldata res, bool[] calldata coastal, uint256[] calldata mask)
        external
        onlyAdmin
    {
        if (started) revert BadInput();
        for (uint256 i; i < tier.length; i++) {
            uint16 id = countryCount++;
            _countries[id] = Country(tier[i], res[i], 0, NEUTRAL, coastal[i], neutralGarrison(tier[i]));
            landMask[id] = mask[i];
        }
    }

    function setPlayers(address[4] calldata agents_, string[4] calldata names_) external onlyAdmin {
        if (started) revert BadInput();
        for (uint8 p = 1; p <= 4; p++) {
            agents[p] = agents_[p - 1];
            playerName[p] = names_[p - 1];
            playerOf[agents_[p - 1]] = p;
        }
    }

    /// @notice Deals each player one country of every resource plus one wild card (no superpowers),
    /// shuffles the turn order and starts round 1.
    function start(uint32 maxRounds_, uint256 seed) external onlyAdmin {
        if (started) revert BadInput();
        started = true;
        maxRounds = maxRounds_;
        round = 1;
        uint256 rnd = uint256(keccak256(abi.encode(seed, block.prevrandao, block.timestamp)));

        for (uint8 p = 1; p <= 4; p++) {
            for (uint8 r = 0; r < 5; r++) {
                uint16 c;
                for (uint256 tries;; tries++) {
                    rnd = uint256(keccak256(abi.encode(rnd, p, r, tries)));
                    c = uint16(rnd % countryCount);
                    Country storage cc = _countries[c];
                    if (cc.owner == NEUTRAL && cc.tier != 1 && (r == 4 || cc.res == r)) break;
                }
                _setOwner(c, p);
                _countries[c].troops = 5;
            }
            for (uint8 t; t < 4; t++) tokens[t].mint(agents[p], 5 * U);
        }

        uint8[4] memory o = [uint8(1), 2, 3, 4];
        for (uint256 i = 3; i > 0; i--) {
            rnd = uint256(keccak256(abi.encode(rnd, i)));
            uint256 j = rnd % (i + 1);
            (o[i], o[j]) = (o[j], o[i]);
        }
        order = o;
        emit GameStarted(o, maxRounds_);
        _beginTurn();
    }

    // ================================================================ views
    function current() public view returns (uint8) {
        return order[turnPos];
    }

    function country(uint16 id) external view returns (Country memory) {
        return _countries[id];
    }

    /// @notice Whole board in one call: packed per country (tier,res,level,owner,coastal,troops).
    function board() external view returns (Country[] memory out) {
        out = new Country[](countryCount);
        for (uint16 i; i < countryCount; i++) out[i] = _countries[i];
    }

    function pendingArmies() external view returns (Army[] memory out, uint256[] memory ids) {
        ids = _pending;
        out = new Army[](ids.length);
        for (uint256 i; i < ids.length; i++) out[i] = armies[ids[i]];
    }

    function armyCount() external view returns (uint256) {
        return armies.length;
    }

    function trade(uint256 id) external view returns (Trade memory) {
        return _trades[id];
    }

    function tradeCount() external view returns (uint256) {
        return _trades.length;
    }

    function output(uint16 id) public view returns (uint256) {
        Country storage c = _countries[id];
        return uint256(5 - c.tier) + c.level; // tier1 -> 4, tier4 -> 1, +1 per upgrade
    }

    function neutralGarrison(uint8 tier) public pure returns (uint32) {
        return tier == 1 ? 25 : tier == 2 ? 15 : tier == 3 ? 8 : 3;
    }

    /// @notice GOLD cost of the next upgrade (level 0->1, 1->2, 2->3).
    function upgradeCost(uint16 id) public view returns (uint256) {
        Country storage c = _countries[id];
        if (c.level >= MAX_LEVEL) return 0;
        uint8[3][4] memory table = [[6, 12, 20], [5, 10, 15], [3, 5, 8], [2, 3, 5]];
        return uint256(table[c.tier - 1][c.level]);
    }

    function oilCost(uint8 mode, uint32 troops) public pure returns (uint256) {
        if (mode == LAND) return (uint256(troops) + 4) / 5;
        if (mode == SEA) return (uint256(troops) + 2) / 3;
        return troops;
    }

    function travelRounds(uint8 mode) public pure returns (uint32) {
        return mode == SEA ? 2 : 1;
    }

    function countriesOf(uint8 p) public view returns (uint256 n, uint256 out_) {
        for (uint16 i; i < countryCount; i++) {
            if (_countries[i].owner == p) {
                n++;
                out_ += output(i);
            }
        }
    }

    // ================================================================ actions (current player)
    function build(uint16 c, uint32 n) external onTurn {
        uint8 p = current();
        if (_countries[c].owner != p) revert NotOwner();
        if (n == 0) revert BadInput();
        _doctrine(p, this.build.selector, c, n, 0);
        tokens[FOOD].burn(msg.sender, uint256(n) * U);
        tokens[STEEL].burn(msg.sender, uint256(n) * U);
        _countries[c].troops += n;
        emit Built(p, c, n);
    }

    function upgrade(uint16 c) external onTurn {
        uint8 p = current();
        Country storage cc = _countries[c];
        if (cc.owner != p) revert NotOwner();
        if (cc.level >= MAX_LEVEL) revert MaxLevel();
        uint256 cost = upgradeCost(c);
        _doctrine(p, this.upgrade.selector, c, cost, 0);
        tokens[GOLD].burn(msg.sender, cost * U);
        cc.level++;
        emit Upgraded(p, c, cc.level, cost);
    }

    function move(uint16 from, uint16 to, uint32 n, uint8 mode) external onTurn {
        uint8 p = current();
        Country storage src = _countries[from];
        if (src.owner != p) revert NotOwner();
        if (n == 0 || from == to || to >= countryCount || mode > AIR) revert BadInput();
        if (src.troops < n) revert NotEnoughTroops();
        if (mode == LAND && (landMask[from] >> to) & 1 == 0) revert Unreachable();
        if (mode == SEA && !(src.coastal && _countries[to].coastal)) revert Unreachable();
        uint256 oil = oilCost(mode, n);
        _doctrine(p, this.move.selector, to, n, oil);
        tokens[OIL].burn(msg.sender, oil * U);
        src.troops -= n;
        uint32 arrive = round + travelRounds(mode);
        armies.push(Army(p, mode, from, to, n, arrive, false));
        _pending.push(armies.length - 1);
        emit ArmySent(armies.length - 1, p, from, to, n, mode, arrive, oil);
    }

    /// @notice Trade with the bank: a Uniswap v4 swap between resources (amounts in wei units).
    function swap(uint8 tokenIn, uint8 tokenOut, uint256 amountIn, uint256 minOut) external onTurn {
        if (tokenIn == tokenOut || tokenIn > 3 || tokenOut > 3 || amountIn == 0) revert BadInput();
        uint8 p = current();
        _doctrine(p, this.swap.selector, tokenIn, tokenOut, amountIn);
        uint256 out_ = bank.swap(msg.sender, tokenIn, tokenOut, amountIn, minOut);
        emit Swapped(p, tokenIn, tokenOut, amountIn, out_);
    }

    /// @notice Talk. to = 0 is a public message, 1..4 a direct message (still visible on-chain).
    function say(uint8 to, string calldata text) external onTurn {
        if (to > 4 || bytes(text).length > 600) revert BadInput();
        emit Message(round, current(), to, text);
    }

    /// @notice Offer a deal to another player. Resource amounts are whole units.
    function proposeTrade(
        uint8 to,
        uint256[4] calldata give,
        uint256[4] calldata want,
        uint16[] calldata giveCountries,
        uint16[] calldata wantCountries,
        string calldata note
    ) external onTurn returns (uint256 id) {
        uint8 p = current();
        if (to == 0 || to > 4 || to == p) revert BadInput();
        for (uint256 i; i < giveCountries.length; i++) if (_countries[giveCountries[i]].owner != p) revert NotOwner();
        _doctrine(p, this.proposeTrade.selector, to, giveCountries.length, 0);
        _trades.push();
        id = _trades.length - 1;
        Trade storage t = _trades[id];
        (t.from, t.to, t.round, t.give, t.want) = (p, to, round, give, want);
        t.giveCountries = giveCountries;
        t.wantCountries = wantCountries;
        emit TradeProposed(id, p, to, give, want, giveCountries, wantCountries, note);
    }

    /// @notice Accept or refuse an offer made to you. Offers last until the end of the next round.
    function respondTrade(uint256 id, bool accept) external onTurn {
        Trade storage t = _trades[id];
        uint8 p = current();
        if (t.to != p || t.status != 0) revert BadInput();
        if (!accept) {
            t.status = 2;
            emit TradeResolved(id, 2);
            return;
        }
        if (round > t.round + 1 || !_canSettle(t)) {
            t.status = 3;
            emit TradeResolved(id, 3);
            return;
        }
        _doctrine(p, this.respondTrade.selector, id, t.wantCountries.length, 0);
        address a = agents[t.from];
        address b = agents[t.to];
        for (uint8 r; r < 4; r++) {
            if (t.give[r] > 0) tokens[r].move(a, b, t.give[r] * U);
            if (t.want[r] > 0) tokens[r].move(b, a, t.want[r] * U);
        }
        for (uint256 i; i < t.giveCountries.length; i++) _setOwner(t.giveCountries[i], t.to);
        for (uint256 i; i < t.wantCountries.length; i++) _setOwner(t.wantCountries[i], t.from);
        t.status = 1;
        emit TradeResolved(id, 1);
        _checkElimination(t.from);
        _checkElimination(t.to);
    }

    function endTurn() external onTurn {
        _endTurn();
    }

    /// @notice Batch several actions into one transaction (calls back into this contract).
    function multicall(bytes[] calldata calls) external returns (bytes[] memory results) {
        results = new bytes[](calls.length);
        for (uint256 i; i < calls.length; i++) {
            (bool ok, bytes memory res) = address(this).delegatecall(calls[i]);
            if (!ok) {
                assembly {
                    revert(add(res, 32), mload(res))
                }
            }
            results[i] = res;
        }
    }

    /// @notice Admin can skip a stuck agent.
    function forceEndTurn() external onlyAdmin {
        if (!started || finished) revert GameNotLive();
        _endTurn();
    }

    // ================================================================ internals
    function _endTurn() internal {
        uint8 p = current();
        emit TurnEnded(round, p);
        for (uint256 step; step < 4; step++) {
            turnPos++;
            if (turnPos == 4) {
                turnPos = 0;
                round++;
                if (maxRounds != 0 && round > maxRounds) {
                    _finishByScore();
                    return;
                }
            }
            if (_alive(current())) break;
        }
        _beginTurn();
    }

    /// @dev Start of a player's turn: their armies that are due arrive and fight, then income.
    function _beginTurn() internal {
        uint8 p = current();
        uint256 w;
        for (uint256 i; i < _pending.length; i++) {
            uint256 id = _pending[i];
            Army storage a = armies[id];
            if (a.owner == p && a.arriveRound <= round) {
                _arrive(id, a);
            } else {
                _pending[w++] = id;
            }
        }
        while (_pending.length > w) _pending.pop();
        if (finished) return;

        uint256[4] memory inc;
        for (uint16 i; i < countryCount; i++) {
            Country storage c = _countries[i];
            if (c.owner == p) inc[c.res] += output(i);
        }
        for (uint8 r; r < 4; r++) if (inc[r] > 0) tokens[r].mint(agents[p], inc[r] * U);
        emit TurnStarted(round, p, inc);
    }

    function _arrive(uint256 id, Army storage a) internal {
        a.done = true;
        Country storage c = _countries[a.to];
        if (c.owner == a.owner) {
            c.troops += a.troops;
            emit Reinforced(id, a.to, a.troops);
            return;
        }
        uint8 defender = c.owner;
        uint32 def = c.troops;
        bool captured = a.troops > def;
        uint32 left;
        if (captured) {
            left = a.troops - def;
            c.troops = left;
            _setOwner(a.to, a.owner);
        } else {
            left = def - a.troops;
            c.troops = left;
        }
        emit Battle(id, a.to, a.owner, defender, a.troops, def, captured, left);
        if (captured && defender != NEUTRAL) _checkElimination(defender);
        if (captured) _checkConquest(a.owner);
    }

    function _setOwner(uint16 c, uint8 p) internal {
        uint8 old = _countries[c].owner;
        _countries[c].owner = p;
        emit CountryOwner(c, old, p);
        if (address(names) != address(0)) {
            try names.countryOwnerChanged(c, p == NEUTRAL ? address(0) : agents[p]) {} catch {}
        }
    }

    function _alive(uint8 p) internal view returns (bool) {
        for (uint16 i; i < countryCount; i++) if (_countries[i].owner == p) return true;
        for (uint256 i; i < _pending.length; i++) if (armies[_pending[i]].owner == p) return true;
        return false;
    }

    function _checkElimination(uint8 p) internal {
        if (p == NEUTRAL || _alive(p)) return;
        emit Eliminated(p, round);
        uint8 alive;
        uint8 last;
        for (uint8 q = 1; q <= 4; q++) {
            if (_alive(q)) {
                alive++;
                last = q;
            }
        }
        if (alive == 1) _finish(last);
    }

    function _checkConquest(uint8 p) internal {
        for (uint16 i; i < countryCount; i++) if (_countries[i].owner != p) return;
        _finish(p);
    }

    function _finishByScore() internal {
        uint8 best;
        uint256 bestN;
        uint256 bestOut;
        for (uint8 q = 1; q <= 4; q++) {
            (uint256 n, uint256 o) = countriesOf(q);
            if (n > bestN || (n == bestN && o > bestOut)) (best, bestN, bestOut) = (q, n, o);
        }
        _finish(best);
    }

    function _finish(uint8 w) internal {
        finished = true;
        winner = w;
        emit GameOver(w, round);
    }

    function _canSettle(Trade storage t) internal view returns (bool) {
        address a = agents[t.from];
        address b = agents[t.to];
        for (uint8 r; r < 4; r++) {
            if (tokens[r].balanceOf(a) < t.give[r] * U) return false;
            if (tokens[r].balanceOf(b) < t.want[r] * U) return false;
        }
        for (uint256 i; i < t.giveCountries.length; i++) if (_countries[t.giveCountries[i]].owner != t.from) return false;
        for (uint256 i; i < t.wantCountries.length; i++) if (_countries[t.wantCountries[i]].owner != t.to) return false;
        return true;
    }

    function _doctrine(uint8 p, bytes4 action, uint256 a, uint256 b, uint256 c) internal view {
        if (address(doctrine) != address(0)) doctrine.check(p, action, a, b, c);
    }
}
