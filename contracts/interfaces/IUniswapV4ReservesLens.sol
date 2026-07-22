// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IUniswapV4ReservesLens {
    struct PoolKey {
        address currency0;
        address currency1;
        uint24 fee;
        int24 tickSpacing;
        address hooks;
    }

    struct PoolTVL {
        uint256 coreAmount0;
        uint256 coreAmount1;
        uint256 hookReserves0;
        uint256 hookReserves1;
        uint256 hookEffective0;
        uint256 hookEffective1;
        uint160 sqrtPriceX96;
        int24 tick;
        uint128 activeLiquidity;
        uint256 blockNumber;
        address statsProvider;
        uint16 hookPermissions;
        bool hasCustomAccounting;
        uint8 statsStatus;
    }

    function getPoolTVL(address manager, PoolKey calldata key)
        external
        view
        returns (PoolTVL memory result);
}
