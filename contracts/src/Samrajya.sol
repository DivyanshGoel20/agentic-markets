// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {GameBase, IBank, ITerritoryNames, IDoctrine} from "./GameBase.sol";
import {Resource} from "./Resource.sol";

/// @title Samrajya: four AI generals fight for the world.
/// @notice The game's single address. It holds all state and routes each call to the facet
/// that implements it (SetupFacet, ActionFacet, DiplomacyFacet, ViewFacet) by delegatecall.
contract Samrajya is GameBase {
    error UnknownFunction(bytes4 selector);

    constructor(Resource[4] memory tokens_) {
        s_admin = msg.sender;
        s_tokens = tokens_;
    }

    /// @notice Point a set of function selectors at a facet.
    function setFacet(address facet, bytes4[] calldata selectors) external onlyAdmin {
        for (uint256 i; i < selectors.length; i++) _facetOf[selectors[i]] = facet;
    }

    function facetOf(bytes4 selector) external view returns (address) {
        return _facetOf[selector];
    }

    /// @notice Batch several actions into one transaction (each runs as the caller).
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

    fallback() external {
        address facet = _facetOf[msg.sig];
        if (facet == address(0)) revert UnknownFunction(msg.sig);
        assembly {
            calldatacopy(0, 0, calldatasize())
            let ok := delegatecall(gas(), facet, 0, calldatasize(), 0, 0)
            returndatacopy(0, 0, returndatasize())
            switch ok
            case 0 { revert(0, returndatasize()) }
            default { return(0, returndatasize()) }
        }
    }
}
