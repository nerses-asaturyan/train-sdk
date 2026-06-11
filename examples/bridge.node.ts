/**
 * Minimal runnable sketch of a full bridge with @kohaku-eth/train, using viem signers + a real
 * RailgunPlugin per chain. NOT part of CI — it needs live testnet RPCs, funded EOAs (gas only),
 * and a Railgun build with the RelayAdapt extension (see RAILGUN_PATCH.md).
 *
 * Run (after `npm install` + filling the env): `npx tsx examples/bridge.node.ts`
 *
 * This is illustrative: error handling, the trust gate before `complete`, persistence encryption,
 * and resumability are described in INTEGRATION.md and left out here for brevity.
 */
import { createPublicClient, createWalletClient, http, type Chain } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia, baseSepolia } from 'viem/chains'
import { createRailgunPlugin, ensureInitialized, RailgunSigner } from '@kohaku-eth/railgun'
import { viem as viemProvider } from '@kohaku-eth/provider/viem'
import type { Host, Storage } from '@kohaku-eth/plugins'

import { createTrainBridge, createChainRegistry, type TrainChainConfig } from '../src/index'

// ── Config (fill these in) ─────────────────────────────────────────────────────────────────────
const ENV = {
  srcRpc: process.env.SRC_RPC!, // e.g. Ethereum Sepolia
  dstRpc: process.env.DST_RPC!, // e.g. Base Sepolia
  broadcasterPk: process.env.BROADCASTER_PK as `0x${string}`, // funded EOA on src (gas only)
  relayerPk: process.env.RELAYER_PK as `0x${string}`, // funded EOA on dst (gas only)
  railgunSpendingKey: process.env.RG_SPENDING_KEY as `0x${string}`,
  railgunViewingKey: process.env.RG_VIEWING_KEY as `0x${string}`,
  trainStationUrl: process.env.TRAIN_STATION_URL!,
}

const CHAINS: TrainChainConfig[] = [
  {
    chainId: 11155111,
    caip2: 'eip155:11155111',
    railgunProxy: '0x…',
    relayAdapt: '0x…',
    weth: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14',
    trainContract: '0x…',
    shieldedReceiver: '0x…',
  },
  {
    chainId: 84532,
    caip2: 'eip155:84532',
    railgunProxy: '0x…',
    relayAdapt: '0x…',
    weth: '0x4200000000000000000000000000000000000006',
    trainContract: '0x…',
    shieldedReceiver: '0x…',
  },
]

// ── Helpers ──────────────────────────────────────────────────────────────────────────────────
function memoryStorage(): Storage {
  const m = new Map<string, string>()
  return { _brand: 'Storage', get: (k) => m.get(k) ?? null, set: (k, v) => void m.set(k, v) }
}

function eoaSigner(pk: `0x${string}`, chain: Chain, rpcUrl: string) {
  const account = privateKeyToAccount(pk)
  const wallet = createWalletClient({ account, chain, transport: http(rpcUrl) })
  return {
    getAddress: async () => account.address,
    signMessage: (m: string | Uint8Array) =>
      wallet.signMessage({ account, message: typeof m === 'string' ? m : { raw: m } }),
    sendTransaction: (tx: { to: string; data?: string; value?: bigint | string }) =>
      wallet.sendTransaction({
        account,
        chain,
        to: tx.to as `0x${string}`,
        data: (tx.data ?? '0x') as `0x${string}`,
        value: BigInt(tx.value ?? 0),
      }),
  } as any
}

async function makeHost(rpcUrl: string): Promise<Host> {
  const spendingPath = RailgunSigner.spendingKeyPath(0)
  const viewingPath = RailgunSigner.viewingKeyPath(0)
  return {
    network: { fetch: globalThis.fetch.bind(globalThis) },
    storage: memoryStorage(),
    keystore: {
      deriveAt(path: string) {
        if (path === spendingPath) return ENV.railgunSpendingKey
        if (path === viewingPath) return ENV.railgunViewingKey
        throw new Error(`unexpected derivation path ${path}`)
      },
    },
    provider: viemProvider(createPublicClient({ transport: http(rpcUrl) })),
  }
}

// ── Run ────────────────────────────────────────────────────────────────────────────────────────
async function main() {
  await ensureInitialized() // boot the Railgun WASM (host-specific in a browser; see INTEGRATION.md)

  const srcHost = await makeHost(ENV.srcRpc)
  const dstHost = await makeHost(ENV.dstRpc)
  const srcRailgun = await createRailgunPlugin(srcHost, { poi: false })
  const dstRailgun = await createRailgunPlugin(dstHost, { poi: false })

  const bridge = createTrainBridge({
    src: { host: srcHost, railgun: srcRailgun, broadcaster: eoaSigner(ENV.broadcasterPk, sepolia, ENV.srcRpc) },
    dst: { host: dstHost, railgun: dstRailgun, relayer: eoaSigner(ENV.relayerPk, baseSepolia, ENV.dstRpc) },
    chains: createChainRegistry(CHAINS),
    trainStationUrl: ENV.trainStationUrl,
    callbacks: { onStateChange: (h) => console.log('state →', h.state) },
  })

  const refundTo = (await eoaSigner(ENV.broadcasterPk, sepolia, ENV.srcRpc).getAddress()) as `0x${string}`
  const intent = await bridge.createIntent({
    amount: 2_000_000_000_000_000n, // 0.002 (above typical solver minimums)
    refundTo,
    srcChainId: 11155111,
    dstChainId: 84532,
  })

  let handle = await bridge.submit(intent) // SOURCE_LOCKED
  handle = await bridge.track(handle) // FILLED
  // TRUST GATE: confirm the solver lock via your trust-minimized dst provider before completing.
  handle = await bridge.complete(handle, { verify: true }) // COMPLETED
  console.log('done →', handle.state, handle.dstTxHash)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
