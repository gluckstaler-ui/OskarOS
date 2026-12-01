// ============================================================================
// The Upstream card's Update button (decision D6).
//
// POST /api/admin/upstream/update?repo=figcraft|photocraft&sha=<7 hex>
//   starts craft/update.sh as its own process (it outlives this request, a closed
//   tab and a server restart) with its output in craft/.update.log.
// GET  /api/admin/upstream/update
//   what the card shows: running or not, which update, the phase, the last lines,
//   and the exit code once `__UPDATE_DONE__ <code>` is written.
//
// The script fetches, moves the pin, rebuilds, runs craft/design/test/update-check.cjs
// and keeps the new build only if that passes; otherwise it puts the old pin and build
// back. It runs on every machine of Oskar — the MacBook, the hub, the mini — each updating its own build in
// its nightly audit (Ralph, 1 Dec 2026); the deploy ships craft/, and Rust lives in ~/.cargo on each.
// ============================================================================
import { NextRequest, NextResponse } from 'next/server'
import { spawn } from 'node:child_process'
import { existsSync, openSync, readFileSync, statSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { ownUrl } from '@/lib/own-url'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
const NO_CACHE = { 'Cache-Control': 'no-store' }

const CRAFT = join(process.cwd(), 'craft')
const SCRIPT = join(CRAFT, 'update.sh')
const LOG = join(CRAFT, '.update.log')
const LOCK_PID = join(CRAFT, '.update.lock', 'pid')

function runningPid(): number | null {
  if (!existsSync(LOCK_PID)) return null
  const pid = Number(readFileSync(LOCK_PID, 'utf8').trim())
  if (!pid) return null
  try { process.kill(pid, 0); return pid } catch { return null }
}

export async function GET() {
  if (!existsSync(SCRIPT)) return NextResponse.json({ available: false }, { headers: NO_CACHE })
  const pid = runningPid()
  if (!existsSync(LOG)) return NextResponse.json({ available: true, running: !!pid, run: null }, { headers: NO_CACHE })
  const text = readFileSync(LOG, 'utf8')
  const lines = text.split('\n').filter((l) => l.trim())
  const head = lines.find((l) => l.startsWith('UPDATE '))?.split(' ') // UPDATE <repo> <old> <new> <startedAt>
  const done = text.match(/__UPDATE_DONE__ (\d+)/)
  const phases = lines.filter((l) => /^=== .* ===$/.test(l))
  const failed = lines.find((l) => l.startsWith('FAILED: '))
  return NextResponse.json(
    {
      available: true,
      running: !!pid && !done,
      run: {
        repo: head?.[1] ?? null,
        from: head?.[2] ?? null,
        to: head?.[3] ?? null,
        startedAt: head?.[4] ?? null,
        endedAt: done ? statSync(LOG).mtime.toISOString() : null,
        exitCode: done ? Number(done[1]) : null,
        phase: phases.length ? phases[phases.length - 1].replace(/^=== | ===$/g, '') : null,
        failed: failed ? failed.slice('FAILED: '.length) : null,
        tail: lines.filter((l) => !l.startsWith('__UPDATE_DONE__')).slice(-14),
      },
    },
    { headers: NO_CACHE },
  )
}

export async function POST(req: NextRequest) {
  const url = new URL(req.url)
  const repo = url.searchParams.get('repo') ?? ''
  const sha = url.searchParams.get('sha') ?? ''
  if (!existsSync(SCRIPT)) {
    return NextResponse.json({ ok: false, error: 'craft/update.sh is missing on this machine: the deploy ships craft/.' }, { status: 409, headers: NO_CACHE })
  }
  if (!['figcraft', 'photocraft'].includes(repo) || !/^[0-9a-f]{7}$/.test(sha)) {
    return NextResponse.json({ ok: false, error: 'repo must be figcraft|photocraft, sha 7 hex digits' }, { status: 400, headers: NO_CACHE })
  }
  if (runningPid()) {
    return NextResponse.json({ ok: false, error: 'An update is already running.' }, { status: 409, headers: NO_CACHE })
  }
  const fd = openSync(LOG, 'w')
  try {
    const child = spawn('bash', [SCRIPT, repo, sha], {
      cwd: process.cwd(),
      detached: true,
      stdio: ['ignore', fd, fd],
      env: {
        ...process.env,
        // the address the update check opens: this install's own (behind LiteSpeed the request names itself 0.0.0.0)
        OSKAR_BASE: ownUrl(),
        // rustup's cargo, whatever PATH the server process started with
        // (the MacBook's rustup proxies live under Homebrew: craft/rust-toolchain.toml)
        PATH: [join(homedir(), '.cargo', 'bin'), '/opt/homebrew/opt/rustup/bin', process.env.PATH].filter(Boolean).join(':'),
        // the update check starts Chrome: on the hub it needs the two libraries in ~/lib (ops/hub-lib/README.md)
        LD_LIBRARY_PATH: [join(homedir(), 'lib'), process.env.LD_LIBRARY_PATH].filter(Boolean).join(':'),
        // the hub's account has 2 GB and 200 threads for everything: one compile job there (OSKAR_CARGO_JOBS=1)
        ...(process.env.OSKAR_CARGO_JOBS ? { CARGO_BUILD_JOBS: process.env.OSKAR_CARGO_JOBS } : {}),
      },
    })
    child.unref()
  } finally {
    closeSync(fd)
  }
  return NextResponse.json({ ok: true, repo, sha }, { status: 202, headers: NO_CACHE })
}
