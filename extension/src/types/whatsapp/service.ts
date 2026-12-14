import type { WAContact } from './contacts';
import type { WAStatusChange } from './messages';
import type { WPP } from './wpp';

export interface WARequest {
  type: string;
  payload?: any;
  requestId: string | number;
}

export interface WAResponse {
  requestId: string | number;
  response: any;
  error?: string;
}

export type WAServiceEvent = 'ready' | 'disconnected' | 'status-changed';

export interface WAServiceEventData {
  ready?: { user: WAContact };
  disconnected?: {};
  'status-changed'?: { ready: boolean; user?: WAContact };
}

export interface PendingRequest {
  resolve: (value: any) => void;
  reject: (reason?: any) => void;
}

export interface PostMessage {
  type: string;
  requestId?: string;
  payload?: any;
  response?: string;
}

export interface StorageMessage {
  type: 'GET_STORAGE' | 'SET_STORAGE' | 'CLEAR_STORAGE';
  keys?: string[] | null;
  data?: any;
}

export interface ExtensionMessage {
  type: string;
  script?: () => void;
  title?: string;
  message?: string;
  keys?: string[];
  data?: any;
  changes?: any;
}

export interface TabInfo {
  url: string;
  title: string;
  id: number;
}

declare global {
  interface Window {
    WPP?: WPP;
    WAProInjected?: boolean;
    WAPro?: any;
    waProInjected?: boolean;
  }
}

export type { WAStatusChange };

