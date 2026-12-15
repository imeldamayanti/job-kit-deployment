import { allowServer, deleteMyAccount, finishLogin, loadAccount, signOutDevice, startLogin } from './sync'
import { disableTelemetry, enableTelemetry, loadTelemetry, pendingLines, telemetryAvailable } from './telemetry'
import type { AccountApi } from '../entrypoints/options/AccountPage'

// The real thing behind the Akun page.
export const accountApi: AccountApi = {
  load: loadAccount,
  allow: allowServer,
  startLogin,
  finishLogin,
  signOut: signOutDevice,
  deleteAccount: deleteMyAccount,
  telemetry: {
    available: telemetryAvailable,
    isOn: async () => (await loadTelemetry()).enabled,
    enable: () => enableTelemetry(),
    disable: disableTelemetry,
    pending: pendingLines,
  },
}
