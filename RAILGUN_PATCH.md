# Railgun patch required by `@kohaku-eth/train`

The bridge's source spend is one atomic RelayAdapt cross-contract transaction: **unshield WETH →
run `[approve/unwrap, userLock(HTLC)]` → reshield the change**, all inside a single proved Railgun
`transact()`. `@kohaku-eth/train` does **not** generate that proof itself — it delegates to the
Railgun plugin via an injected `RelayAdaptUnshieldFn`, whose default adapter
(`relayAdaptUnshieldViaPlugin`) calls **`plugin.prepareRelayAdaptUnshield(...)`**.

No published `@kohaku-eth/railgun` ships that method yet. This document is the delta to merge into the
Railgun crate(s) and rebuild the WASM. The full diff is in
[`patches/railgun-relayadapt-extension.patch`](./patches/railgun-relayadapt-extension.patch)
(generated from the kohaku monorepo; ~540 added lines across the Rust crate, the wasm-bindgen layer,
and the TS SDK wrapper).

## What the SDK calls

The contract the SDK relies on (`src/railgun.ts`):

```ts
type RelayAdaptCall = { to: Address; value: bigint; data: Hex }

type RelayAdaptUnshieldRequest = {
  unshieldToken: Address      // ERC20 to unshield (WETH on the source)
  grossAmount: bigint         // net lock + fee + buffer (the SDK grosses this up)
  reshieldTo: string          // 0zk address that receives the re-shielded change (the source wallet)
  calls: RelayAdaptCall[]     // ordered cross-contract calls, e.g. [approve(TRAIN), userLock(...)]
}

type RelayAdaptUnshieldFn = (req: RelayAdaptUnshieldRequest) => Promise<TxData>
// TxData = { to: string; data: string; value: bigint }  — a ready-to-broadcast tx
```

The plugin method the default adapter expects (TS wrapper surface):

```ts
plugin.prepareRelayAdaptUnshield(req: {
  unshield: { asset: { __type: 'erc20'; contract: Address }; amount: bigint }
  reshieldTo: string
  calls: { to: Address; value: bigint; data: Hex }[]
}): Promise<TxData>   // a proved RelayAdapt transact() call
```

If you cannot rebuild Railgun, you do **not** need the patch: implement the same behavior yourself and
inject it as `createTrainBridge({ src: { …, relayAdaptUnshield } })`. The SDK only needs a function that
returns a broadcastable `TxData`.

## What the patch contains

The patch spans the Railgun stack (paths relative to the kohaku monorepo):

| Layer | Files | Adds |
|---|---|---|
| Rust core | `crates/railgun/src/transact/transaction_builder.rs`, `provider.rs`, `abis/railgun.rs`, `chain_config.rs` | RelayAdapt unshield+multicall+reshield proof construction; the RelayAdapt ABI; a runtime-injectable `ChainConfig`. |
| wasm-bindgen | `crates/railgun-ts/src/provider.rs`, `utxo_syncer.rs` | Expose `prepareRelayAdaptUnshield` (+ the RelayAdapt request shape) and a runtime ChainConfig across the WASM boundary. |
| TS SDK wrapper | `crates/railgun-ts/sdk/plugin.ts`, `lib.ts`, `signer-pool.ts` | `plugin.prepareRelayAdaptUnshield(...)`, `buildPrivateOp(...)`, and `chainConfigOverride` so a chain absent from the baked-in WASM config can be added at runtime (no rebuild). UTXO-drain pre-sync + case-insensitive contract matching. |

Two capabilities matter to integrators:

1. **`prepareRelayAdaptUnshield` / `buildPrivateOp`** — the RelayAdapt source spend (required by this SDK).
2. **`chainConfigOverride`** (`createRailgunPlugin(host, { chainConfigOverride })`) — lets you run a chain
   the WASM doesn't bake in by passing a plain-JS `ChainConfig` at runtime. Independent of the bridge,
   but the same patch series; useful for adding chains without recompiling the WASM.

## Apply & verify

```bash
cd <your kohaku checkout>
git apply <path>/patches/railgun-relayadapt-extension.patch     # or 3-way: git apply --3way
# rebuild the Rust → WASM (wasm-pack) and the railgun-ts SDK per the monorepo's build
```

Verification checklist:

- `typeof plugin.prepareRelayAdaptUnshield === 'function'` on a freshly created plugin.
- It returns a `TxData` (`{ to, data, value }`) that, broadcast by a funded EOA, unshields and runs the
  `calls` atomically (assert via a testnet RelayAdapt unshield).
- `createRailgunPlugin(host, { chainConfigOverride })` accepts a runtime `ChainConfig` for a non-baked chain.

The patch was authored against the kohaku monorepo's Railgun crate; if it doesn't apply cleanly to your
revision, treat it as the **reference implementation** and port the four capabilities above.
