// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IPermit2 {
    function DOMAIN_SEPARATOR() external view returns (bytes32);

    function allowance(address owner, address token, address spender)
        external
        view
        returns (uint160 amount, uint48 expiration, uint48 nonce);

    function nonceBitmap(address owner, uint256 wordPos) external view returns (uint256);

    function approve(address token, address spender, uint160 amount, uint48 expiration) external;

    function transferFrom(address from, address to, uint160 amount, address token) external;
}
