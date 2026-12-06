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


/// @notice Shared storage, events and rules for the Samrajya router and its facets.
/// @dev Every facet runs by delegatecall from the router, so they all see this one layout.
abstract contract GameBase {    // ---------------------------------------------------------------- constants
    uint8 internal constant FOOD = 0;
    uint8 internal constant OIL = 1;
    uint8 internal constant STEEL = 2;
    uint8 internal constant GOLD = 3;
    uint8 internal constant NEUTRAL = 0;
    uint8 internal constant LAND = 0;
    uint8 internal constant SEA = 1;
    uint8 internal constant AIR = 2;
    uint256 internal constant U = 1e18; // one whole resource unit
    uint8 internal constant MAX_LEVEL = 3;

    // ---------------------------------------------------------------- types
    struct Country {
        uint8 tier; // 1 superpower .. 4 small
        uint8 res; // FOOD/OIL/STEEL/GOLD
        uint8 level; // upgrades done, 0..3
        uint8 owner; // 0 neutral, 1..4 player
        bool coastal;
        uint32 troops;
        int16 lat; // centi-degrees
        int16 lon;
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
        uint8 status; // 0 open, 1 accepted, 2 rejected, 3 expired/failed, 4 closing (land deal cooling off)
        uint32 closeRound;
        uint256[4] give;
        uint256[4] want;
        uint16[] giveCountries;
        uint16[] wantCountries;
    }

    // ---------------------------------------------------------------- state
    address internal s_admin;
    Resource[4] internal s_tokens;
    IBank internal s_bank;
    ITerritoryNames internal s_names;
    IDoctrine internal s_doctrine;

    uint16 internal s_countryCount;
    mapping(uint16 => Country) internal _countries;
    mapping(uint16 => uint256) internal s_landMask; // bitmap of land neighbours (175 < 256)

    address[5] internal s_agents; // index 1..4
    string[5] internal s_playerName; // "Red", "Green", "Blue", "Yellow"
    mapping(address => uint8) internal s_playerOf;
    uint8[4] internal s_order; // random turn s_order of player ids
    uint8 internal s_turnPos; // index into s_order
    uint32 internal s_round; // starts at 1
    uint32 internal s_maxRounds; // 0 = play until one empire rules the world
    bool internal s_started;
    bool internal s_finished;
    uint8 internal s_winner;

    Army[] internal s_armies;
    uint256[] internal _pending; // army ids still travelling
    Trade[] internal _trades;
    mapping(bytes4 => address) internal _facetOf; // router dispatch table
    mapping(uint8 => uint32) internal s_lastAttack; // round of a player's last attack (one per turn)
    uint256[] internal _closing; // land deals waiting out their cooling-off round
    bool internal s_paused; // admin pause: no turns are played while set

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
    event WarDeclared(uint256 indexed armyId, uint8 indexed attacker, uint8 indexed defender, uint16 country, uint32 strikeRound);
    event DealClosing(uint256 indexed id, uint32 closeRound);
    event PauseChanged(bool paused);

    // ---------------------------------------------------------------- errors
    error NotAdmin();
    error NotYourTurn();
    error BadInput();
    error NotOwner();
    error NotEnoughTroops();
    error MaxLevel();
    error Unreachable();
    error GameNotLive();
    error OneAttackPerTurn();
    error Paused();


    modifier onlyAdmin() {
        if (msg.sender != s_admin) revert NotAdmin();
        _;
    }

    modifier onTurn() {
        if (!s_started || s_finished) revert GameNotLive();
        if (s_paused) revert Paused();
        if (s_playerOf[msg.sender] != _current()) revert NotYourTurn();
        _;
    }

    function _current() internal view returns (uint8) {
        return s_order[s_turnPos];
    }

    function _output(uint16 id) internal view returns (uint256) {
        Country storage c = _countries[id];
        return uint256(5 - c.tier) + c.level;
    }

    function _neutralGarrison(uint8 tier) internal pure returns (uint32) {
        return tier == 1 ? 25 : tier == 2 ? 15 : tier == 3 ? 8 : 3;
    }

    function _upgradeCost(uint16 id) internal view returns (uint256) {
        Country storage c = _countries[id];
        if (c.level >= MAX_LEVEL) return 0;
        uint8[3][4] memory table = [[6, 12, 20], [5, 10, 15], [3, 5, 8], [2, 3, 5]];
        return uint256(table[c.tier - 1][c.level]);
    }

    function _oilCost(uint8 mode, uint32 troops) internal pure returns (uint256) {
        if (mode == LAND) return (uint256(troops) + 4) / 5;
        if (mode == SEA) return (uint256(troops) + 2) / 3;
        return troops;
    }

    function _countriesOf(uint8 p) internal view returns (uint256 n, uint256 out_) {
        for (uint16 i; i < s_countryCount; i++) {
            if (_countries[i].owner == p) {
                n++;
                out_ += _output(i);
            }
        }
    }

    function _endTurn() internal {
        uint8 p = _current();
        emit TurnEnded(s_round, p);
        for (uint256 step; step < 4; step++) {
            s_turnPos++;
            if (s_turnPos == 4) {
                s_turnPos = 0;
                s_round++;
                if (s_maxRounds != 0 && s_round > s_maxRounds) {
                    _finishByScore();
                    return;
                }
            }
            if (_alive(_current())) break;
        }
        _beginTurn();
    }

    /// @dev Start of a player's turn: their armies that are due arrive and fight, then income.
    function _beginTurn() internal {
        uint8 p = _current();
        uint256 w;
        for (uint256 i; i < _pending.length; i++) {
            uint256 id = _pending[i];
            Army storage a = s_armies[id];
            if (a.owner == p && a.arriveRound <= s_round) {
                _arrive(id, a);
            } else {
                _pending[w++] = id;
            }
        }
        while (_pending.length > w) _pending.pop();
        if (s_finished) return;
        w = 0;
        for (uint256 i; i < _closing.length; i++) {
            uint256 id = _closing[i];
            Trade storage t = _trades[id];
            if (t.from == p && s_round >= t.closeRound) {
                _settleTrade(id, t);
            } else {
                _closing[w++] = id;
            }
        }
        while (_closing.length > w) _closing.pop();
        if (s_finished) return;

        uint256[4] memory inc;
        for (uint16 i; i < s_countryCount; i++) {
            Country storage c = _countries[i];
            if (c.owner == p) inc[c.res] += _output(i);
        }
        for (uint8 r; r < 4; r++) if (inc[r] > 0) s_tokens[r].mint(s_agents[p], inc[r] * U);
        emit TurnStarted(s_round, p, inc);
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
        if (address(s_names) != address(0)) {
            s_names.countryOwnerChanged(c, p == NEUTRAL ? address(0) : s_agents[p]);
        }
    }

    function _alive(uint8 p) internal view returns (bool) {
        for (uint16 i; i < s_countryCount; i++) if (_countries[i].owner == p) return true;
        for (uint256 i; i < _pending.length; i++) if (s_armies[_pending[i]].owner == p) return true;
        return false;
    }

    function _checkElimination(uint8 p) internal {
        if (p == NEUTRAL || _alive(p)) return;
        emit Eliminated(p, s_round);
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
        for (uint16 i; i < s_countryCount; i++) if (_countries[i].owner != p) return;
        _finish(p);
    }

    function _finishByScore() internal {
        uint8 best;
        uint256 bestN;
        uint256 bestOut;
        for (uint8 q = 1; q <= 4; q++) {
            (uint256 n, uint256 o) = _countriesOf(q);
            if (n > bestN || (n == bestN && o > bestOut)) (best, bestN, bestOut) = (q, n, o);
        }
        _finish(best);
    }

    function _finish(uint8 w) internal {
        s_finished = true;
        s_winner = w;
        emit GameOver(w, s_round);
    }

    function _canSettle(Trade storage t) internal view returns (bool) {
        address a = s_agents[t.from];
        address b = s_agents[t.to];
        for (uint8 r; r < 4; r++) {
            if (s_tokens[r].balanceOf(a) < t.give[r] * U) return false;
            if (s_tokens[r].balanceOf(b) < t.want[r] * U) return false;
        }
        for (uint256 i; i < t.giveCountries.length; i++) if (_countries[t.giveCountries[i]].owner != t.from) return false;
        for (uint256 i; i < t.wantCountries.length; i++) if (_countries[t.wantCountries[i]].owner != t.to) return false;
        return true;
    }

    /// @dev Completes a trade if both sides can still deliver, otherwise marks it failed.
    function _settleTrade(uint256 id, Trade storage t) internal {
        if (!_canSettle(t)) {
            t.status = 3;
            emit TradeResolved(id, 3);
            return;
        }
        address a = s_agents[t.from];
        address b = s_agents[t.to];
        for (uint8 r; r < 4; r++) {
            if (t.give[r] > 0) s_tokens[r].move(a, b, t.give[r] * U);
            if (t.want[r] > 0) s_tokens[r].move(b, a, t.want[r] * U);
        }
        for (uint256 i; i < t.giveCountries.length; i++) _setOwner(t.giveCountries[i], t.to);
        for (uint256 i; i < t.wantCountries.length; i++) _setOwner(t.wantCountries[i], t.from);
        t.status = 1;
        emit TradeResolved(id, 1);
        _checkElimination(t.from);
        _checkElimination(t.to);
    }

    // ---------------------------------------------------------------- travel
    /// @notice Approximate distance in km between two countries' centres.
    function _distanceKm(uint16 a, uint16 b) internal view returns (uint256) {
        Country storage ca = _countries[a];
        Country storage cb = _countries[b];
        int256 dlat = int256(cb.lat) - int256(ca.lat);
        int256 dlon = int256(cb.lon) - int256(ca.lon);
        if (dlon > 18000) dlon -= 36000;
        if (dlon < -18000) dlon += 36000;
        int256 mean = (int256(ca.lat) + int256(cb.lat)) / 2;
        if (mean < 0) mean = -mean;
        uint16[19] memory cosT = [1000, 996, 985, 966, 940, 906, 866, 819, 766, 707, 643, 574, 500, 423, 342, 259, 174, 87, 0];
        int256 x = (dlon * int256(uint256(cosT[uint256(mean) / 500]))) / 1000;
        uint256 d2 = uint256(dlat * dlat + x * x);
        uint256 d = _sqrt(d2); // centi-degrees
        return (d * 1112) / 1000;
    }

    function _sqrt(uint256 x) internal pure returns (uint256 y) {
        if (x == 0) return 0;
        y = x;
        uint256 z = (x + 1) / 2;
        while (z < y) {
            y = z;
            z = (x / z + z) / 2;
        }
    }

    /// @notice Whether troops can go from `from` to `to` by `mode`, and how many rounds it takes (0 = this turn).
    /// Land: bordering countries only, instant. Sea: coastal target; a landlocked start marches to a coastal
    /// neighbour first (+1 round); <1500 km this turn, <5000 km next round, else 2 rounds. Air: anywhere,
    /// <3000 km this turn, else next round.
    function _travel(uint16 from, uint16 to, uint8 mode) internal view returns (bool ok, uint32 rounds) {
        if (mode == LAND) return ((s_landMask[from] >> to) & 1 == 1, 0);
        uint256 km = _distanceKm(from, to);
        if (mode == AIR) return (true, km < 3000 ? 0 : 1);
        if (!_countries[to].coastal) return (false, 0);
        rounds = km < 1500 ? 0 : km < 5000 ? 1 : 2;
        if (!_countries[from].coastal) {
            uint256 m = s_landMask[from];
            bool port;
            for (uint16 i; m != 0 && i < s_countryCount; i++) {
                if (m & 1 == 1 && _countries[i].coastal) {
                    port = true;
                    break;
                }
                m >>= 1;
            }
            if (!port) return (false, 0);
            rounds += 1;
        }
        ok = true;
    }

    function _doctrine(uint8 p, bytes4 action, uint256 a, uint256 b, uint256 c) internal view {
        if (address(s_doctrine) != address(0)) s_doctrine.check(p, action, a, b, c);
    }
}
