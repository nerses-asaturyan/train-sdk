# Integrating `@kohaku-eth/train`

This is the wiring contract a host application implements. The SDK is headless: you supply, **per
chain**, a `Host` + a `RailgunPlugin`, plus two funded `TxSigner`s (source broadcaster, destination
relayer), and then drive the lifecycle. Nothing here is chain-specific — you pass the chains in.

## 1. Chains

Describe each chain once:

```ts
import { createChainRegistry, type TrainChainConfig } from '@kohaku-eth/train'

const ETHEREUM: TrainChainConfig = {
  chainId: 11155111,
  caip2: 'eip155:11155111',
  railgunProxy: '0x…',        // RailgunSmartWallet proxy
  relayAdapt: '0x…',          // RelayAdapt
  weth: '0x…',                // wrapped native (the shielded asset bridged)
  trainContract: '0x…',       // TRAIN HTLC (source value comes from the Station /networks at quote time)
  shieldedReceiver: '0x…',    // REQUIRED on any chain used as a DESTINATION
}
const chains = createChainRegistry([ETHEREUM, /* … */])
```

A chain may be source, destination, or both. `shieldedReceiver` is only needed when the chain is a
**destination** (it performs `redeemAndShield`). Omit `chains` entirely to use the built-in
`DEFAULT_CHAIN_REGISTRY` (Eth/Linea/Base Sepolia).

## 2. A `Host` per chain

A `Host` (`@kohaku-eth/plugins`) is `{ network, storage, keystore, provider }`:

```ts
import { viem as viemProvider } from '@kohaku-eth/provider/viem'
import { createPublicClient, http } from 'viem'

const host = {
  network: { fetch: globalThis.fetch.bind(globalThis) },
  storage,                       // your Storage impl (see §5) — the bridge persists handles here
  keystore: { deriveAt(path) { /* return the railgun spending/viewing key for `path` */ } },
  provider: viemProvider(createPublicClient({ transport: http(rpcUrl) })),
}
```

- **`provider` must implement `.call({ to, input })`** (`@kohaku-eth/provider`'s `EthereumProvider`):
  `track` / `verify` / `complete` use it for the solver-lock and lock-status reads. Use a provider
  `>= 0.1.0-alpha.8` (where `call` is declared).
- **Destination provider = your trust anchor.** Point the *destination* host's provider at a
  trust-minimized client (e.g. a Helios light client) so the redeem-gating reads are verified, not
  merely trusted. An RPC works but is a weaker guarantee. The source host's provider only needs to
  await the broadcast tx.

## 3. A `RailgunPlugin` per chain

Build it with the host's `@kohaku-eth/railgun` (the WASM must be initialized first):

```ts
import { createRailgunPlugin } from '@kohaku-eth/railgun'
const railgun = await createRailgunPlugin(host, { /* poi, rpcBatchSize, chainConfigOverride? … */ })
```

> The plugin **must** expose `prepareRelayAdaptUnshield(...)` (the RelayAdapt extension). If your
> railgun build lacks it, either merge [`RAILGUN_PATCH.md`](./RAILGUN_PATCH.md) and rebuild, or inject
> your own implementation via `src.relayAdaptUnshield` (see §6). `relayAdaptUnshieldViaPlugin(plugin)`
> (exported) is the default adapter and throws an actionable error if the method is absent.

## 4. `TxSigner`s

`@kohaku-eth/provider`'s `TxSigner` is `{ getAddress(), signMessage(message), sendTransaction({to,data,value}) }`.
You need two, both **funded with gas** and **never holding the bridged value**:

- **`src.broadcaster`** — broadcasts the source RelayAdapt lock (and the `refund`).
- **`dst.relayer`** — broadcasts `redeemAndShield` on the destination.

A minimal viem-backed signer:

```ts
import { createWalletClient, http } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'

function eoaSigner(pk, chain, rpcUrl) {
  const account = privateKeyToAccount(pk)
  const wallet = createWalletClient({ account, chain, transport: http(rpcUrl) })
  return {
    getAddress: async () => account.address,
    signMessage: (m) => wallet.signMessage({ account, message: typeof m === 'string' ? m : { raw: m } }),
    sendTransaction: ({ to, data, value }) =>
      wallet.sendTransaction({ account, chain, to, data: data ?? '0x', value: BigInt(value ?? 0) }),
  }
}
```

The provider package also ships adapters (e.g. a viem signer adapter) if you prefer not to hand-roll.

## 5. `Storage`

`@kohaku-eth/plugins`' `Storage` is a synchronous `{ get(key), set(key, value) }`. The bridge persists
`BridgeHandle`s under `train-bridge:*` keys in the **source** host's storage. **The handle carries the
HTLC secret** — back it with durable storage and, ideally, **encrypt the `train-bridge:*` values at
rest**. The SDK commits the `CREATED` handle *before* broadcasting the lock, so a funded lock is always
recoverable via `listBridges()` / `loadBridge(hashlock)`.

## 6. Build the bridge + drive it

```ts
const bridge = createTrainBridge({
  src: {
    host: srcHost, railgun: srcRailgun, broadcaster: srcSigner,
    // relayAdaptUnshield?: (req) => Promise<TxData>   // optional override if your plugin lacks the method
  },
  dst: { host: dstHost, railgun: dstRailgun, relayer: dstSigner },
  chains,                       // optional; defaults to DEFAULT_CHAIN_REGISTRY
  trainStationUrl: '…',         // TRAIN solver Station
  callbacks: { onStateChange: (h) => {/* persist/notify */}, onProgress: (p) => {} },
})

const intent = await bridge.createIntent({ amount, refundTo, srcChainId, dstChainId })
let h = await bridge.submit(intent)              // → SOURCE_LOCKED
h     = await bridge.track(h, { signal })        // → FILLED (abortable)
h     = await bridge.complete(h, { verify: true })  // → COMPLETED
// h.state === 'TIMED_OUT' → bridge.refund(h);  'FAILED' && h.dstTxHash → bridge.reverify(h)
```

### The trust gate (important)

`track` detects the solver's destination lock via the destination provider; **before** calling
`complete` (which reveals the secret), confirm that lock through your **trust-minimized** destination
provider. With a light-client provider this is automatic — the read is verified. With a plain RPC you
are trusting that RPC for the moment that releases the secret. Build your UX so the trust level of the
destination read is explicit at that step.

## Resumability

`loadBridge(hashlock)` / `listBridges()` reconstruct handles from storage; pass a loaded handle back
into `track` / `complete` / `refund` / `reverify` to continue. Handles are plain JSON
(`serializeHandle` / `deserializeHandle`) — safe to move across reloads/processes that share the
storage.
