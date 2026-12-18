// ============================================================================
// scripts/capture-worker-entry.ts — the puppeteer worker: Scout captures and rendered HTML of other sites,
// and the agents' screenshot tool (app/api/mcp/screenshot). The canvas, the design system and vibe
// thumbnails need no Chrome (Oskar's pages measure themselves in Ralph's browser since 1 Dec 2026).
//
// Runs puppeteer in a FRESH node process. The long-running Next server CANNOT
// load puppeteer: turbopack compiles `import puppeteer` to an `externalImport`
// that throws `open EEXIST`, and webpack's external loader throws its own EEXIST.
// A fresh process loads puppeteer + sharp and writes files flawlessly (proven on
// the server box). So every puppeteer job runs here, out of the bundler's reach.
//
// esbuild-bundled → scripts/capture-worker.cjs (puppeteer + sharp EXTERNAL, i.e.
// loaded via plain Node require at runtime). Invoked by lib/capture-spawn.ts with
// one JSON arg — { rawUrl, ctx, resultPath } (a Scout capture), { rendered: url, resultPath }
// (fetchRenderedHtml) or { shot: { url, out, viewport, headers }, resultPath } (screenshot). Writes the
// job's result to resultPath; exits non-zero with the error on stderr if it throws.
// ============================================================================
import { writeFileSync } from 'node:fs'
import { captureUrl, fetchRenderedHtml, shootOwnPage, type ScoutCaptureCtx } from '../lib/screenshot'

type Job =
  | { rawUrl: string; ctx: ScoutCaptureCtx; resultPath: string }
  | { rendered: string; resultPath: string }
  | { shot: { url: string; out: string; viewport: { width: number; height: number }; headers: Record<string, string>; scroll?: number[]; pointer?: { x: number; y: number; press?: boolean } }; resultPath: string }

async function main() {
  const arg = process.argv[2]
  if (!arg) { process.stderr.write('capture-worker: missing payload arg\n'); process.exit(2) }
  const job = JSON.parse(arg) as Job
  let result: unknown
  if ('shot' in job) result = await shootOwnPage(job.shot.url, job.shot.out, job.shot.viewport, job.shot.headers, job.shot.scroll, job.shot.pointer)
  else if ('rendered' in job) result = { html: await fetchRenderedHtml(job.rendered) }
  else result = await captureUrl(job.rawUrl, job.ctx)
  writeFileSync(job.resultPath, JSON.stringify(result))
  process.exit(0) // a job's leftover timer (fetchRenderedHtml's 20 s race) would hold the Chrome lock
}

main().catch((e) => {
  process.stderr.write('capture-worker fatal: ' + (e && e.stack ? e.stack : String(e)) + '\n')
  process.exit(1)
})
