/// <reference types="vite/client" />

import type { BridgeApi } from '@shared/app-info'

declare global {
  interface Window {
    bridge: BridgeApi
  }
}

export {}
