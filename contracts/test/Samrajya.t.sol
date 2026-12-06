// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test} from "forge-std/Test.sol";
import {PoolManager} from "v4-core/PoolManager.sol";
import {IPoolManager} from "v4-core/interfaces/IPoolManager.sol";
import {IHooks} from "v4-core/interfaces/IHooks.sol";
import {Resource} from "../src/Resource.sol";
import {GameBase, IBank, ITerritoryNames, IDoctrine} from "../src/GameBase.sol";
import {ISamrajya} from "../src/ISamrajya.sol";
import {GameDeployer} from "../script/GameDeployer.sol";
import {Bank} from "../src/Bank.sol";
import {GateHook} from "../src/GateHook.sol";

contract SamrajyaTest is Test {
    Resource[4] t;
    PoolManager pm;
    Bank bank;
    GateHook hook;
    ISamrajya game;
    address[4] agents = [address(0xA1), address(0xA2), address(0xA3), address(0xA4)];
    uint256 constant U = 1e18;

    function setUp() public {
        string[4] memory n = ["Food", "Oil", "Steel", "Gold"];
        string[4] memory s = ["FOOD", "OIL", "STEEL", "GOLD"];
        for (uint256 i; i < 4; i++) t[i] = new Resource(n[i], s[i]);
        pm = new PoolManager(address(this));
        bank = new Bank(pm, t);
        address hookAddr = address(uint160(0x4444000000000000000000000000000000000880));
        deployCodeTo("GateHook.sol:GateHook", abi.encode(pm, address(bank)), hookAddr);
        hook = GateHook(hookAddr);
        game = ISamrajya(address(GameDeployer.deploy(t)));
        for (uint256 i; i < 4; i++) {
            t[i].setOperator(address(game), true);
            t[i].setOperator(address(bank), true);
            t[i].setOperator(address(this), true);
        }
        t[0].mint(address(bank), 3000 * U);
        t[1].mint(address(bank), 3000 * U);
        t[2].mint(address(bank), 3000 * U);
        t[3].mint(address(bank), 9000 * U);
        bank.initPools(IHooks(hookAddr), 2000 * U);
        bank.setGame(address(game));
        game.setWiring(IBank(address(bank)), ITerritoryNames(address(0)), IDoctrine(address(0)));
        _loadCountries();
        game.setPlayers(agents, ["Red", "Green", "Blue", "Yellow"]);
        game.start(30, 42);
    }

    function _loadCountries() internal {
        string memory json = vm.readFile("../data/countries.flat.json");
        uint256[] memory tier = vm.parseJsonUintArray(json, ".tier");
        uint256[] memory res = vm.parseJsonUintArray(json, ".res");
        bool[] memory coastal = vm.parseJsonBoolArray(json, ".coastal");
        bytes32[] memory mask = vm.parseJsonBytes32Array(json, ".mask");
        int256[] memory lat = vm.parseJsonIntArray(json, ".lat");
        int256[] memory lon = vm.parseJsonIntArray(json, ".lon");
        uint256 n = tier.length;
        uint8[] memory a = new uint8[](n);
        uint8[] memory b = new uint8[](n);
        uint256[] memory m = new uint256[](n);
        int16[] memory la = new int16[](n);
        int16[] memory lo = new int16[](n);
        for (uint256 i; i < n; i++) {
            la[i] = int16(lat[i]);
            lo[i] = int16(lon[i]);
            a[i] = uint8(tier[i]);
            b[i] = uint8(res[i]);
            m[i] = uint256(mask[i]);
        }
        game.addCountries(a, b, coastal, m, la, lo);
    }

    function _agent() internal view returns (address) {
        return game.agents(game.current());
    }

    function _owned(uint8 p) internal view returns (uint16[] memory ids) {
        GameBase.Country[] memory b = game.board();
        uint256 k;
        for (uint256 i; i < b.length; i++) if (b[i].owner == p) k++;
        ids = new uint16[](k);
        k = 0;
        for (uint256 i; i < b.length; i++) if (b[i].owner == p) ids[k++] = uint16(i);
    }

    function test_setup() public view {
        assertEq(game.countryCount(), 198);
        for (uint8 p = 1; p <= 4; p++) assertEq(_owned(p).length, 5);
        assertEq(game.round(), 1);
        // the first player already collected income
        uint8 first = game.current();
        assertGt(t[0].balanceOf(game.agents(first)), 5 * U - 1);
        (,,, uint256 gold, uint256 price) = bank.poolState(0);
        assertApproxEqRel(price, 1e18, 1e15);
        assertGt(gold, 1900 * U);
    }

    function test_onlyCurrentPlayer() public {
        uint8 p = game.current();
        address other = game.agents(p == 1 ? 2 : 1);
        vm.prank(other);
        vm.expectRevert(GameBase.NotYourTurn.selector);
        game.endTurn();
    }

    function test_buildMoveFightCapture() public {
        uint8 p = game.current();
        address a = game.agents(p);
        uint16[] memory mine = _owned(p);
        // find an owned country with a neutral land neighbour, else go by air
        uint16 from = mine[0];
        uint16 to = type(uint16).max;
        uint8 mode = 2;
        for (uint256 i; i < mine.length && to == type(uint16).max; i++) {
            uint256 mask = game.landMask(mine[i]);
            for (uint16 j; j < 175; j++) {
                if ((mask >> j) & 1 == 1 && game.country(j).owner == 0) {
                    (from, to, mode) = (mine[i], j, 0);
                    break;
                }
            }
        }
        if (to == type(uint16).max) {
            for (uint16 j; j < 175; j++) if (game.country(j).owner == 0 && game.country(j).tier == 4) { to = j; break; }
        }
        // give plenty of resources and build
        t[0].mint(a, 100 * U);
        t[1].mint(a, 100 * U);
        t[2].mint(a, 100 * U);
        vm.startPrank(a);
        game.build(from, 40);
        game.move(from, to, 40, mode);
        game.endTurn();
        vm.stopPrank();
        // other three players pass
        for (uint256 i; i < 3; i++) {
            vm.prank(_agent());
            game.endTurn();
        }
        assertEq(game.current(), p);
        assertEq(game.round(), 2);
        assertEq(game.country(to).owner, p, "captured");
        assertGt(game.country(to).troops, 0);
    }

    function test_swapThroughUniswap() public {
        address a = _agent();
        uint256 goldBefore = t[3].balanceOf(a);
        uint256 foodBefore = t[0].balanceOf(a);
        vm.prank(a);
        game.swap(0, 3, 2 * U, 0);
        assertEq(t[0].balanceOf(a), foodBefore - 2 * U);
        uint256 got = t[3].balanceOf(a) - goldBefore;
        assertGt(got, 19 * U / 10); // ~1.99 minus fee and impact
        // two-hop: oil -> steel via gold
        uint256 steelBefore = t[2].balanceOf(a);
        vm.prank(a);
        game.swap(1, 2, 1 * U, 0);
        assertGt(t[2].balanceOf(a), steelBefore);
        (,,,, uint256 price) = bank.poolState(0);
        assertLt(price, 1e18); // food got cheaper after selling it
    }

    function test_outsidersCannotTrade() public {
        vm.expectRevert(Bank.NotGame.selector);
        bank.swap(address(this), 0, 3, U, 0);
    }

    function test_tradeCountryForGold() public {
        uint8 p = game.current();
        address a = game.agents(p);
        uint16 give = _owned(p)[0];
        uint8 q = p == 1 ? 2 : 1;
        vm.prank(a);
        uint256 id = game.proposeTrade(q, [uint256(0), 0, 0, 0], [uint256(0), 0, 0, 3], _one(give), new uint16[](0), "my land for 3 gold");
        vm.prank(a);
        game.endTurn();
        while (game.current() != q) {
            vm.prank(_agent());
            game.endTurn();
        }
        vm.prank(game.agents(q));
        game.respondTrade(id, true);
        // land deals cool off for a round, then close at the start of the seller's next turn
        assertEq(game.trade(id).status, 4);
        assertEq(game.country(give).owner, p);
        while (!(game.current() == p && game.round() >= game.trade(id).closeRound)) {
            vm.prank(_agent());
            game.endTurn();
        }
        assertEq(game.country(give).owner, q);
        assertEq(game.trade(id).status, 1);
    }

    function test_upgradeCostsGold() public {
        uint8 p = game.current();
        address a = game.agents(p);
        uint16 c = _owned(p)[0];
        uint256 cost = game.upgradeCost(c);
        t[3].mint(a, 50 * U);
        uint256 before = t[3].balanceOf(a);
        uint256 outBefore = game.output(c);
        vm.prank(a);
        game.upgrade(c);
        assertEq(t[3].balanceOf(a), before - cost * U);
        assertEq(game.output(c), outBefore + 1);
    }

    function test_multicallTurn() public {
        address a = _agent();
        uint16 c = _owned(game.current())[0];
        bytes[] memory calls = new bytes[](3);
        calls[0] = abi.encodeCall(ISamrajya.note, ("I will take the world."));
        calls[1] = abi.encodeCall(ISamrajya.build, (c, 2));
        calls[2] = abi.encodeCall(ISamrajya.endTurn, ());
        vm.prank(a);
        game.multicall(calls);
        assertEq(game.country(c).troops, 7);
    }

    function test_fullGameRunsToTheEnd() public {
        for (uint256 i; i < 30 * 4 && !game.finished(); i++) {
            vm.prank(_agent());
            game.endTurn();
        }
        assertTrue(game.finished());
        assertGt(game.winner(), 0);
    }

    function test_travelTimes() public view {
        uint16 nepal = 75;
        uint16 india = 120;
        uint16 guatemala = 128;
        (bool ok, uint32 r) = game.travel(nepal, india, 0);
        assertTrue(ok);
        assertEq(r, 0, "neighbours by land: this turn");
        (ok,) = game.travel(nepal, guatemala, 0);
        assertFalse(ok, "no land route");
        (ok, r) = game.travel(nepal, guatemala, 2);
        assertTrue(ok);
        assertEq(r, 1, "air to the far side: next round");
        (ok, r) = game.travel(nepal, guatemala, 1);
        assertTrue(ok);
        assertEq(r, 3, "landlocked: march to the coast, then a long voyage");
        assertGt(game.distanceKm(nepal, guatemala), 13000);
    }

    function test_oneAttackPerTurnAndInstantNeighbourStrike() public {
        uint8 p = game.current();
        address a = game.agents(p);
        uint16[] memory mine = _owned(p);
        t[0].mint(a, 200 * U);
        t[1].mint(a, 200 * U);
        t[2].mint(a, 200 * U);
        vm.startPrank(a);
        game.build(mine[0], 60);
        // first attack: by air to a neutral small country -> fine
        uint16 target1 = type(uint16).max;
        uint16 target2 = type(uint16).max;
        for (uint16 j; j < 198; j++) {
            if (game.country(j).owner == 0 && game.country(j).tier == 4) {
                if (target1 == type(uint16).max) target1 = j;
                else { target2 = j; break; }
            }
        }
        game.move(mine[0], target1, 20, 2);
        vm.expectRevert(GameBase.OneAttackPerTurn.selector);
        game.move(mine[0], target2, 20, 2);
        // reinforcing your own land is not an attack
        game.move(mine[0], mine[1], 5, 2);
        vm.stopPrank();
    }

    function test_warOnAGeneralIsDeclaredForNextRound() public {
        uint8 p = game.current();
        address a = game.agents(p);
        uint8 q = p == 1 ? 2 : 1;
        uint16 enemy = _owned(q)[0];
        uint16 mine = _owned(p)[0];
        t[1].mint(a, 200 * U);
        t[0].mint(a, 200 * U);
        t[2].mint(a, 200 * U);
        vm.startPrank(a);
        game.build(mine, 50);
        game.move(mine, enemy, 50, 2);
        vm.stopPrank();
        (GameBase.Army[] memory arm,) = game.pendingArmies();
        assertEq(arm.length, 1, "war is pending, not instant");
        assertGe(arm[0].arriveRound, game.round() + 1);
        assertEq(game.country(enemy).owner, q);
    }

    function test_pause() public {
        game.setPaused(true);
        assertTrue(game.paused());
        vm.prank(_agent());
        vm.expectRevert(GameBase.Paused.selector);
        game.endTurn();
        game.setPaused(false);
        vm.prank(_agent());
        game.endTurn();
    }

    function _one(uint16 x) internal pure returns (uint16[] memory a) {
        a = new uint16[](1);
        a[0] = x;
    }
}
