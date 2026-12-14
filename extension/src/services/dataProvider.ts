import type { DataProvider } from './dataProviders/types';
import { localDataProvider } from './dataProviders/localProvider';
import { remoteDataProvider } from './dataProviders/remoteProvider';
import { hybridDataProvider } from './dataProviders/hybridProvider';

// 保留环境变量检测逻辑，以便将来可能的配置需要
// const shouldUseRemote = Boolean((globalThis as any)?.__WA_PLUS_USE_REMOTE_API ?? (typeof import.meta !== 'undefined' ? (import.meta as any).env?.VITE_WA_PLUS_USE_REMOTE_API === 'true' : false));

export const isRemoteDataProvider = true;

// 默认使用混合提供者，实现本地优先、远程同步的策略
let activeProvider: DataProvider = hybridDataProvider;

export function getDataProvider(): DataProvider {
  return activeProvider;
}

export function setDataProvider(provider: DataProvider) {
  activeProvider = provider;
}

export function useLocalDataProvider() {
  setDataProvider(localDataProvider);
}

export function useRemoteDataProvider() {
  setDataProvider(remoteDataProvider);
}

export function useHybridDataProvider() {
  setDataProvider(hybridDataProvider);
}

/**
 * 设置网络状态 - 影响混合提供者的同步行为
 */
export function setNetworkStatus(isOnline: boolean) {
  if (activeProvider === hybridDataProvider) {
    (hybridDataProvider as any).setOnlineStatus(isOnline);
  }
}

/**
 * 启用/禁用数据同步
 */
export function setSyncEnabled(enabled: boolean) {
  if (activeProvider === hybridDataProvider) {
    (hybridDataProvider as any).setSyncEnabled(enabled);
  }
}

/**
 * 获取同步状态
 */
export function getSyncStatus() {
  if (activeProvider === hybridDataProvider) {
    return (hybridDataProvider as any).getSyncStatus();
  }
  return null;
}

export { localDataProvider, remoteDataProvider, hybridDataProvider };
export type { DataProvider };
