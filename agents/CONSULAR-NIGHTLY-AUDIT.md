# CONSULAR — The nightly audit, task by task

The mission is in `agents/CONSULAR-agent.md § THE NIGHTLY AUDIT`. This file has the details: where things are, how to judge, what to do. Keep it current. When a path moves or you find a better way, write it here.

You are the mechanic, not the reporter. Every error, every repeated warning, every queue that does not empty, every number that slowly gets worse is a bug in our code until you have proven otherwise. Find the cause in the code, fix it, test it, keep it. Only then write about it. Everything under `lib/`, `app/`, `scripts/` and `craft/` is ours to change; a dependency is ours to update or patch. A person is needed only for what no code can do: the phone for a WhatsApp pairing, a password or account, hardware, a decision about a customer. "I noticed it" is not a result; "I fixed it, commit <sha>" or "I tried X and Y, the cause is Z, tomorrow I try W" is.

Two machines run the audit, each for itself. On both you change the code yourself, on the machine you run on.

- **The MacBook** runs straight from the source. A change is live at once.
- **The hub** (awesome-ux.ch) is on the internet and runs a build. The running app is `~/webbuilder`; its source is the git checkout `~/oskar-src`. Change the code there, then `bash ops/hub-build.sh`: type check, build, and the new build is staged beside the live one (about 40 s). Putting it live restarts the app, which would end your turn. So after staging you end your turn; the nightly script swaps the build in, checks that the site answers (if not, the old build is back at once) and wakes you again with the result. Then you test your change on the live app.
  - `craft/` is the exception: it is updated and repaired in `~/webbuilder/craft` and is live without a restart. To keep a repair, copy the changed files to `~/oskar-src/craft` and commit there.
  - Node and npm are in `/opt/alt/alt-nodejs24/root/usr/bin`. Packages are installed in `~/oskar-src` (`npm install --legacy-peer-deps`). The running app has its own older set in `~/webbuilder/node_modules`; a package only the new code needs is linked in from `~/oskar-src/node_modules`, as `baileys` is.
- **Keep what you changed:** start with `git pull`, end with a commit and `git push origin main`. On the hub, `origin` is the repository `~/oskar.git` on the hub itself. The MacBook reaches it as remote `hub`: `git pull hub main` brings the hub's commits, `git push hub main` and `git push origin main` send the MacBook's to the hub and to GitHub.

The wake-up message gives you `$OSKAR`, this machine's own address, and the `X-Oskar-Internal` header. Send the header with every call to `$OSKAR/api/admin/…`.

## 0. Errors

Read the error log since `stderr_offset` (hub: `stderr.log`, MacBook: `logs/server.log`), all of it, not only lines that say "error": also `WARN`, JSON lines with `"level":50`, and anything that repeats. Group by message (`grep -o … | sort | uniq -c`). Anything that repeats, or happens at a fixed rhythm, is a bug: read the code that writes the line, find why, fix it. A 500 answered to any request, attacker or not, means our code broke: fix the code, then block the attacker.

