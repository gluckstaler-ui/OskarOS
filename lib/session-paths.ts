import path from 'path'

/**
 * Where a request may point on disk.
 *
 * Every route that takes a session id or a file name from a request turns it
 * into a path under `public/`. On awesome-ux.ch most of those routes are open
 * (the login only covers /crm and /api/admin), so a request with
 * `sessionId: '..'` or `pageFilename: '../../.env.local'` would otherwise read,
 * overwrite or delete any file the server can reach (2026-11-29).
 *
 * The resolve* functions return the absolute path, or `null` when the request
 * names something outside its folder; routes answer `null` with a 400.
 * Library code that builds a session path calls `sessionDirOrThrow`, so a
 * route that skipped its own check still cannot leave `public/<session>/`.
 *
 * Paths are checked after `path.resolve`, so `a/../../x` is caught the same as
 * `../x`. Symlinks are not followed (no route creates them).
 */

function publicRoot(): string {
  return path.resolve(process.cwd(), 'public')
}

/** `public/<sessionId>` — null unless sessionId is one plain folder name
 *  (no `/`, no `\`, not `.` or `..`, not empty). */
export function resolveSessionDir(sessionId: unknown): string | null {
  if (typeof sessionId !== 'string') return null
  if (!sessionId || sessionId === '.' || sessionId === '..') return null
  if (/[\\/\0]/.test(sessionId)) return null
  return path.join(publicRoot(), sessionId)
}

/** `public/<sessionId>/<file>` — the file may sit in a subfolder
 *  (`Old_Vibes/vibe-11.html`, `Silke Lengler/Foo.dc.html`); null when it
 *  would land outside the session folder or on the folder itself. */
export function resolveSessionFile(sessionId: unknown, file: unknown): string | null {
  const dir = resolveSessionDir(sessionId)
  if (!dir) return null
  return inside(dir, file)
}

/** A Studio URL path `/<sessionId>/<file>` (the form MetaPanel and the old
 *  edit route send) → `public/<sessionId>/<file>`, or null. */
export function resolveSessionUrlFile(urlPath: unknown): string | null {
  if (typeof urlPath !== 'string') return null
  const rel = urlPath.replace(/^\/+/, '')
  const slash = rel.indexOf('/')
  if (slash < 1) return null
  return resolveSessionFile(rel.slice(0, slash), rel.slice(slash + 1))
}

/** A file anywhere under `public/` (`/uploads/x.jpg`, `/generated-images/y.png`,
 *  `/<session>/z.jpg`) — for routes that read an image the browser already
 *  shows. Null when it would leave `public/`. */
export function resolvePublicFile(urlPath: unknown): string | null {
  if (typeof urlPath !== 'string') return null
  return inside(publicRoot(), urlPath.replace(/^\/+/, ''))
}

/** For library code handed a session id by its caller. */
export function sessionDirOrThrow(sessionId: string): string {
  const dir = resolveSessionDir(sessionId)
  if (!dir) throw new Error(`Not a session folder name: ${JSON.stringify(sessionId)}`)
  return dir
}

/** `<root>/<rel>` for library code that is handed a folder and a name from
 *  the request (image-ops output names, composite sources) — null when the
 *  name would leave the folder. */
export function resolveInside(root: string, rel: unknown): string | null {
  return inside(path.resolve(root), rel)
}

function inside(root: string, rel: unknown): string | null {
  if (typeof rel !== 'string' || !rel || rel.includes('\0')) return null
  if (path.isAbsolute(rel)) return null
  const abs = path.resolve(root, rel)
  return abs.startsWith(root + path.sep) ? abs : null
}
