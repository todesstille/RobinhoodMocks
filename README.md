# Robinhood Uniswap offline mock

This Hardhat project reproduces the official Uniswap V2, V3, and core V4 deployments from
Robinhood Chain mainnet inside a clean local Hardhat network. Tests do not use a
fork or make RPC calls.

The local network uses chain ID `4663`, explicitly emulates the Cancun execution
hardfork, and injects pinned runtime bytecode at the official Robinhood addresses
with `hardhat_setCode`. Only constructor and proxy
initialization state is recreated; production pairs, pools, positions, balances,
and allowances are deliberately excluded.

## Included contracts

- Uniswap V2 Factory and Router02
- Uniswap V3 Factory, SwapRouter02, QuoterV2, and NonfungiblePositionManager
- Robinhood WETH proxy and `aeWETH` implementation
- NonfungibleTokenPositionDescriptor proxy and implementation
- NFTDescriptor linked library
- Permit2
- Universal Router, including its Uniswap V2 and V3 swap paths
- Uniswap V4 PoolManager and StateView
- Uniswap V4 PositionDescriptor proxy and implementation
- Uniswap V4 PositionManager
- Uniswap V4 Quoter
- Uniswap V4 ReservesLens

Canonical V4 liquidity positions use the injected PositionManager, while V4
swaps execute through the injected Universal Router and Permit2.

Universal Router V4 exact-input and exact-output command paths are covered.
V4 exact-input and exact-output quotes are checked against the corresponding
executed swaps.
V3 QuoterV2 quotes are likewise checked against executed swaps, and ReservesLens
is validated against locally created V4 liquidity before and after a swap.
Two-hop exact-input and exact-output routes are covered for V2, V3, and V4,
including production Universal Router execution through an intermediate token.

## Usage

Use Node.js 20 or newer.

```sh
npm install
npm test
```

Application tests can call `deployUniswap()` from
`test/helpers/deployUniswap.js` before interacting with the official addresses.

## Pinned fixture

`test/helpers/robinhoodUniswap.fixture.json` contains runtime bytecode captured
from Robinhood Chain at block `16,337,989`, together with the corresponding code
hashes and source links. Normal tests read this local file only.

The fixture can be regenerated explicitly with:

```sh
npm run fixture:refresh
```

Regeneration requires a Robinhood mainnet RPC that can read the pinned historical
block. Override the public endpoint with `ROBINHOOD_RPC_URL` when an archive
provider is required.
