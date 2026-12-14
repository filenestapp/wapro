import 'fake-indexeddb/auto';

// Mock Chrome extension APIs
const chromeMock = {
  runtime: {
    getURL: (path: string) => `chrome-extension://mock-id/${path}`,
    sendMessage: vi.fn(),
    onMessage: {
      addListener: vi.fn(),
      removeListener: vi.fn(),
    },
  },
  storage: {
    local: {
      get: vi.fn().mockResolvedValue({}),
      set: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    },
    sync: {
      get: vi.fn().mockResolvedValue({}),
      set: vi.fn().mockResolvedValue(undefined),
      remove: vi.fn().mockResolvedValue(undefined),
    },
  },
  tabs: {
    query: vi.fn().mockResolvedValue([]),
    sendMessage: vi.fn(),
  },
}

Object.defineProperty(globalThis, 'chrome', {
  value: chromeMock,
  writable: true,
})

// Mock window.parent.postMessage for WPP API communication
// The whatsappService uses window.parent.postMessage to send requests
// to the content script, which then calls WPP APIs.
// This mock intercepts those messages and responds via WA_RESPONSE.
const mockWPPResponses: Record<string, any> = {}

const originalPostMessage = window.postMessage.bind(window)

window.parent = {
  postMessage: vi.fn((message: any, _targetOrigin: string) => {
    if (message?.type === 'WA_REQUEST' && message?.requestId) {
      const apiType = message.payload?.apiType
      const response = mockWPPResponses[apiType]
      // Simulate async response from content script
      setTimeout(() => {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: {
              type: 'WA_RESPONSE',
              requestId: message.requestId,
              payload: response !== undefined ? response : { success: true },
            },
          })
        )
      }, 0)
    }
  }),
} as any

// Helper to set up WPP API mock responses
export function mockWPPApi(apiType: string, response: any) {
  mockWPPResponses[apiType] = response
}

// Helper to clear all WPP mock responses
export function clearWPPMocks() {
  for (const key of Object.keys(mockWPPResponses)) {
    delete mockWPPResponses[key]
  }
}

// Mock crypto.subtle for checksum functions
if (!globalThis.crypto?.subtle) {
  Object.defineProperty(globalThis, 'crypto', {
    value: {
      subtle: {
        digest: vi.fn().mockResolvedValue(new ArrayBuffer(32)),
      },
      getRandomValues: (arr: any) => {
        for (let i = 0; i < arr.length; i++) {
          arr[i] = Math.floor(Math.random() * 256)
        }
        return arr
      },
    },
    writable: true,
  })
}

// Mock localStorage
const localStorageStore: Record<string, string> = {}
const localStorageMock = {
  getItem: vi.fn((key: string) => localStorageStore[key] || null),
  setItem: vi.fn((key: string, value: string) => {
    localStorageStore[key] = value
  }),
  removeItem: vi.fn((key: string) => {
    delete localStorageStore[key]
  }),
  clear: vi.fn(() => {
    for (const key of Object.keys(localStorageStore)) {
      delete localStorageStore[key]
    }
  }),
  get length() {
    return Object.keys(localStorageStore).length
  },
  key: vi.fn((index: number) => Object.keys(localStorageStore)[index] || null),
}
Object.defineProperty(globalThis, 'localStorage', {
  value: localStorageMock,
  writable: true,
})

// Reset mocks between tests
beforeEach(() => {
  vi.clearAllMocks()
  clearWPPMocks()
  localStorageMock.clear()
})
