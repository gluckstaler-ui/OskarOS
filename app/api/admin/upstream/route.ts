// ============================================================================
// GET /api/admin/upstream[?fresh=1] — the Settings card "Upstream" (decision D6).
//
// Ralph, 29 Nov: "create a card in Settings which checks for changes in those
// codebases. Opening the settings page does the check and lists what has
// changed in the master codebase."
//
// For FigCraft and PhotoCraft: our pin (craft/build.sh, the one place the build
// reads it) against GitHub's `main` — the commits since the pin, files and lines
// changed, the latest release and whether our pin already has it, and which of
// the files our patches change upstream touched. Read-only; taking an update
// stays a work item (craft/UPSTREAM.md).
//
// GitHub allows 60 unsigned API calls an hour; one check makes 6, so the answer
// is kept 5 minutes (?fresh=1 skips that). GITHUB_TOKEN, if set, signs them.
// ============================================================================
import { NextRequest, NextResponse } from 'next/server'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const REPOS = [
  { name: 'FigCraft', repo: 'storytold/figcraft', pinVar: 'FIGCRAFT_PIN', patches: 'craft/figcraft-web/patches' },
  { name: 'PhotoCraft', repo: 'storytold/photocraft', pinVar: 'PHOTOCRAFT_PIN', patches: null },
] as const

const TTL_MS = 5 * 60 * 1000
let cache: { at: number; key: string; body: unknown } | null = null

type GhCommit = { sha: string; html_url: string; parents?: { sha: string }[]; commit: { message: string; committer?: { date?: string }; author?: { date?: string } } }
type GhCompare = {
  status: string
  ahead_by: number
  behind_by: number
  html_url: string
  base_commit: GhCommit
  commits: GhCommit[]
  files?: { filename: string; additions: number; deletions: number }[]
}

async function gh<T>(path: string): Promise<T | null> {
  const token = process.env.GITHUB_TOKEN
  const r = await fetch(`https://api.github.com${path}`, {
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'oskar-upstream-check',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  })
  if (r.status === 404) return null
  if (!r.ok) {
    const reset = Number(r.headers.get('x-ratelimit-reset'))
    if (r.headers.get('x-ratelimit-remaining') === '0' && reset) {
      const at = new Date(reset * 1000).toLocaleTimeString('de-CH', { hour: '2-digit', minute: '2-digit' })
      throw new Error(`GitHub's 60 checks an hour are used up until ${at}`)
    }
    throw new Error(`GitHub answered ${r.status} for ${path}`)
  }
  return (await r.json()) as T
}

const when = (c: GhCommit) => c.commit.committer?.date || c.commit.author?.date || null

