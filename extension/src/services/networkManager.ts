import { setNetworkStatus } from './dataProvider';
import { debugLogger } from '../utils/debug';
import { authService } from './authService';

interface NetworkManagerState {
  isOnline: boolean;
  lastOnlineTime: number | null;
  lastOfflineTime: number | null;
  recoveryAttempts: number;
  maxRecoveryAttempts: number;
}

interface NetworkManagerOptions {
  onNetworkChange?: (isOnline: boolean) => void;
  onRecoveryAttempt?: (attempts: number) => void;
  onRecoverySuccess?: () => void;
  maxRecoveryAttempts?: number;
  recoveryInterval?: number;
}

class NetworkManager {
  private state: NetworkManagerState = {
    isOnline: true,
    lastOnlineTime: Date.now(),
    lastOfflineTime: null,
    recoveryAttempts: 0,
    maxRecoveryAttempts: 5
  };

  private options: NetworkManagerOptions = {};
  private recoveryInterval: number = 30000; // 30秒
  private recoveryTimeoutId: NodeJS.Timeout | null = null;
  private pingTimeoutId: NodeJS.Timeout | null = null;
  private readonly boundHandleBrowserOnline = () => this.handleBrowserOnline();
  private readonly boundHandleBrowserOffline = () => this.handleBrowserOffline();

  constructor(options: NetworkManagerOptions = {}) {
    this.options = options;
    this.state.maxRecoveryAttempts = options.maxRecoveryAttempts || 5;
    this.recoveryInterval = options.recoveryInterval || 30000;

    this.initializeNetworkMonitoring();
  }

  /**
   * 初始化网络监控
   */
  private initializeNetworkMonitoring(): void {
    if (typeof window !== 'undefined') {
      // 监听浏览器网络事件
      window.addEventListener('online', this.boundHandleBrowserOnline);
      window.addEventListener('offline', this.boundHandleBrowserOffline);

      // 设置初始状态
      this.state.isOnline = navigator.onLine;

      // 启动定期网络检测
      this.startNetworkPing();
    }
  }

  /**
   * 处理浏览器在线事件
   */
  private handleBrowserOnline(): void {
    debugLogger.log('NetworkManager: Browser reported online');
    this.handleNetworkOnline();
  }

  /**
   * 处理浏览器离线事件
   */
  private handleBrowserOffline(): void {
    debugLogger.log('NetworkManager: Browser reported offline');
    this.handleNetworkOffline();
  }