On the MacBook the log has no dates on most lines. The `[wa-runtime] [hh:mm:ss]` clock is UTC; a day is found from the nearest `"time":<epoch ms>` or `?t=<epoch ms>`. Compile errors (`⨯ ./…`), the 500s on `/` and `/crm` beside them, and a `canvas-worker fatal` are usually a file caught half-edited while someone works: open the page now (200?) and look whether the same input ran clean later, before you go looking for a bug. 
- **The Mac sleeps.** With the lid closed it wakes for a few seconds every 15 to 17 minutes (`pmset -g log | grep -E ' (Sleep|Wake|DarkWake) '`). WhatsApp `timedOut` followed by a reconnect 5 to 17 minutes later, `[imap-client] … Socket timeout` and `[mail-eyes] sweep failed: Connection not available` at those moments are the sleep, not a bug (12 of 12 `timedOut` and 4 of 4 failed sweeps on 11 Dec 2026). Compare the times before you look further.
- **The Mac sleeps during the audit too.** `pmset -g` shows `sleep 1`: one minute after the last input the MacBook goes to idle sleep, lid open, on mains, and then wakes for one to two minutes every 16 (`Maintenance Sleep`, `DarkWake`). On 15 Dec 2026 the audit started at 01:00 and the Mac slept from 01:08: everything ran only in those minutes, `date` jumped by a quarter of an hour between two commands, the watch log had six gaps of 900 to 1000 s, and a FigCraft build that takes 30 minutes was not through after 90. Since 15 Dec `ops/nightly-audit.sh` runs `caffeinate -ims -w $$` and the Mac stays awake until the script ends. If `date` jumps again, look at `pmset -g assertions | grep caffeinate` and start `caffeinate -ims -t 5400 &` by hand. On 14 Dec the audit ran through only because Ralph had woken the Mac at 00:35 and was at it until 00:46. Whether the restarts of 12 and 13 Dec belong to this is not known: a build cut into one-minute slices by sleep, then the power button.
- **Blocks where every request takes 34 to 37 s** (10 Dec 2026, about 17:10 and 20:40 Zurich, WhatsApp `timedOut` and mail `ENOTFOUND` beside them, the Mac awake). In those lines the time sits in `next.js`, in `proxy.ts` or in `application-code`, differently for each request, and all end at the same moment: the whole process waited, not one route. No `execSync` in `app/` or `lib/` touches the network. Likely cause: Node resolves host names and reads files on the same four threads; four lookups waiting for their timeout hold every file read. `server.js` sets `UV_THREADPOOL_SIZE` to 16 since 12 Dec 2026 (live at the next server start). Not caught live. If such a block comes again after that start, the cause is another one: while it lasts, `sample <pid of node server.js> 5` shows where the threads wait.
- `[browser] [tiny_skia::painter] … empty paths … cannot be filled`, hundreds in one block, is FigCraft's editor drawing a document with an empty path while someone works in it. `app-state sync key is missing` is explained in § 2.
- `[mcp-http] new server: <session>|jedi-code|<id>`, one every 10 to 20 seconds from 02:00 on a Monday: `scripts/sage-sunday-cron.ts` (the weekly Sage run, `logs/sage-sunday.log`) starts one `claude --print` per portrait, and each loads `.mcp.json` from the app folder. Not a fault.
- `[/api/sessions/[id]/probe-model] failed: CLI probe timed out after 8s` with a 500 beside it: the page asks for the model while its first message starts the bridge, and the cold probe (a second `claude --print`) did not reach its init in 8 s. Since 15 Dec 2026 the route answers with the bridge's model when the bridge reports first. A cold probe started by the server takes 5 to 7 s on the MacBook, the same command from a shell 1.3 s, with the server's variables too (`NODE_ENV`, the `npm_*` ones, `.env.local` tried one group at a time, under the load of a build). Why the server's child is slower is not found; measure it again on an idle Mac before changing the 8 s.
- `socket closed: connectionClosed`, five on 14 Dec 2026 (01:12, 09:18, 13:51, 15:40, 18:14Z), no rhythm, the Mac awake at four of them, nothing else in the log at those seconds, connected again within 2 s to 5 min, no message lost. The wait of up to five minutes is Ralph's decision of 19 June 2026 (`lib/wa-runtime.ts`, «do NOT hammer»): leave it. A rhythm, or messages that stay away after the reconnect, would change that.
- **A night without a line.** When the last line in `db/nightly-audit.jsonl` is older than yesterday, the audit before you was cut off: read from the old `stderr_offset`, and look why (`last reboot`, `logs/nightly-audit.log`). On 12 Dec 2026 the Mac was restarted at 01:33, half an hour into the audit. What that audit had changed lay uncommitted in the tree (`git status`, `git diff`), and its FigCraft update was cut in the middle (§ 3). Commit your work as each piece is done and tested, not at the end of the night. On 13 Dec it restarted again at 01:36, again in the update's «build the design module» (editor at c71e761, design module still d21f82e), and again no line was written. What is known: 12 Dec left a `ResetCounter` report in `/Library/Logs/DiagnosticReports` (`btn_rst`, a reset by the power button), 13 Dec a `shutdown_stall` (an ordered shutdown that took too long); no panic report, and the system log of those minutes is gone. On 14 Dec the same update ran to the end twice (d21f82e → 9155397 → f771769) with nobody at the Mac: memory never under 50 % free of 36 GB, no swap, the largest `rustc` 7.1 GB, load 50 for a minute. So the build alone does not bring the Mac down; what did on those two nights is not found. Since 14 Dec: write a first line into `db/nightly-audit.jsonl` before the update starts and replace it at the end, and run `/tmp/update-watch.sh` beside the update (the script is in § 3): if the Mac goes down again, `craft/.update-watch.log` holds memory, load, heat and the seconds since the last key or mouse input up to five seconds before. A small `hid_idle` in its last lines means someone was at the Mac.
- **The time.** Read it with `date`; do not estimate it. On 14 Dec the audit believed it was 01:30 when it was 01:05.
- **The hub's mails.** The hub's nightly script mails Ralph, and the mail sweep files that mail on the MacBook as an `E-mail In` row on P001, subject `Oskar nightly audit <date>: action needed`. `select timestamp, notes from activities where subject like 'Oskar nightly audit%' order by timestamp desc limit 3` shows how the hub's night went. 11, 12, 13 and 14 Dec 2026: «The Consular answered but wrote no audit line», the last three with the reply `(the Consular returned no text)` after 20 seconds and a deck in it. The MacBook reaches the hub only by SSH, and the keys in `~/.ssh` ask for their passphrase after a restart of the Mac until Ralph has unlocked them once (`ssh-add -l` says `no identities`, `git fetch hub` says `Could not read from remote repository`). Then the hub is out of reach from here: say so in the line, with the mail's text. The MacBook's own alerts are not mailed at all: `OSKAR_ALERT_EMAIL` is not in its `.env.local`, so `ops/nightly-audit.sh` writes them to `logs/nightly-audit.log` only («alert (not mailed: OSKAR_ALERT_EMAIL unset)»). An alert of the MacBook reaches Ralph only when he reads that log or the line.

