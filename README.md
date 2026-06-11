# @kohaku-eth/train

A **headless, chain-agnostic private cross-chain bridge SDK**. It moves value between two chains
entirely inside Railgun shielded pools, using a [TRAIN](https://github.com/TrainProtocol) HTLC as the
trust-minimized cross-chain settlement:

```
Railgun shielded pool (source)
      │  one atomic RelayAdapt tx: unshield WETH → [approve/​unwrap, userLock(HTLC)] → reshield change
      ▼
TRAIN HTLC  ──(a solver fills on the destination)──►  ShieldedReceiver.redeemAndShield(...)
                                                            │  reveals the secret, redeems the lock,
                                                            ▼  and shields the payout into your 0zk
                                                      Railgun shielded pool (destination)
```

- **Private end-to-end.** Funds never leave a shielded pool except as a non-custodial HTLC lock; the
  payout is shielded again on the destination.
- **Non-custodial.** The source spend is a single proved RelayAdapt cross-contract call broadcast by a
  funded EOA that never holds the value; the timeout path (`refund`) reclaims an unfilled lock.
- **Trust-minimized destination.** Every destination read used to advance the bridge (the solver-lock
  check and the redeem receipt) goes through *your* provider — point it at a light client (e.g.
  [Helios](https://github.com/a16z/helios)) for trustless verification; an RPC works too.
- **Resumable.** Every lifecycle step is independently callable and the handle (which carries the HTLC
  secret) is persisted to your `Storage`, so bridges survive reloads (`loadBridge` / `listBridges`).
- **Chain-agnostic.** Pass your own chain registry; nothing chain-specific is hardcoded.

> This is a **headless library** — no UI, no wallet glue. The host application injects providers,
> signers, storage, and a `RailgunPlugin` per chain. See [`INTEGRATION.md`](./INTEGRATION.md) for the
> exact wiring contract and [`examples/bridge.node.ts`](./examples/bridge.node.ts) for a runnable
> Node sketch.

## Install

```bash
npm install @kohaku-eth/train
```

`@kohaku-eth/railgun`, `@kohaku-eth/provider`, `@kohaku-eth/plugins`, `viem`, and `ox` are
**peer dependencies** — the host wallet owns those singletons (notably the Railgun WASM instance), so
the SDK never bundles a second copy.

> ⚠️ **Railgun requirement.** The bridge's source spend needs a Railgun build with the **RelayAdapt
> extension** — a `prepareRelayAdaptUnshield(...)` method on the plugin. No published `@kohaku-eth/railgun`
> ships it yet. See [`RAILGUN_PATCH.md`](./RAILGUN_PATCH.md) (and `patches/railgun-relayadapt-extension.patch`)
> for the delta to merge + rebuild, or inject your own implementation via `src.relayAdaptUnshield`.

## Quickstart

```ts
import {
  createTrainBridge,
  createChainRegistry,
  type TrainChainConfig,
} from '@kohaku-eth/train'

// 1. Describe your chains (or use the built-in DEFAULT_CHAIN_REGISTRY of Eth/Linea/Base Sepolia).
const chains: TrainChainConfig[] = [ /* { chainId, caip2, railgunProxy, relayAdapt, weth, trainContract, shieldedReceiver } */ ]

// 2. Build the bridge: inject a { host, railgun } per side + funded signers (see INTEGRATION.md).
const bridge = createTrainBridge({
  src: { host: srcHost, railgun: srcRailgun, broadcaster: srcSigner },
  dst: { host: dstHost, railgun: dstRailgun, relayer: dstSigner },
  chains, // omit to use DEFAULT_CHAIN_REGISTRY
  trainStationUrl: 'https://train-solver-station…',
})

// 3. Drive the lifecycle (each step is resumable + persisted):
const intent = await bridge.createIntent({ amount: 2_000_000_000_000_000n, refundTo, srcChainId, dstChainId })
let handle  = await bridge.submit(intent)          // SOURCE_LOCKED  (broadcasts the lock)
handle      = await bridge.track(handle)           // FILLED         (waits for a solver)
handle      = await bridge.complete(handle, { verify: true })  // COMPLETED (redeem + shield, verified)

// Timeout path:
if (handle.state === 'TIMED_OUT') handle = await bridge.refund(handle)
// Recovery (a redeem that broadcast but whose verification false-failed on RPC lag):
if (handle.state === 'FAILED' && handle.dstTxHash) handle = await bridge.reverify(handle)
```

## Lifecycle & states

`CREATED → SOURCE_LOCKED → FILLED → COMPLETED`, with `SOURCE_LOCKED → TIMED_OUT → REFUNDED` on the
timeout path and `FAILED` on a verification contradiction. `reverify()` promotes `FAILED → COMPLETED`
when a redeem that was broadcast checks out on-chain after the fact (RPC propagation lag). Transitions
are enforced by a small state machine (`canTransition`); handles are persisted on every commit.

## Security notes for integrators

- **Verify the destination before revealing the secret.** `complete()` redeems the lock, which reveals
  the HTLC secret. Confirm the solver's destination lock through a trust-minimized provider *first*;
  `verify: true` (default) additionally re-checks the redeem receipt + lock status + `ShieldedRedeemed`
  event after broadcast.
- **Persistence carries the secret.** The handle holds the secret/`r`; persist it to durable storage
  **before** broadcasting the lock (the SDK commits the `CREATED` handle before `submit` broadcasts) so
  a crash/RPC failure never strands locked funds.
- **`verify` is patient by design.** It retries inconclusive reads (no receipt yet, stale lock state,
  transient RPC errors) and only fails fast on a genuine contradiction (a mined-and-reverted receipt),
  so RPC lag can't false-fail a redeem that actually succeeded.

## Build / test

```bash
npm install      # resolves peers as devDeps for standalone build/test
npm run build    # tsup -> dist/ (ESM + d.ts), WASM-free (railgun is external)
npm test         # vitest — pure, network-free unit tests
npm run typecheck
```

## License

MIT
