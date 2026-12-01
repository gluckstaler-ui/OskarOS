# ops/hub-lib — two system libraries Chrome needs on awesome-ux.ch

The hub (Namecheap, CloudLinux EL8, CageFS) has no `at-spi2` packages, and a user account can't install
them. Every Chrome build puppeteer downloads (`~/.cache/puppeteer/chrome/…`) links against:

| file | soname (symlink in `~/lib`) | from |
|---|---|---|
| `libatk-bridge-2.0.so.0.0.0` | `libatk-bridge-2.0.so.0` | at-spi2-atk, EL8 x86-64 build of 27 Nov 2019 |
| `libatspi.so.0.0.1` | `libatspi.so.0` | at-spi2-core, EL8 x86-64 build of 28 Oct 2019 |

Until 1 Dec 2026 they existed only as a hand copy in `~/lib` (18 Jun 2026), undocumented: deleting them,
or a host change, would have stopped every Chrome without a trace. These are those exact files
(sha256 `1f35baf9…` and `5d78723b…`).

- `scripts/deploy-server.sh` puts them into `~/lib` when they are missing or different, sets the two
  symlinks, and runs `ops/hub-chrome-check.sh`: the Chrome puppeteer uses must find every library and
  start. If it doesn't, the deploy prints `CHROME …` in capitals (Oskar itself still deploys; only
  Scout's captures need Chrome).
- Chrome finds them through `LD_LIBRARY_PATH=$HOME/lib`, which `lib/capture-spawn.ts` sets for its
  worker and `lib/screenshot.ts` for Chrome.

What still runs Chrome on the hub (1 Dec 2026): Scout's captures and the Consular's rendered-HTML check of
prospects' websites (`scripts/capture-worker.cjs`), one at a time (`lib/chrome-lock.ts`). Oskar's own pages
measure themselves in the browser (`lib/canvas/measure-client.ts`) — no Chrome. When Scout stops using
Chrome, this folder, the deploy step and `~/.cache/puppeteer` go.