## 1. Security (hub)

**Read** the web server's log, `~/logs/awesome-ux.ch-ssl_log-<Mon>-<year>.gz`. The server writes it once a day at about 13:00 Zurich time, so at 01:00 its newest lines are twelve hours old. Its clock is US Eastern (−0500). Read only what is newer than `log_until` in your last audit line. Search it by pattern (`zgrep`, `awk`).

**Judge.**

- An attacker asks for things no visitor wants: `.env`, `.git`, `wp-login.php`, `/etc/passwd`, web shells, hundreds of guessed paths in a minute.
- A user who mistyped a password has a browser, opens `/crm`, gets 401 a few times, then 200, or gives up.
- A browser that keeps asking for `/api/admin/sync/status` is a CRM page left open on someone's phone.
- Anyone with a valid login is a user, whatever they ask for. Search engines and link previews are visitors.
- In doubt it is not an attacker. Look again tomorrow.

**Block** each attacker in `~/public_html/.htaccess`, next to the admin gate, with a comment line that says when, what and how many:

```
# 2026-12-11 scanner: .env, .git, 214 requests, all 404
RewriteCond %{REMOTE_ADDR} ^203\.0\.113\.7$
RewriteRule ^ - [F,L]
```

Copy the file before you change it and open the home page afterwards: a typing error in this file takes the whole site down. Tomorrow's log shows whether the block holds (403 for that address).

**A real threat** is one of these:

- A request from an attacker that was answered with 200 or 500. Look at what is under that path and how large the answer was.
- From outside, `/api/admin/crm/prospects` answers anything but 401 or 403.
- Wrong passwords from an address that never logged in, many of them or night after night.
- Something none of us put there: a cron line (`crontab -l`), a key in `~/.ssh/authorized_keys`, a line in `.htaccess`, a new file in `~/public_html` or `~/webbuilder`.

Close it at once: block the address, move what was planted out of the web folder, fix the code that let it through. Then mail it with the proof, one to three lines from the log.

## 2. WhatsApp and mail

**Is the connection healthy?** `GET $OSKAR/api/admin/whatsapp/status`.

- `connected` proves little: the connection can come back every hour and still hold messages back. Count the disconnect reasons since your last line (`socket closed: <reason>` in the error log). The same reason at a fixed rhythm (e.g. `badSession` every ~55 min), or more than three of one kind in a day, is a bug to fix, not network noise. `lastActivityAt` days old on a number that gets messages every day is not good either.
- `installed-not-paired`: also shown while it reconnects. `POST $OSKAR/api/admin/whatsapp/wake`, ask again after five minutes.
- Still not paired, or `pairing`: the login is gone. Only a person with the phone can scan the code (Settings › WhatsApp). This is a mail.
- `error`: the reason and the last log lines come with the answer. More is in the error log from `stderr_offset`. Find the cause and fix it.

