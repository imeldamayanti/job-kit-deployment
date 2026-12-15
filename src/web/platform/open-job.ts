import type * as Extension from '../../platform/open-job'

// "Buka": the posting opens in a new tab. There is no side panel to fill the form with, so the answer is always 'panel', which
// the page takes as "nothing more to tell" (it shows the hint about the job-kit icon only for 'tab-only').
function openPosting(url: string): Promise<Extension.OpenResult> {
  // Only a web address: a link from an imported file must not run as a script.
  if (/^https?:\/\//i.test(url)) window.open(url, '_blank', 'noopener')
  return Promise.resolve('panel')
}

export const openJob: typeof Extension.openJob = (job) => openPosting(job.url)
export const openApplication: typeof Extension.openApplication = (app) => openPosting(app.job.url)
