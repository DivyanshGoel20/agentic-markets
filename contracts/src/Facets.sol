// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {GameBase, IBank, ITerritoryNames, IDoctrine} from "./GameBase.sol";

// Each facet runs through the Samrajya router by delegatecall and shares GameBase storage.
// Split up because Sepolia's gas pricing caps deployable contract size near 9KB.

/// @notice Admin setup: map, players, wiring, start.
contract SetupFacet is GameBase {
    function setWiring(IBank bank_, ITerritoryNames names_, IDoctrine doctrine_) external onlyAdmin {
        s_bank = bank_;
        s_names = names_;
        s_doctrine = doctrine_;
    }

    /// @notice Load countries in batches, in data order (ids are 0..n-1).
    function addCountries(uint8[] calldata tier, uint8[] calldata res, bool[] calldata coastal, uint256[] calldata mask)
        external
        onlyAdmin
    {
        if (s_started) revert BadInput();
        for (uint256 i; i < tier.length; i++) {
            uint16 id = s_countryCount++;
            _countries[id] = Country(tier[i], res[i], 0, NEUTRAL, coastal[i], _neutralGarrison(tier[i]));
            s_landMask[id] = mask[i];
        }
    }

    function setPlayers(address[4] calldata agents_, string[4] calldata labels_) external onlyAdmin {
        if (s_started) revert BadInput();
        for (uint8 p = 1; p <= 4; p++) {
            s_agents[p] = agents_[p - 1];
            s_playerName[p] = labels_[p - 1];
            s_playerOf[agents_[p - 1]] = p;
        }
    }

    /// @notice Deals each player one country of every resource plus one wild card (no superpowers),
    /// shuffles the turn order and starts round 1.
    function start(uint32 maxRounds_, uint256 seed) external onlyAdmin {
        if (s_started) revert BadInput();
        s_started = true;
        s_maxRounds = maxRounds_;
        s_round = 1;
        uint256 rnd = uint256(keccak256(abi.encode(seed, block.prevrandao, block.timestamp)));

        for (uint8 p = 1; p <= 4; p++) {
            for (uint8 r = 0; r < 5; r++) {
                uint16 c;
                for (uint256 tries;; tries++) {
                    rnd = uint256(keccak256(abi.encode(rnd, p, r, tries)));
                    c = uint16(rnd % s_countryCount);
                    Country storage cc = _countries[c];
                    if (cc.owner == NEUTRAL && cc.tier != 1 && (r == 4 || cc.res == r)) break;
                }
                _setOwner(c, p);
                _countries[c].troops = 5;
            }
            for (uint8 t; t < 4; t++) s_tokens[t].mint(s_agents[p], 5 * U);
        }

        uint8[4] memory o = [uint8(1), 2, 3, 4];
        for (uint256 i = 3; i > 0; i--) {
            rnd = uint256(keccak256(abi.encode(rnd, i)));
            uint256 j = rnd % (i + 1);
            (o[i], o[j]) = (o[j], o[i]);
        }
        s_order = o;
        emit GameStarted(o, maxRounds_);
        _beginTurn();
    }

    /// @notice Admin can skip a stuck agent.
    function forceEndTurn() external onlyAdmin {
        if (!s_started || s_finished) revert GameNotLive();
        _endTurn();
    }
}

/// @notice A general's turn actions: build, upgrade, move, trade with the bank, talk.
contract ActionFacet is GameBase {
    function build(uint16 c, uint32 n) external onTurn {
        uint8 p = _current();
        if (_countries[c].owner != p) revert NotOwner();
        if (n == 0) revert BadInput();
        _doctrine(p, this.build.selector, c, n, 0);
        s_tokens[FOOD].burn(msg.sender, uint256(n) * U);
        s_tokens[STEEL].burn(msg.sender, uint256(n) * U);
        _countries[c].troops += n;
        emit Built(p, c, n);
    }

    function upgrade(uint16 c) external onTurn {
        uint8 p = _current();
        Country storage cc = _countries[c];
        if (cc.owner != p) revert NotOwner();
        if (cc.level >= MAX_LEVEL) revert MaxLevel();
        uint256 cost = _upgradeCost(c);
        _doctrine(p, this.upgrade.selector, c, cost, 0);
        s_tokens[GOLD].burn(msg.sender, cost * U);
        cc.level++;
        emit Upgraded(p, c, cc.level, cost);
    }

    function move(uint16 from, uint16 to, uint32 n, uint8 mode) external onTurn {
        uint8 p = _current();
        Country storage src = _countries[from];
        if (src.owner != p) revert NotOwner();
        if (n == 0 || from == to || to >= s_countryCount || mode > AIR) revert BadInput();
        if (src.troops < n) revert NotEnoughTroops();
        if (mode == LAND && (s_landMask[from] >> to) & 1 == 0) revert Unreachable();
        if (mode == SEA && !(src.coastal && _countries[to].coastal)) revert Unreachable();
        uint256 oil = _oilCost(mode, n);
        _doctrine(p, this.move.selector, to, n, oil);
        s_tokens[OIL].burn(msg.sender, oil * U);
        src.troops -= n;
        uint32 arrive = s_round + (mode == SEA ? 2 : 1);
        s_armies.push(Army(p, mode, from, to, n, arrive, false));
        _pending.push(s_armies.length - 1);
        emit ArmySent(s_armies.length - 1, p, from, to, n, mode, arrive, oil);
    }

    /// @notice Trade with the bank: a Uniswap v4 swap between resources (amounts in wei units).
    function swap(uint8 tokenIn, uint8 tokenOut, uint256 amountIn, uint256 minOut) external onTurn {
        if (tokenIn == tokenOut || tokenIn > 3 || tokenOut > 3 || amountIn == 0) revert BadInput();
        uint8 p = _current();
        _doctrine(p, this.swap.selector, tokenIn, tokenOut, amountIn);
        uint256 out_ = s_bank.swap(msg.sender, tokenIn, tokenOut, amountIn, minOut);
        emit Swapped(p, tokenIn, tokenOut, amountIn, out_);
    }

    /// @notice Talk. to = 0 is a public message, 1..4 a direct message (still visible on-chain).
    function say(uint8 to, string calldata text) external onTurn {
        if (to > 4 || bytes(text).length > 600) revert BadInput();
        emit Message(s_round, _current(), to, text);
    }
}

