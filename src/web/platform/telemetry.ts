import { initialTelemetry } from '../../core/telemetry/events'
import type * as Extension from '../../platform/telemetry'

// The anonymous counts are the extension's (per version, per day). The website sends none: the card on Akun is not shown
// (`telemetryAvailable` is false), and what features report with `noteEvent` goes nowhere.
export const telemetryAvailable: typeof Extension.telemetryAvailable = () => false
export const loadTelemetry: typeof Extension.loadTelemetry = async () => initialTelemetry()
export const enableTelemetry: typeof Extension.enableTelemetry = async () => false
export const disableTelemetry: typeof Extension.disableTelemetry = async () => {}
export const pendingLines: typeof Extension.pendingLines = async () => []
export const noteEvent: typeof Extension.noteEvent = async () => {}
