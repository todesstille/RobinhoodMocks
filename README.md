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
- Uniswap V3 Factory, SwapRouter02, and NonfungiblePositionManager
- Robinhood WETH proxy and `aeWETH` implementation
- NonfungibleTokenPositionDescriptor proxy and implementation
- NFTDescriptor linked library
- Permit2
- Universal Router, including its Uniswap V2 and V3 swap paths
- Uniswap V4 PoolManager and StateView
- Uniswap V4 PositionDescriptor proxy and implementation
- Uniswap V4 PositionManager

V4 PoolManager tests deploy a temporary local `MockV4Router` only for direct
swap coverage. Canonical liquidity positions use the injected PositionManager;
the mock will be removed when Universal Router V4 swap coverage is included.

Universal Router V4 commands are present in the injected production bytecode,
and its PoolManager dependency is included. V4 swap command coverage and the
production PositionManager liquidity path are deferred to the next V4 stage.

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