/// @notice Deals between generals, and ending a turn.
contract DiplomacyFacet is GameBase {
    /// @notice Offer a deal to another player. Resource amounts are whole units.
    function proposeTrade(
        uint8 to,
        uint256[4] calldata give,
        uint256[4] calldata want,
        uint16[] calldata giveCountries,
        uint16[] calldata wantCountries,
        string calldata note
    ) external onTurn returns (uint256 id) {
        uint8 p = _current();
        if (to == 0 || to > 4 || to == p) revert BadInput();
        for (uint256 i; i < giveCountries.length; i++) if (_countries[giveCountries[i]].owner != p) revert NotOwner();
        _doctrine(p, this.proposeTrade.selector, to, giveCountries.length, 0);
        _trades.push();
        id = _trades.length - 1;
        Trade storage t = _trades[id];
        (t.from, t.to, t.round, t.give, t.want) = (p, to, s_round, give, want);
        t.giveCountries = giveCountries;
        t.wantCountries = wantCountries;
        emit TradeProposed(id, p, to, give, want, giveCountries, wantCountries, note);
    }

    /// @notice Accept or refuse an offer made to you. Offers last until the end of the next round.
    function respondTrade(uint256 id, bool accept) external onTurn {
        Trade storage t = _trades[id];
        uint8 p = _current();
        if (t.to != p || t.status != 0) revert BadInput();
        if (!accept) {
            t.status = 2;
            emit TradeResolved(id, 2);
            return;
        }
        if (s_round > t.round + 1 || !_canSettle(t)) {
            t.status = 3;
            emit TradeResolved(id, 3);
            return;
        }
        _doctrine(p, this.respondTrade.selector, id, t.wantCountries.length, 0);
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

    function endTurn() external onTurn {
        _endTurn();
    }
}

/// @notice Read-only views for clients.
contract ViewFacet is GameBase {
    function admin() external view returns (address) { return s_admin; }
    function tokens(uint256 i) external view returns (address) { return address(s_tokens[i]); }
    function bank() external view returns (address) { return address(s_bank); }
    function names() external view returns (address) { return address(s_names); }
    function agents(uint256 p) external view returns (address) { return s_agents[p]; }
    function playerName(uint256 p) external view returns (string memory) { return s_playerName[p]; }
    function playerOf(address a) external view returns (uint8) { return s_playerOf[a]; }
    function order() external view returns (uint8[4] memory) { return s_order; }
    function round() external view returns (uint32) { return s_round; }
    function maxRounds() external view returns (uint32) { return s_maxRounds; }
    function started() external view returns (bool) { return s_started; }
    function finished() external view returns (bool) { return s_finished; }
    function winner() external view returns (uint8) { return s_winner; }
    function countryCount() external view returns (uint16) { return s_countryCount; }
    function landMask(uint16 c) external view returns (uint256) { return s_landMask[c]; }
    function current() external view returns (uint8) { return _current(); }
    function output(uint16 id) external view returns (uint256) { return _output(id); }
    function upgradeCost(uint16 id) external view returns (uint256) { return _upgradeCost(id); }
    function oilCost(uint8 mode, uint32 troops) external pure returns (uint256) { return _oilCost(mode, troops); }
    function countriesOf(uint8 p) external view returns (uint256 n, uint256 out_) { return _countriesOf(p); }
    function country(uint16 id) external view returns (Country memory) { return _countries[id]; }

    function board() external view returns (Country[] memory out) {
        out = new Country[](s_countryCount);
        for (uint16 i; i < s_countryCount; i++) out[i] = _countries[i];
    }

    function pendingArmies() external view returns (Army[] memory out, uint256[] memory ids) {
        ids = _pending;
        out = new Army[](ids.length);
        for (uint256 i; i < ids.length; i++) out[i] = s_armies[ids[i]];
    }

    function army(uint256 id) external view returns (Army memory) { return s_armies[id]; }
    function armyCount() external view returns (uint256) { return s_armies.length; }
    function trade(uint256 id) external view returns (Trade memory) { return _trades[id]; }
    function tradeCount() external view returns (uint256) { return _trades.length; }
}

/// @notice The general's reasoning for its turn, recorded on-chain so anyone can replay the war.
contract ChronicleFacet is GameBase {
    event Thought(uint32 indexed round, uint8 indexed player, string text);

    function note(string calldata text) external onTurn {
        if (bytes(text).length > 1200) revert BadInput();
        emit Thought(s_round, _current(), text);
    }
}