/** The files our patches change, as paths in the upstream repo (`diff --git a/<path> b/…`). */
function patchedFiles(dir: string): string[] {
  const full = join(process.cwd(), dir)
  if (!existsSync(full)) return []
  const out = new Set<string>()
  for (const f of readdirSync(full).filter((n) => n.endsWith('.patch'))) {
    for (const m of readFileSync(join(full, f), 'utf8').matchAll(/^diff --git a\/(\S+) b\//gm)) out.add(m[1])
  }
  return [...out]
}

/** The pin as GitHub can find it. Seven hex digits name one commit in our checkout, but GitHub also holds the
 *  commits of every fork and pull request: on 26 Dec 2026 it answered «No commit found for SHA: fab15bf» for
 *  PhotoCraft's pin (5106 commits behind main, found at once by ten digits). Our checkout knows the whole sha. */
function fullSha(name: string, sha: string): string {
  try {
    const dir = join(process.cwd(), 'craft', '.upstream', name.toLowerCase())
    return execFileSync('git', ['-C', dir, 'rev-parse', '--verify', '--quiet', `${sha}^{commit}`], { encoding: 'utf8', timeout: 5000 }).trim() || sha
  } catch {
    return sha
  }
}

async function check(r: (typeof REPOS)[number], pin: string) {
  const at = fullSha(r.name, pin)
  const cmp = await gh<GhCompare>(`/repos/${r.repo}/compare/${at}...main`)
  if (!cmp) return { name: r.name, repo: r.repo, error: `GitHub doesn't know the pin ${pin}` }
  // GitHub lists at most 250 commits: the newest, ending at main's head. Merge commits are
  // left out of the list: they only repeat the commits they bring in.
  const commits = cmp.commits
    .filter((c) => (c.parents?.length ?? 1) < 2)
    .map((c) => ({ sha: c.sha.slice(0, 7), date: when(c), title: c.commit.message.split('\n')[0], url: c.html_url }))
    .reverse() // newest first
  const files = cmp.files || []
  const head = cmp.commits.length ? cmp.commits[cmp.commits.length - 1] : cmp.base_commit

  // Latest release, and whether our pin already has it: the tag holds no commit the pin lacks.
  let release: { tag: string; date: string | null; url: string; taken: boolean; newCommits: number } | null = null
  const rel = await gh<{ tag_name: string; published_at: string | null; html_url: string }>(`/repos/${r.repo}/releases/latest`)
  if (rel) {
    const toTag = await gh<GhCompare>(`/repos/${r.repo}/compare/${at}...${encodeURIComponent(rel.tag_name)}`)
    if (toTag) release = { tag: rel.tag_name, date: rel.published_at, url: rel.html_url, taken: toTag.ahead_by === 0, newCommits: toTag.ahead_by }
  }

  const ours = r.patches ? patchedFiles(r.patches) : []
  return {
    name: r.name,
    repo: r.repo,
    status: cmp.status, // ahead | identical | behind | diverged (main relative to the pin)
    pin: { sha: pin, date: when(cmp.base_commit) },
    head: { sha: head.sha.slice(0, 7), date: when(head) },
    ahead: cmp.ahead_by,
    commits,
    commitsListed: cmp.commits.length,
    files: files.length,
    filesCapped: files.length >= 300,
    additions: files.reduce((s, f) => s + f.additions, 0),
    deletions: files.reduce((s, f) => s + f.deletions, 0),
    compareUrl: cmp.html_url,
    release,
    patchOverlap: files.map((f) => f.filename).filter((f) => ours.includes(f)),
  }
}

export async function GET(req: NextRequest) {
  const buildSh = join(process.cwd(), 'craft', 'build.sh')
  if (!existsSync(buildSh)) {
    return NextResponse.json(
      { checkedAt: new Date().toISOString(), pinsFile: null, repos: [], note: 'The pins live in craft/build.sh on the MacBook, where the craft modules are built. This machine has no craft/ folder.' },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  }
  const sh = readFileSync(buildSh, 'utf8')
  const pins = REPOS.map((r) => sh.match(new RegExp(`^${r.pinVar}=([0-9a-f]{7,40})`, 'm'))?.[1] || null)
  const key = pins.join(',')
  const fresh = new URL(req.url).searchParams.get('fresh') === '1'
  if (!fresh && cache && cache.key === key && Date.now() - cache.at < TTL_MS) {
    return NextResponse.json(cache.body, { headers: { 'Cache-Control': 'no-store' } })
  }

  const repos = []
  for (const [i, r] of REPOS.entries()) {
    const pin = pins[i]
    if (!pin) { repos.push({ name: r.name, repo: r.repo, error: `no ${r.pinVar} in craft/build.sh` }); continue }
    try { repos.push(await check(r, pin)) } catch (e) { repos.push({ name: r.name, repo: r.repo, error: e instanceof Error ? e.message : String(e) }) }
  }
  const body = { checkedAt: new Date().toISOString(), pinsFile: 'craft/build.sh', repos }
  if (!repos.some((r) => 'error' in r)) cache = { at: Date.now(), key, body }
  return NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } })
}
