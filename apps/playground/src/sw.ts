import { serveOffline, type OfflineOptions } from 'pywell/service-worker'

// vite.config.ts fills this in after the app build.
declare const __OFFLINE__: OfflineOptions

serveOffline({ ...__OFFLINE__, indexURL: import.meta.env.VITE_PYWELL_INDEX_URL })
