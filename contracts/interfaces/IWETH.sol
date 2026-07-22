// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IWETH {
    function initialize(
        string calldata name_,
        string calldata symbol_,
        uint8 decimals_,
        address l2Gateway_,
        address l1Address_
    ) external;

    function name() external view returns (string memory);
    function symbol() external view returns (string memory);
    function decimals() external view returns (uint8);
    function totalSupply() external view returns (uint256);
    function balanceOf(address owner) external view returns (uint256);
    function approve(address spender, uint256 amount) external returns (bool);
    function transfer(address to, uint256 amount) external returns (bool);
    function deposit() external payable;
    function withdraw(uint256 amount) external;
    function l2Gateway() external view returns (address);
    function l1Address() external view returns (address);
}