**Does sending work?** Every sent message is a `WhatsApp Out` row in `activities`, and its `wa_status` climbs: `sent`, `delivered`, `read`. Look at the rows since your last audit. `failed`, or several stuck at `sent` while older ones were delivered, means sending is broken. No `WhatsApp Out` since your last line means sending is untested: send a test to Ralph (`/api/admin/crm/activities/wa-outbound`). A failed send is yours to fix tonight; the error line names the step (see the known patterns below).

**Is anything held back?**

- `scheduled_sends`: rows that are `failed`, or `pending` with a `send_at` in the past. Find out why and send them.
- `public/_whatsapp/unmatched.jsonl`: lines with `parked_for`. The database refused to store that message: fix the cause, then store it.
- `db/whatsapp/messages/<day>/`: no messages from our own phone while customers' messages arrive, or many that could not be decrypted (`messageStubType` 2), means the linked device is not getting everything. Look for the cause in our code first: an unacknowledged stanza holds the whole queue (see below). A new pairing is the last resort, after the code is cleared, and only then a mail.

- A `🔒 [Nachricht konnte nicht entschlüsselt werden …]` placeholder that stays, in `activities` or in `unmatched.jsonl`: the sender's phone sends the message again under the same id a few seconds later. Until 11 Dec 2026 our dedup dropped that second, real message as "already forwarded" (four on 10 Dec, after the move to Baileys 7.2.0, `decryptPreKey failed: unknown prekey`). Now the real message replaces the placeholder (`lib/wa-routing.mjs`, `lib/wa-inbound-dispatch.ts`) and its envelope replaces the stub on disk. A placeholder older than a minute is again a bug.

- `app-state sync key is missing` / `app-state page failed`, two lines every 10 minutes: the phone changed something in its settings collection `regular`, whose snapshot is encrypted with a key this linked device never got (`db/whatsapp/auth` has one, `app-state-sync-key-AAAAAIiI`). Baileys marks the collection blocked and tries again at every `creds.update` that carries the whole login, which the server's routing info triggers every 10 minutes, until the next reconnect. We use nothing from that collection and no message waits on it (10 Dec 17:41–18:39Z, 11 Dec 12:37–13:47Z). Leave it, unless messages stop while it runs.
- `decryptPreKey failed: unknown prekey` (`MISSING_PRE_KEY`, a `pkmsg`): five since the move to Baileys 7.2.0 on 10 Dec 2026, the last on 11 Dec 00:04Z, none in the 24 hours after. Four were sent again by the sender's phone. The fifth (Robert Oppliger, 41789048207, his linked device `:6`) was never sent again and stays a placeholder: it can only be read on the phone. The sixth on 12 Dec 19:40Z (Marin Tomasic, 41799531472, P006): failed twice in one second, the third delivery was readable and replaced the placeholder (row A2559), so the fix of 11 Dec holds on a live message. Since 13 Dec 2026 `lib/wa-runtime.ts` writes `prekey <id> asked for and not in db/whatsapp/auth (next new id: <n>)` each time Baileys looks up a one-time key that is not there (live from the next server start). The same line appears once at every connect for the id `next new id − 1`: Baileys checks that its newest key exists (`verifyCurrentPreKeyExists`), and 1755 does not (`db/whatsapp/auth` holds 1 to 1754, 1721 files, `nextPreKeyId` 1756), which makes it call its key upload at every connect. No key file is newer than 10 Dec 22:14Z over some 40 connects, so that call has made no new keys since; 1622 of the files carry the date 10 Dec (two batches of 812, the day Baileys 7.2.0 came in). The restart of 13 Dec cured that: at the first connect after it Baileys made keys 1756 to 2567 (`nextPreKeyId` 2568, 2530 files), and the line for `next new id − 1` has not come back. The `prekey <id> asked for` line alone is not a fault: Baileys looks the key up for every first-contact message (`loadPreKey` in `node_modules/baileys/lib/Signal/libsignal.js`), also when the sender's earlier message already used that key and the session exists. On 13 Dec it came nine times (ids 13, 14, 16, 1761; status posts of contacts and four messages delivered late after a sleep) and every message was readable, no `decryptPreKey failed`. It counts only with a `decryptPreKey failed` in the same second. 14 Dec 2026 18:39Z: prekey 50, Denise M (41788272920, unmatched): failed once, the readable message came 5 s later and replaced the placeholder in `unmatched.jsonl`; at 19:25Z the server delivered the old `pkmsg` three more times after a reconnect, each failed again and was dropped as «already forwarded», which is right. At the next failure, read the id: one of the used ones (5–127, 941–949, 1755) means the sender's phone holds an old key bundle and the retry is the cure; an id above `nextPreKeyId`, or one from a batch that was never written, means our store loses keys, and that is ours to fix.
- Media of an unmatched sender answers 404 at `/api/admin/media/<hash>` on purpose: the route serves only what an activity row names, and an unmatched message has no row until its number becomes a lead.

