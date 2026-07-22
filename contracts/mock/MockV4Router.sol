// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {IUniswapV4PoolManager} from "../interfaces/IUniswapV4PoolManager.sol";

/// @notice Temporary test-only swap callback for exercising the injected V4
/// PoolManager before the Universal Router V4 swap path is covered.
contract MockV4Router {
    error NotPoolManager();
    error UnsupportedNativeCurrency();
    error TransferFromFailed();

    IUniswapV4PoolManager public immutable poolManager;

    constructor(IUniswapV4PoolManager poolManager_) {
        poolManager = poolManager_;
    }

    function swap(
        IUniswapV4PoolManager.PoolKey calldata key,
        IUniswapV4PoolManager.SwapParams calldata params,
        address recipient
    ) external returns (int256 swapDelta) {
        bytes memory result = poolManager.unlock(abi.encode(msg.sender, recipient, key, params));
        return abi.decode(result, (int256));
    }

    function unlockCallback(bytes calldata data) external returns (bytes memory result) {
        if (msg.sender != address(poolManager)) revert NotPoolManager();

        (
            address payer,
            address recipient,
            IUniswapV4PoolManager.PoolKey memory key,
            IUniswapV4PoolManager.SwapParams memory swapParams
        ) = abi.decode(
            data,
            (
                address,
                address,
                IUniswapV4PoolManager.PoolKey,
                IUniswapV4PoolManager.SwapParams
            )
        );
        int256 swapDelta = poolManager.swap(key, swapParams, "");
        _settleDelta(key, swapDelta, payer, recipient);
        return abi.encode(swapDelta);
    }

    function _settleDelta(
        IUniswapV4PoolManager.PoolKey memory key,
        int256 delta,
        address payer,
        address recipient
    ) private {
        _settleCurrency(key.currency0, _amount0(delta), payer, recipient);
        _settleCurrency(key.currency1, _amount1(delta), payer, recipient);
    }

    function _settleCurrency(address currency, int128 delta, address payer, address recipient)
        private
    {
        if (currency == address(0)) revert UnsupportedNativeCurrency();

        if (delta < 0) {
            uint256 amount = uint256(-int256(delta));
            poolManager.sync(currency);
            (bool success, bytes memory returnData) = currency.call(
                abi.encodeWithSelector(0x23b872dd, payer, address(poolManager), amount)
            );
            if (!success || (returnData.length != 0 && !abi.decode(returnData, (bool)))) {
                revert TransferFromFailed();
            }
            poolManager.settle();
        } else if (delta > 0) {
            poolManager.take(currency, recipient, uint128(delta));
        }
    }

    function _amount0(int256 delta) private pure returns (int128 amount0) {
        assembly ("memory-safe") {
            amount0 := sar(128, delta)
        }
    }

    function _amount1(int256 delta) private pure returns (int128 amount1) {
        assembly ("memory-safe") {
            amount1 := signextend(15, delta)
        }
    }
}
