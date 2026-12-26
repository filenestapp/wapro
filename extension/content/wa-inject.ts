// WhatsApp Injection Entry Point - Creates and initializes WAInjectService

import { PostMessage } from '../src/types/whatsapp';
import { debugLogger } from './utils/debug';
import { WAInjectService } from './services/WAInjectService';
import { serveFollowUp } from './services/smartFollowUp';
import { postMessageToWindow } from './utils/utils';

// Global reference to the service instance
const page = window as Window & { waProRequests?: AbortController; waProInjection?: WAInjectService };
let waInjectInstance = page.waProInjection;

// Initialize the service when requested
function initializeWAInject(requestId: string|undefined = undefined) {
  if (waInjectInstance) return;
  
  waInjectInstance = page.waProInjection = WAInjectService.getInstance();
  
  // Set up ready callback to notify content script
  waInjectInstance.setReadyCallback((user: any) => {
    debugLogger.log('WAInject ready, notifying content script');
    // window.postMessage({
    //   type: 'WA_PLUS_READY',
    //   payload: {user: user}
    // }, '*');
    postMessageToWindow({
      type: 'WA_PLUS_READY',
      requestId: requestId,
      payload: {user: user}
    });
  });
  
  // Expose WAPro for debugging (only in development)
  if (window.location.hostname === 'web.whatsapp.com' && window.location.search.includes('debug=true')) {
    (window as any).WAPro = waInjectInstance.getWAPro();
  }
}

// A second injection must not execute a request twice.
page.waProRequests?.abort();
page.waProRequests = new AbortController();
window.addEventListener('message', async (event: MessageEvent) => {
  if (event?.source && event.source !== window) return;
  const message = event.data as PostMessage;
  if (message?.type === 'SMART_FOLLOW_UP_HOST' && event.source === window &&
      event.origin === window.location.origin && event.ports[0]) {
    serveFollowUp(event.ports[0]);
    return;
  }
  if (message.type === 'WA_PLUS_INIT_REQUEST') {
    debugLogger.log('Received init request from content script');
    initializeWAInject(message.requestId);
    return;
  }
  
  if (message.type === 'WA_PLUS_REQUEST') {
    if (!waInjectInstance) {
      // window.postMessage({
      //   type: 'WA_PLUS_RESPONSE',
      //   requestId: message.requestId,
      //   payload : {error: 'WAInject not initialized'}
      // }, '*');
      postMessageToWindow({
        type: 'WA_PLUS_RESPONSE',
        requestId: message.requestId,
        payload : {error: 'WAInject not initialized'}
      })
      return;
    }
    
    try {
      const waPro = waInjectInstance.getWAPro();
      const {method, args} = event.data.payload;
      const canCall = waPro.getMethod(method);
      
      if (!canCall) {
        throw new Error(`Method ${method} not found`);
      }
      const fn = (waPro as any)[method];
      if (typeof fn !== 'function') {
        throw new Error(`Method ${method} not found on waPro`);
      }
      const result = await fn.apply(waPro, args);
      
      // window.postMessage({
      //   type: 'WA_PLUS_RESPONSE',
      //   requestId: message.requestId,
      //   payload: {result: result}
      // }, '*');
      postMessageToWindow({
        type: 'WA_PLUS_RESPONSE',
        requestId: message.requestId,
        payload: {result: result}
      })
      
    } catch (error) {
      // window.postMessage({
      //   type: 'WA_PLUS_RESPONSE',
      //   requestId: message.requestId,
      //   payload: {error: error instanceof Error ? error.message : 'Unknown error'}
      // }, '*');
      postMessageToWindow({
        type: 'WA_PLUS_RESPONSE',
        requestId: message.requestId,
        payload: {error: error instanceof Error? error.message : 'Unknown error'}
      })
    }
  }
}, { signal: page.waProRequests.signal });

// Auto-initialize if WPP is already available
// if ((window as any).WPP) {
//   debugLogger.log('WPP already available, auto-initializing');
//   initializeWAInject();
// }