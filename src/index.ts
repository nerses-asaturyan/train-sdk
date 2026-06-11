/**
 * @kohaku-eth/train — headless private cross-chain bridge.
 *
 * Railgun shielded pool (source) -> TRAIN HTLC -> Railgun shielded pool (destination).
 * Chain-agnostic: any pair in the injected chain registry, either direction. The source
 * spend is one atomic, non-custodial RelayAdapt cross-contract tx (unshield -> userLock ->
 * reshield change); an on-chain ShieldedReceiver completes the destination shield; the
 * destination reads should be served by a trust-minimized provider (e.g. Helios). The host
 * application injects providers, signers, storage and a RailgunPlugin per chain — see README +
 * INTEGRATION.md.
 */

export * from './types';
export * from './config';

export { computeBinding, extractShieldTemplate, templateToTuple } from './binding';
export { inverseUnshieldGross, ceilDiv } from './fees';

export { createBridgeIntent, type CreateBridgeIntentArgs } from './intent';
export { submitIntent, type SubmitIntentArgs } from './submit';
export { trackFill, type TrackFillArgs } from './track';
export { completeShield, type CompleteShieldArgs } from './complete';
export { reverifyShieldedRedeem, type ReverifyArgs } from './reverify';
export { refundBridge, type RefundBridgeArgs } from './refund';
export {
  verifyShieldedRedeem,
  verifyShieldedRedeemOnce,
  type VerifyArgs,
  type VerifyResult,
  type VerifyOpts
} from './verify';

export {
  createTrainBridge,
  type TrainBridge,
  type TrainBridgeOpts,
  type TrainBridgeSide,
  type StartBridgeArgs,
} from './bridge';

export {
  buildShieldTemplate,
  relayAdaptUnshieldViaPlugin,
  type RelayAdaptUnshieldFn,
  type RelayAdaptUnshieldRequest,
  type RelayAdaptCall,
} from './railgun';

export {
  buildUserLock,
  mapQuoteToUserLock,
  substituteHashlock,
  loadTrainApi,
  type TrainApi,
  type TrainNetwork,
  type TrainQuote,
  type QuoteRequest,
  type BuiltUserLock,
  type UserLockMappingArgs,
  type FetchUserLockArgs,
} from './quote';

export {
  loadHandle,
  listHandles,
  saveHandle,
  newHandle,
  transition,
  canTransition,
  commit,
} from './state';

export { serializeHandle, deserializeHandle } from './serialize';

export { TRAIN_ABI, SHIELDED_RECEIVER_ABI, ERC20_ABI, RAILGUN_SHIELD_ABI, LOCK_STATUS } from './abis';