  /**
   * 处理网络上线
   */
  private handleNetworkOnline(): void {
    const wasOffline = !this.state.isOnline;

    this.state.isOnline = true;
    this.state.lastOnlineTime = Date.now();
    this.state.recoveryAttempts = 0;

    // 更新数据提供者状态
    setNetworkStatus(true);

    // 停止恢复检测
    this.stopRecoveryDetection();

    if (wasOffline) {
      debugLogger.log('NetworkManager: Network recovered after',
        this.state.lastOfflineTime ? Date.now() - this.state.lastOfflineTime : 0, 'ms');

      // 触发回调
      if (this.options.onNetworkChange) {
        this.options.onNetworkChange(true);
      }

      if (this.options.onRecoverySuccess) {
        this.options.onRecoverySuccess();
      }

      // 触发网络恢复事件
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('network:recovered'));
      }
    }
  }

  /**
   * 处理网络离线
   */
  private handleNetworkOffline(): void {
    const wasOnline = this.state.isOnline;

    this.state.isOnline = false;
    this.state.lastOfflineTime = Date.now();

    // 更新数据提供者状态
    setNetworkStatus(false);

    if (wasOnline) {
      debugLogger.log('NetworkManager: Network went offline');

      // 触发回调
      if (this.options.onNetworkChange) {
        this.options.onNetworkChange(false);
      }

      // 开始恢复检测
      this.startRecoveryDetection();
    }
  }

  /**
   * 启动网络恢复检测
   */
  private startRecoveryDetection(): void {
    this.stopRecoveryDetection(); // 先停止现有的检测

    const attemptRecovery = async () => {
      if (this.state.isOnline) {
        return; // 已经恢复，停止检测
      }

      this.state.recoveryAttempts++;
      debugLogger.log(`NetworkManager: Recovery attempt ${this.state.recoveryAttempts}/${this.state.maxRecoveryAttempts}`);

      if (this.options.onRecoveryAttempt) {
        this.options.onRecoveryAttempt(this.state.recoveryAttempts);
      }

      try {
        // 尝试实际的网络请求来检测连接
        const isActuallyOnline = await this.pingServer();

        if (isActuallyOnline) {
          this.handleNetworkOnline();
          return;
        }
      } catch (error) {
        debugLogger.warn('NetworkManager: Recovery ping failed:', error);
      }

      // 如果还没有超过最大尝试次数，继续检测
      if (this.state.recoveryAttempts < this.state.maxRecoveryAttempts) {
        this.recoveryTimeoutId = setTimeout(attemptRecovery, this.recoveryInterval);
      } else {
        debugLogger.warn('NetworkManager: Max recovery attempts reached, stopping recovery detection');
      }
    };

    // 立即尝试一次，然后设置定时器
    attemptRecovery();
  }

  /**
   * 停止恢复检测
   */
  private stopRecoveryDetection(): void {
    if (this.recoveryTimeoutId) {
      clearTimeout(this.recoveryTimeoutId);
      this.recoveryTimeoutId = null;
    }
  }

  /**
   * 启动定期网络检测
   */
  private startNetworkPing(): void {
    const pingNetwork = async () => {
      try {
        const isOnline = await this.pingServer();

        if (isOnline && !this.state.isOnline) {
          this.handleNetworkOnline();
        } else if (!isOnline && this.state.isOnline) {
          this.handleNetworkOffline();
        }
      } catch (error) {
        // Ping失败，可能是网络问题
        if (this.state.isOnline) {
          this.handleNetworkOffline();
        }
      }

      // 设置下次检测
      this.pingTimeoutId = setTimeout(pingNetwork, 60000); // 每分钟检测一次
    };

    // 启动定期检测
    this.pingTimeoutId = setTimeout(pingNetwork, 10000); // 10秒后开始第一次检测
  }

  /**
   * 停止定期网络检测
   */
  private stopNetworkPing(): void {
    if (this.pingTimeoutId) {
      clearTimeout(this.pingTimeoutId);
      this.pingTimeoutId = null;
    }
  }

  /**
   * Ping服务器检测实际网络连接
   */
  private async pingServer(): Promise<boolean> {
    try {
      // 尝试获取权限来检测网络连接
      // 这比简单的fetch更准确，因为它会检测实际的API连接
      const state = await authService.getState();
      return state.isOnline;
    } catch (error) {
      return false;
    }
  } 

  /**
   * 手动触发网络检测
   */
  async checkNetworkStatus(): Promise<boolean> {
    try {
      const isOnline = await this.pingServer();

      if (isOnline && !this.state.isOnline) {
        this.handleNetworkOnline();
      } else if (!isOnline && this.state.isOnline) {
        this.handleNetworkOffline();
      }

      return isOnline;
    } catch (error) {
      if (this.state.isOnline) {
        this.handleNetworkOffline();
      }
      return false;
    }
  }

  /**
   * 获取网络状态
   */
  getNetworkState(): NetworkManagerState {
    return { ...this.state };
  }

  /**
   * 获取网络统计信息
   */
  getNetworkStats() {
    const now = Date.now();
    return {
      isOnline: this.state.isOnline,
      lastOnlineTime: this.state.lastOnlineTime,
      lastOfflineTime: this.state.lastOfflineTime,
      timeSinceLastOnline: this.state.lastOnlineTime ? now - this.state.lastOnlineTime : null,
      timeSinceLastOffline: this.state.lastOfflineTime ? now - this.state.lastOfflineTime : null,
      recoveryAttempts: this.state.recoveryAttempts,
      maxRecoveryAttempts: this.state.maxRecoveryAttempts
    };
  }

  /**
   * 重置恢复尝试计数
   */
  resetRecoveryAttempts(): void {
    this.state.recoveryAttempts = 0;
  }

  /**
   * 手动触发恢复检测
   */
  triggerRecoveryDetection(): void {
    if (!this.state.isOnline) {
      this.resetRecoveryAttempts();
      this.startRecoveryDetection();
    }
  }

  /**
   * 清理资源
   */
  cleanup(): void {
    this.stopRecoveryDetection();
    this.stopNetworkPing();

    if (typeof window !== 'undefined') {
      window.removeEventListener('online', this.boundHandleBrowserOnline);
      window.removeEventListener('offline', this.boundHandleBrowserOffline);
    }
  }
}

// 导出单例实例
export const networkManager = new NetworkManager({
  onNetworkChange: (isOnline) => {
    debugLogger.log(`NetworkManager: Network status changed to ${isOnline ? 'online' : 'offline'}`);
  },
  onRecoveryAttempt: (attempts) => {
    debugLogger.log(`NetworkManager: Recovery attempt ${attempts}`);
  },
  onRecoverySuccess: () => {
    debugLogger.log('NetworkManager: Network recovery successful');
  },
  maxRecoveryAttempts: 5,
  recoveryInterval: 30000
});

export type { NetworkManagerState, NetworkManagerOptions };
