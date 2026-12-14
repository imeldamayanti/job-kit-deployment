import { browser } from 'wxt/browser'
import { defineBackground } from 'wxt/utils/define-background'
import { DOCS_SYNC } from '../../core/build'
import { isRunDue } from '../../core/feed/schedule'
import { checkFirstSync } from '../../platform/docs-session'
import { executeRun } from '../../platform/feed-runner'
import { loadSettings, loadState } from '../../platform/feed-storage'
import { watchClosedTabs } from '../../platform/opened-jobs'
import { forgetLegacySync } from '../../platform/sync'

const ALARM = 'feed-tick'
// Edits made on the web or another device reach this cache (and so autofill) even when no page of the extension is open.
const DOCS_ALARM = 'docs-refresh'
// The tick only compares dates; the real limit of one automatic run a day is `isRunDue`.
// A dev build ticks every minute and treats two minutes as "a day", so a run can be watched.
const DEV = import.meta.env.DEV

async function maybeRunToday() {
  const [settings, state] = await Promise.all([loadSettings(), loadState()])
  if (!Object.values(settings.sources).some(Boolean)) return
  const now = new Date()
  const due = DEV ? now.getTime() - Date.parse(state.lastAutoRunAt || '1970-01-01') > 2 * 60 * 1000 : isRunDue(state.lastAutoRunAt, now, settings.fetchTime)
  if (due) await (await executeRun({ auto: true })).finished
}

export default defineBackground(() => {
  void browser.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
  watchClosedTabs()

  const schedule = () => {
    void browser.alarms.create(ALARM, { periodInMinutes: DEV ? 1 : 15 })
    if (DOCS_SYNC) void browser.alarms.create(DOCS_ALARM, { periodInMinutes: 15 })
  }
  browser.runtime.onInstalled.addListener(() => {
    schedule()
    // The retired encrypted sync's own keys (never the data it synced).
    void forgetLegacySync()
  })
  browser.runtime.onStartup.addListener(() => {
    schedule()
    void maybeRunToday() // a run missed while Chrome was closed
  })
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) void maybeRunToday()
    // refreshDocs for the kinds bound to the signed-in account; for someone signed in before this version it first binds
    // what needs no choice (uploads to an empty account, fills an empty cache). Choices wait for the options page.
    if (alarm.name === DOCS_ALARM) void checkFirstSync().catch(() => undefined)
  })

  // "Segarkan" from the options page. The answer is immediate; progress is followed in `feedState`.
  browser.runtime.onMessage.addListener((message: { type?: string }, _sender, reply) => {
    if (message.type !== 'feed:refresh') return
    void executeRun({ auto: false }).then((handle) => {
      reply(handle.status)
      void handle.finished.catch(() => {})
    }, () => reply('busy'))
    return true
  })
})
