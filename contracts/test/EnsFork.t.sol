// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Test, console} from "forge-std/Test.sol";
import {Resource} from "../src/Resource.sol";
import {GameBase, IBank, ITerritoryNames, IDoctrine} from "../src/GameBase.sol";
import {ISamrajya} from "../src/ISamrajya.sol";
import {GameDeployer} from "../script/GameDeployer.sol";
import {SamrajyaNames, IGameView, IPermissionedRegistry} from "../src/SamrajyaNames.sol";
import {SamrajyaResolver, INames} from "../src/SamrajyaResolver.sol";
import {EnsV2} from "../script/EnsV2.sol";

interface IUR {
    function resolve(bytes calldata name, bytes calldata data) external view returns (bytes memory, address);
}

/// Runs against a Sepolia fork: registers a .eth name on ENSv2, points it at a UserRegistry,
/// and checks that country names follow conquest and resolve live through the Universal Resolver.
contract EnsForkTest is Test {
    Resource[4] t;
    ISamrajya game;
    SamrajyaNames ens;
    SamrajyaResolver resolver;
    address[4] agents = [address(0xA1), address(0xA2), address(0xA3), address(0xA4)];

    function setUp() public {
        vm.createSelectFork(vm.envString("SEPOLIA_RPC_URL"));
    }

    function test_ensFlow() public {
        string[4] memory s = ["FOOD", "OIL", "STEEL", "GOLD"];
        for (uint256 i; i < 4; i++) t[i] = new Resource(s[i], s[i]);
        game = ISamrajya(address(GameDeployer.deploy(t)));
        for (uint256 i; i < 4; i++) t[i].setOperator(address(game), true);
        string memory label = string.concat("samrajyatest", vm.toString(block.timestamp % 100000));

        // 1. register the .eth name (commit, wait, register)
        bytes32 secret = keccak256("s");
        uint64 dur = 31536000;
        EnsV2.commit(label, address(this), secret, dur);
        vm.warp(block.timestamp + 61);
        EnsV2.register(label, address(this), secret, dur, address(this));
        uint64 exp = EnsV2.ETH_REGISTRY.getExpiry(uint256(keccak256(bytes(label))));
        assertGt(exp, block.timestamp);

        // 2. our ENS contract and a UserRegistry for the subnames
        ens = new SamrajyaNames(IGameView(address(game)), label);
        resolver = new SamrajyaResolver(IGameView(address(game)), INames(address(ens)));
        address reg = EnsV2.deployUserRegistry(address(ens), address(this), uint256(keccak256(bytes(label))));
        EnsV2.ETH_REGISTRY.setSubregistry(uint256(keccak256(bytes(label))), reg);
        EnsV2.ETH_REGISTRY.setResolver(uint256(keccak256(bytes(label))), address(resolver));
        ens.setRegistry(IPermissionedRegistry(reg), exp, address(resolver));

        // 3. countries
        _loadCountries();
        ens.registerCountries(0, 60);
        ens.registerCountries(60, 120);
        ens.registerCountries(120, 175);
        game.setWiring(IBank(address(0)), ITerritoryNames(address(ens)), IDoctrine(address(0)));
        game.setPlayers(agents, ["Red", "Green", "Blue", "Yellow"]);
        ens.setGeneralLabels(["red", "green", "blue", "yellow"]);
        ens.registerGenerals();
        game.start(30, 7);

        // a country dealt to a player now belongs to that player's wallet on ENS
        uint16 owned;
        for (uint16 c; c < 175; c++) if (game.country(c).owner == 1) { owned = c; break; }
        string memory cl = ens.countryLabel(owned);
        uint16[] memory toSync = new uint16[](1);
        toSync[0] = owned;
        ens.sync(toSync);
        assertEq(IPermissionedRegistry(reg).ownerOf(_tokenOf(reg, cl)), agents[0]);

        // resolve live records through the Universal Resolver
        bytes memory dns = _dns(string.concat(cl, ".", label, ".eth"));
        bytes32 node = _namehash(cl, label);
        (bytes memory out,) = EnsV2.UR.resolve(dns, abi.encodeWithSelector(0x59d1d43c, node, "owner"));
        assertEq(abi.decode(out, (string)), "Red");
        (out,) = EnsV2.UR.resolve(dns, abi.encodeWithSelector(0x59d1d43c, node, "description"));
        console.log(abi.decode(out, (string)));
        (out,) = EnsV2.UR.resolve(dns, abi.encodeWithSelector(0x3b3b57de, node));
        assertEq(abi.decode(out, (address)), agents[0]);

        // the ruler writes orders into the country's records
        vm.prank(agents[0]);
        ens.setRecord(cl, "orders", "hold the border");
        (out,) = EnsV2.UR.resolve(dns, abi.encodeWithSelector(0x59d1d43c, node, "orders"));
        assertEq(abi.decode(out, (string)), "hold the border");
    }

    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC1155Received.selector;
    }

    function _tokenOf(address reg, string memory l) internal view returns (uint256) {
        (bool ok, bytes memory r) = reg.staticcall(abi.encodeWithSignature("getState(uint256)", uint256(keccak256(bytes(l)))));
        require(ok);
        // getState returns (status, expiry, latestOwner, tokenId, resource)
        (,,, uint256 tokenId,) = abi.decode(r, (uint8, uint64, address, uint256, uint256));
        return tokenId;
    }

    function _loadCountries() internal {
        string memory json = vm.readFile("../data/countries.flat.json");
        uint256[] memory tier = vm.parseJsonUintArray(json, ".tier");
        uint256[] memory res = vm.parseJsonUintArray(json, ".res");
        bool[] memory coastal = vm.parseJsonBoolArray(json, ".coastal");
        bytes32[] memory mask = vm.parseJsonBytes32Array(json, ".mask");
        int256[] memory lat = vm.parseJsonIntArray(json, ".lat");
        int256[] memory lon = vm.parseJsonIntArray(json, ".lon");
        string[] memory ids = vm.parseJsonStringArray(json, ".ids");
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
        ens.addCountryLabels(ids);
    }

    function _dns(string memory name) internal pure returns (bytes memory out) {
        bytes memory b = bytes(name);
        uint256 start;
        for (uint256 i; i <= b.length; i++) {
            if (i == b.length || b[i] == ".") {
                out = bytes.concat(out, bytes1(uint8(i - start)));
                for (uint256 j = start; j < i; j++) out = bytes.concat(out, b[j]);
                start = i + 1;
            }
        }
        out = bytes.concat(out, bytes1(0));
    }

    function _namehash(string memory a, string memory b) internal pure returns (bytes32 n) {
        n = keccak256(abi.encodePacked(bytes32(0), keccak256("eth")));
        n = keccak256(abi.encodePacked(n, keccak256(bytes(b))));
        n = keccak256(abi.encodePacked(n, keccak256(bytes(a))));
    }
}
