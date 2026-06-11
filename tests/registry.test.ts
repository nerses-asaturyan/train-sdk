import { describe, expect, it } from 'vitest';

import {
  BASE_SEPOLIA,
  DEFAULT_CHAIN_REGISTRY,
  ETHEREUM_SEPOLIA,
  LINEA_SEPOLIA,
  createChainRegistry,
  resolveChainRegistry,
  trainChain,
  type TrainChainConfig,
} from '../src/config';

describe('createChainRegistry', () => {
  it('get/has/list work and get throws on unknown chains', () => {
    const reg = createChainRegistry([ETHEREUM_SEPOLIA, LINEA_SEPOLIA]);
    expect(reg.has(ETHEREUM_SEPOLIA.chainId)).toBe(true);
    expect(reg.has(BASE_SEPOLIA.chainId)).toBe(false);
    expect(reg.get(LINEA_SEPOLIA.chainId)).toBe(LINEA_SEPOLIA);
    expect(reg.list()).toHaveLength(2);
    expect(() => reg.get(BASE_SEPOLIA.chainId)).toThrow(/Unsupported TRAIN chain id/);
  });

  it('last entry wins on duplicate chainId', () => {
    const alt: TrainChainConfig = { ...ETHEREUM_SEPOLIA, trainContract: BASE_SEPOLIA.trainContract };
    const reg = createChainRegistry([ETHEREUM_SEPOLIA, alt]);
    expect(reg.list()).toHaveLength(1);
    expect(reg.get(ETHEREUM_SEPOLIA.chainId).trainContract).toBe(BASE_SEPOLIA.trainContract);
  });
});

describe('resolveChainRegistry', () => {
  it('undefined -> the built-in default registry', () => {
    expect(resolveChainRegistry(undefined)).toBe(DEFAULT_CHAIN_REGISTRY);
  });

  it('a list -> a new registry over exactly those chains', () => {
    const reg = resolveChainRegistry([BASE_SEPOLIA]);
    expect(reg.has(BASE_SEPOLIA.chainId)).toBe(true);
    expect(reg.has(ETHEREUM_SEPOLIA.chainId)).toBe(false);
  });

  it('a registry -> passed through unchanged', () => {
    const reg = createChainRegistry([ETHEREUM_SEPOLIA]);
    expect(resolveChainRegistry(reg)).toBe(reg);
  });
});

describe('trainChain back-compat shim', () => {
  it('resolves the three built-in chains', () => {
    expect(trainChain(ETHEREUM_SEPOLIA.chainId)).toBe(ETHEREUM_SEPOLIA);
    expect(trainChain(LINEA_SEPOLIA.chainId)).toBe(LINEA_SEPOLIA);
    expect(trainChain(BASE_SEPOLIA.chainId)).toBe(BASE_SEPOLIA);
  });
});