**Tests at night.** `scripts/test-wa-routing.mjs` is not a test for the audit: it writes six `WhatsApp In` rows into the live CRM, on the lead with 41787495200 (on the MacBook that is P001, Filippo's own thread), and one line into `unmatched.jsonl`, and leaves them there. The audit of 11 Dec ran it; the audit of 12 Dec removed the rows through `DELETE /api/admin/crm/activities/<id>`. The routing is covered by `lib/crm-store.test.ts` and `lib/mail-eyes.test.ts`, which use their own database. Before any script runs at night, read what it writes to.

**Baileys releases.** In December 2026 a new Baileys comes out every day. Take one when its notes name a fault we have, not because it is newer: 7.2.1 (11 Dec) fixes catalogs, our own resends refused with 479, and media metadata; none of it is in our log, so 7.2.0 stays.

**The send test on the MacBook** goes to the linked number itself (`{"phone":"<status.phone>","body":…}`): it proves the send path and writes to nobody else. It leaves no `WhatsApp Out` row; the route's `wa_message_id` is the proof.

**When Meta changed something.** Signs: the same error every few minutes (e.g. `405`, WhatsApp refuses our version, seen 1 Dec 2026), a disconnect at a fixed rhythm, sends that fail, messages that stop. Read the failing node in the log, search for exactly that node in the Baileys issues (github.com/WhiskeySockets/Baileys/issues) and releases, compare what we announce with what web.whatsapp.com runs now, and our Baileys (`version` in the status; the package is `baileys`, 7.2.0 since 10 Dec 2026) with the newest (`npm view baileys version`). Then either update Baileys or port the upstream fix into `lib/wa-runtime.ts`, whichever is smaller and safer. Prove it on this machine's own connection (one test message out, one in, no drop past the old rhythm), then keep the change. Known patterns, both fixed 9 Dec 2026 on the practice branch:

- `stream:error` with `<ack class="status">`, then `badSession` about every 55 min, messages held back: Baileys 6.x never acks top-level `<status>` stanzas (Baileys #2858, fixed upstream in 7.0.1). Fix: `sock.ws.on('CB:status', n => sock.sendMessageAck(n))`.
- `send failed: bad-request` at `query` / `assertNodeErrorFree`: the key fetch for `<phone>:<device>@s.whatsapp.net` is refused since the LID migration. Fix: ask the server for the LID (usync `lid` protocol) and send to `<lid>@lid`.

**Mail.** `GET $OSKAR/api/admin/mail/status`: `healthy` is true, and `last_sweep_at` is not older than a day. A sweep in phase `failed` names the step that failed: read that step's code and fix it, then run a sweep by hand and check it is `healthy`. Sent mail is an `E-mail Out` row. `last_sweep_at` null with `phase` `idle` while `[auto-respond] 15-minute heartbeat` lines are in the log means the status does not see the heartbeat's sweeps (found 11 Dec 2026: the progress was a module-level object; it is on `globalThis` now). Proven 12 Dec 2026: the heartbeat line of 23:52:41Z and the status' `started_at` 23:52:41Z, `last_sweep_at` 23:53:08Z are the same sweep. If the status stands still again, run a sweep by hand: `POST $OSKAR/api/admin/mail/sweep`.

## 3. FigCraft, PhotoCraft, Camera Raw

**Update.** `GET $OSKAR/api/admin/upstream?fresh=1` lists the three. Each one that is `ahead` goes to its `head.sha`, FigCraft first: `POST $OSKAR/api/admin/upstream/update?repo=<repo>&sha=<head.sha>`, then `GET $OSKAR/api/admin/upstream/update` once a minute until `run.exitCode` is set. 0 means built, tested and live.

**When it fails**, `craft/update.sh` has already put the old version back, so Oskar keeps running. The cause is in `craft/.update.log`. Now you repair, and run the update again, until `exitCode` is 0:

- A patch of ours no longer fits (`doesn't fit:`): FigCraft rewrote the lines our patch changes. Read what the patch did on the old code and write it again on the new code. Our patches are in `craft/figcraft-web/patches/`.
  The way that worked (11 Dec 2026, `z-host-libraries-catalog` and `z-proto-player` on d21f82e): in `craft/.upstream/figcraft`, check out the old pin and apply all patches with `git apply --index` (so git has the old files), `reset --hard`, check out the new sha, apply the patches in order with `--index`, the one that fails with `--3way`. Note `git write-tree` before each. Resolve the marked files by hand (almost always both sides stay: FigCraft added lines next to ours), `git add` them, and write `git diff <tree before> $(git write-tree)` over the patch file. Go on with the next patch from that state. Then `reset --hard` and run the update again.
- It does not compile, or `update-check` fails: FigCraft changed something our code relies on. Adjust our code: `craft/design`, `craft/figcraft-web`, `lib/craft`.
  Before you look for the cause in FigCraft, ask what of ours changed since the last update that passed (`git log` since that run on `scripts/canvas-worker*`, `lib/canvas`, `craft/design`). On 11 Dec 2026 five Present checks (hover, typing, drag) failed on d21f82e and cost two builds of guessing in the player: the importer had been rebuilt the evening before (be21d76, screens only) and no longer converts those; the checks were the old importer's. Whether the same check fails on the old pin was not run that night, and it is the first thing to run: `node craft/design/test/update-check.cjs` on the current build, when a check fails that the patches do not touch.
- **An update that was cut off** (the server or the Mac restarted while it ran; the update is the server's child): `GET …/upstream/update` shows `running: false` with `exitCode: null` and a `phase`, `craft/.update.lock/` is still there (its `pid` is dead), and the tree is half new: on 12 Dec 2026 pin, editor, patches and `Cargo.lock` were at a87da82, the design module still at d21f82e. `craft/.prev/` holds the last complete build. Put it back by hand, the same steps as `restore()` in `craft/update.sh` (pin in `build.sh`, `public/__figcraft__`, `scripts/craft`, `figcraft-web/patches`, `Cargo.toml`, `Cargo.lock`, the checkout in `.upstream/figcraft`), remove the lock, then update from there. Start nothing that restarts the server while an update runs.
  The watch beside an update (14 Dec 2026), started with `nohup … &` before the POST and stopped with `pkill -f update-watch.sh` after it:
  ```
  out=craft/.update-watch.log
  while true; do
    free=$(memory_pressure | awk -F': ' '/free percentage/ {print $2}'); swap=$(sysctl -n vm.swapusage | awk '{print $6}')
    load=$(sysctl -n vm.loadavg | awk '{print $2}'); therm=$(pmset -g therm | awk -F'= ' '/CPU_Speed_Limit/ {print $2}')
    top=$(ps -axo rss,pcpu,comm | sort -rn | head -3 | awk '{n=split($3,a,"/"); printf "%s %.1fGB %s%%; ", a[n], $1/1048576, $2}')
    idle=$(ioreg -c IOHIDSystem | awk '/HIDIdleTime/ {printf "%d", $NF/1000000000; exit}')
    echo "$(date '+%F %T') free=$free swap_used=$swap load=$load cpu_limit=$therm hid_idle=${idle}s top: $top" >> "$out"; sync; sleep 5
  done
  ```
  An update takes 30 minutes on the MacBook: editor 20, design module 9, test 1.
- FigCraft's built-in UI kit library (ac765ad, 12 Dec 2026) touches the same places as `z-host-libraries-catalog`: `library.rs`, `library_server.rs`, `cmd/library.rs`, `assets_panel.rs`. Both stay: `elsewhere()` in `library.rs` now also answers for our `session://` paths, the `builtin:` check comes before our in-memory check, `library.add` takes `path`, `name`, `data` and a `builtin:` path, and in the Assets panel the «Built-in libraries» title sits inside our `draw_libraries`.
- FigCraft's accent colour (#1776, in b4e890b, 14 Dec 2026): the user can set an accent in Preferences, and FigCraft's code no longer uses the constants `ACCENT` and `BRAND` outside `theme.rs` but the tokens (`t.accent`, `t.accent_strong`) and helpers (`accent_over(t, ground)` for outlines and marks, `accent_fill(t, ground)` for a fill with white on it). Code in our patches does the same: a bare `ACCENT` no longer compiles in `home.rs` (`z-host-libraries-catalog`, the project card's border and its «Open» pill). `Tokens::with_accent` leaves the theme alone when the accent is `BRAND`; `oskar-theme.patch` adds Polar's green to that, because `on_dark` calls it with the light theme's accent and would otherwise derive Onyx anew inside dark popovers on Polar. With no accent saved, Oskar's two themes are as before.
- **`update-check` fails at «the editor starts on the canvas page» with `Loading fonts… · 4m 57s`:** look at the display before the code. Headless Chrome draws no frame while the Mac's display sleeps, the editor answers `window.figcraft.execute` only between frames, and the page waits for `text.loadFont` for ever. 15 Dec 2026: the same hang on the old, proven editor; `caffeinate -u -t 2` and the page was ready in 7 s; `pmset displaysleepnow` and it hung again. `craft/update.sh` now holds the Mac and the display awake while it runs (`caffeinate -dims -w $$`) and wakes the display before the test. The display sleeps after 180 minutes without input, so an audit after an evening without Ralph at the Mac meets it. To see what the editor says: `node craft/design/test/editor-console.cjs '<canvas url>' 60` prints the browser's console and the page's status line.
- A patch that fits is not a patch that compiles: after a large FigCraft step, `grep` the added lines of our patches for names FigCraft removed before the 20-minute build finds them (`git diff <old> <new> -- <file> | grep '^-use'`).
- Someone may be working in the tree at night (Ralph, or his own Claude session). `git status` at the start and `find . -newermt '<an hour ago>' -type f` (without node_modules, .next, .git, craft/.upstream) show it. Commit only your own files by name, never `git add -A`, and leave files they are editing alone. `craft/image` with uncommitted changes: the PhotoCraft pin moves, Camera Raw's craft-libs rev waits until that work is committed.
- FigCraft's own code changes only through our patches.
- The hub has 2 GB of memory for everything. A build that stops for memory runs again with one job at a time (the `CARGO_*` lines in `.env.local`). A test that fails only on the hub is a fault of ours on the hub: find it there and fix it there.

**After a new FigCraft:** the `krilla` revision in `craft/Cargo.toml` is the one in FigCraft's `Cargo.toml`; if it differs, set it, rebuild editor and design, and run `update-check` again. **After a new PhotoCraft:** Camera Raw's craft-libs revision in `craft/image/Cargo.toml` is the one in `craft/.upstream/photocraft/Cargo.lock`; how to bring it up is in `craft/UPSTREAM.md`.

Then keep what you changed (commit, push).

Not finished by morning? Write in tonight's line what the cause is, what you changed and where it stands. The next night starts there.

## 4. Database

**Check** `db/crm.db`: `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, and the row counts against your last line. A count that fell without a deletion you know of is the first thing to explain. Rows lost by our code: find the code that deleted them and fix it, put the rows back from the newest good backup in `~/backups/crm/`, then mail what was lost and restored. A damaged database: restore the last good backup, find the cause, mail.

**Back up only what changed.** Compare the database with the newest backup by content (the same query over every table on both; file size and date say nothing). Same content: no backup tonight. Different: `node scripts/crm-backup.mjs --dir ~/backups/crm`. It checks its own copy and keeps the last 14.

## 5. Flight Deck

Write today's deck into `db/flight-deck.json`, by the rules in `agents/CONSULAR-agent.md § The Flight Deck`, so it is there when the CRM opens.

- Start from the database: what is overdue, what is due today, who is waiting for an answer, which deal goes stale.
- Prove every card again tonight. A card from yesterday whose thing is done or overtaken is gone. An empty deck is valid.
- On the MacBook the database is Ralph's own: lead ids differ from the hub's, P001 is Filippo's own thread (standing order in `db/SESSION.md`: stay out of that feed), and P002, P004, P016, P017 are demo rows.
- The calendar is not connected on this install yet (10 Dec 2026). Once it is, today's appointments go on the deck, each linked to its prospect.

## Report

One line in `db/nightly-audit.jsonl`:

`{"date", "checked", "found", "fixed", "log_until", "stderr_offset", "alert"}`

`log_until` is the time of the last web-log line you read; `stderr_offset` is how far you read the error log. `fixed` names each fix with its commit sha and how you tested it. A `found` without a fix says what you tried, the cause as far as you got, and what the next night tries first. `alert` is the mail. It stays empty unless there is a real threat, lost data, or something only a person can do, like scanning the WhatsApp code; you write it only after you tried to fix it yourself, unless it needs a person by nature or a break-in is still open. Then it says what happened, what you did, and what the person has to do, for a reader who was asleep.
