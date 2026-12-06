// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @title The list of Samrajya wars, on-chain.
/// @notice Each new war's deployment record (addresses, ENS name, title) is stored here as JSON, so the
/// website and the runner server can find every war even after a server restart wipes its disk.
contract WarDirectory {
    address public immutable admin;
    string[] internal _ids;
    mapping(string => string) public record; // war id -> deployment JSON
    mapping(string => bool) internal _known;

    event WarListed(string id);

    error NotAdmin();

    constructor() {
        admin = msg.sender;
    }

    function set(string calldata id, string calldata json) external {
        if (msg.sender != admin) revert NotAdmin();
        if (!_known[id]) {
            _known[id] = true;
            _ids.push(id);
        }
        record[id] = json;
        emit WarListed(id);
    }

    function ids() external view returns (string[] memory) {
        return _ids;
    }
}
