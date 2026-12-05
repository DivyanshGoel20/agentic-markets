// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {ERC20} from "solmate/src/tokens/ERC20.sol";

/// @notice A game resource (FOOD, OIL, STEEL, GOLD). The game mints income and burns costs.
/// Game contracts marked as operators can move tokens without an allowance, so agents
/// never need to send approval transactions.
contract Resource is ERC20 {
    address public immutable admin;
    mapping(address => bool) public isOperator;

    error NotAdmin();
    error NotOperator();

    constructor(string memory name_, string memory symbol_) ERC20(name_, symbol_, 18) {
        admin = msg.sender;
    }

    function setOperator(address op, bool on) external {
        if (msg.sender != admin) revert NotAdmin();
        isOperator[op] = on;
    }

    modifier onlyOperator() {
        if (!isOperator[msg.sender]) revert NotOperator();
        _;
    }

    function mint(address to, uint256 amount) external onlyOperator {
        _mint(to, amount);
    }

    function burn(address from, uint256 amount) external onlyOperator {
        _burn(from, amount);
    }

    /// @notice Operator transfer without allowance (game and bank only).
    function move(address from, address to, uint256 amount) external onlyOperator {
        balanceOf[from] -= amount;
        unchecked {
            balanceOf[to] += amount;
        }
        emit Transfer(from, to, amount);
    }
}
