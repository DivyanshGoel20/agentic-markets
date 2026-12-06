// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {GameBase, IBank, ITerritoryNames, IDoctrine} from "./GameBase.sol";

/// @notice The full Samrajya surface (router + facets) as one interface.
interface ISamrajya {
    // router
    function setFacet(address facet, bytes4[] calldata selectors) external;
    function multicall(bytes[] calldata calls) external returns (bytes[] memory);
    // setup
    function setWiring(IBank bank_, ITerritoryNames names_, IDoctrine doctrine_) external;
    function addCountries(uint8[] calldata tier, uint8[] calldata res, bool[] calldata coastal, uint256[] calldata mask, int16[] calldata lat, int16[] calldata lon) external;
    function setPlayers(address[4] calldata agents_, string[4] calldata labels_) external;
    function start(uint32 maxRounds_, uint256 seed) external;
    function forceEndTurn() external;
    function setPaused(bool on) external;
    // actions
    function build(uint16 c, uint32 n) external;
    function upgrade(uint16 c) external;
    function move(uint16 from, uint16 to, uint32 n, uint8 mode) external;
    function swap(uint8 tokenIn, uint8 tokenOut, uint256 amountIn, uint256 minOut) external;
    function say(uint8 to, string calldata text) external;
    function proposeTrade(uint8 to, uint256[4] calldata give, uint256[4] calldata want, uint16[] calldata giveCountries, uint16[] calldata wantCountries, string calldata note)
        external
        returns (uint256);
    function respondTrade(uint256 id, bool accept) external;
    function endTurn() external;
    function note(string calldata text) external;
    // views
    function admin() external view returns (address);
    function tokens(uint256 i) external view returns (address);
    function bank() external view returns (address);
    function names() external view returns (address);
    function agents(uint256 p) external view returns (address);
    function playerName(uint256 p) external view returns (string memory);
    function playerOf(address a) external view returns (uint8);
    function order() external view returns (uint8[4] memory);
    function round() external view returns (uint32);
    function maxRounds() external view returns (uint32);
    function started() external view returns (bool);
    function finished() external view returns (bool);
    function winner() external view returns (uint8);
    function countryCount() external view returns (uint16);
    function landMask(uint16 c) external view returns (uint256);
    function current() external view returns (uint8);
    function output(uint16 id) external view returns (uint256);
    function upgradeCost(uint16 id) external view returns (uint256);
    function oilCost(uint8 mode, uint32 troops) external pure returns (uint256);
    function countriesOf(uint8 p) external view returns (uint256 n, uint256 out_);
    function country(uint16 id) external view returns (GameBase.Country memory);
    function board() external view returns (GameBase.Country[] memory);
    function pendingArmies() external view returns (GameBase.Army[] memory, uint256[] memory);
    function army(uint256 id) external view returns (GameBase.Army memory);
    function armyCount() external view returns (uint256);
    function trade(uint256 id) external view returns (GameBase.Trade memory);
    function tradeCount() external view returns (uint256);
    function paused() external view returns (bool);
    function attackedThisRound(uint8 p) external view returns (bool);
    function distanceKm(uint16 a, uint16 b) external view returns (uint256);
    function travel(uint16 from, uint16 to, uint8 mode) external view returns (bool ok, uint32 rounds);
}
