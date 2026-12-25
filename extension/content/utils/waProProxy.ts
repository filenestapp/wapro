import { NO_ANSWER } from '../../src/utils/noAnswer';
import { postMessageToWindow } from './utils';

/** An object to communicate with the page-injected WAPro. */
export function createWAProProxy(): any {
  return new Proxy({}, {
    get: (_target, prop) => {
      return (...args: any[]) => {
        return new Promise((resolve, reject) => {
          const requestId = postMessageToWindow({
            type: 'WA_PLUS_REQUEST',
            payload: {
              method: prop,
              args: args,
            }
          });

          let timeoutId: NodeJS.Timeout;
          let resolved = false;

          // Listen for the response
          const responseHandler = (event: MessageEvent) => {
            if (event?.source && event.source !== window) return;
            if (!event?.data || event.data.type !== 'WA_PLUS_RESPONSE') return;
            if (event.data.requestId !== requestId) return;

            if (resolved) return; // Prevent double resolution
            resolved = true;

            // Clean up
            window.removeEventListener('message', responseHandler);
            clearTimeout(timeoutId);

            if (event.data.payload.error) {
              reject(new Error(event.data.payload.error));
            } else {
              resolve(event.data.payload.result);
            }
          };

          // Set up timeout (120 seconds for large contact lists)
          timeoutId = setTimeout(() => {
            if (resolved) return; // Already resolved
            resolved = true;

            // Clean up
            window.removeEventListener('message', responseHandler);
            reject(Object.assign(new Error(`WA Pro method '${String(prop)}' timed out after 120 seconds`), { code: NO_ANSWER }));
          }, 120000); // 120 seconds (2 minutes)

          window.addEventListener('message', responseHandler);
        });
      };
    }
  });
}
