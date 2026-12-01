// ============================================================================
// scripts/capture-worker-entry.ts — the puppeteer worker for OTHER sites: Scout captures and rendered HTML.
// (Oskar's own pages measure themselves in Ralph's browser since 1 Dec 2026; vibe thumbnails are files.)
//
// Runs puppeteer in a FRESH node process. The long-running Next server CANNOT
// load puppeteer: turbopack compiles `import puppeteer` to an `externalImport`
// that throws `open EEXIST`, and webpack's external loader throws its own EEXIST.
// A fresh process loads puppeteer + sharp and writes files flawlessly (proven on
// the server box). So every puppeteer job runs here, out of the bundler's reach.
//
// esbuild-bundled → scripts/capture-worker.cjs (puppeteer + sharp EXTERNAL, i.e.
// loaded via plain Node require at runtime). Invoked by lib/capture-spawn.ts with
// one JSON arg — { rawUrl, ctx, resultPath } (a Scout capture) or { rendered: url, resultPath }
// (fetchRenderedHtml). Writes the
// job's result to resultPath; exits non-zero with the error on stderr if it throws.
// ============================================================================
import { writeFileSync } from 'node:fs'
import { captureUrl, fetchRenderedHtml, type ScoutCaptureCtx } from '../lib/screenshot'

type Job =
  | { rawUrl: string; ctx: ScoutCaptureCtx; resultPath: string }
  | { rendered: string; resultPath: string }

async function main() {
  const arg = process.argv[2]
  if (!arg) { process.stderr.write('capture-worker: missing payload arg\n'); process.exit(2) }
  const job = JSON.parse(arg) as Job
  let result: unknown
  if ('rendered' in job) result = { html: await fetchRenderedHtml(job.rendered) }
  else result = await captureUrl(job.rawUrl, job.ctx)
  writeFileSync(job.resultPath, JSON.stringify(result))
  process.exit(0) // a job's leftover timer (fetchRenderedHtml's 20 s race) would hold the Chrome lock
}

main().catch((e) => {
  process.stderr.write('capture-worker fatal: ' + (e && e.stack ? e.stack : String(e)) + '\n')
  process.exit(1)
})
