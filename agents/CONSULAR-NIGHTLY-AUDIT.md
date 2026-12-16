# CONSULAR — The nightly audit, task by task

The mission is in `agents/CONSULAR-agent.md § THE NIGHTLY AUDIT`. This file has the details: where things are, how to judge, what to do. Keep it current. When a path moves or you find a better way, write it here.

You are the mechanic, not the reporter. Every error, every repeated warning, every queue that does not empty, every number that slowly gets worse is a bug in our code until you have proven otherwise. Find the cause in the code, fix it, test it, keep it. Only then write about it. Everything under `lib/`, `app/`, `scripts/` and `craft/` is ours to change; a dependency is ours to update or patch. A person is needed only for what no code can do: the phone for a WhatsApp pairing, a password or account, hardware, a decision about a customer. "I noticed it" is not a result; "I fixed it, commit <sha>" or "I tried X and Y, the cause is Z, tomorrow I try W" is.

Two machines run the audit, each for itself. On both you change the code yourself, on the machine you run on.

- **The MacBook** runs straight from the source. A change is live at once.
- **The hub** (awesome-ux.ch) is on the internet and runs a build. The running app is `~/webbuilder`; its source is the git checkout `~/oskar-src`. Change the code there, then `bash ops/hub-build.sh`: type check, build, and the new build is staged beside the live one (about 40 s). Putting it live restarts the app, which would end your turn. So after staging you end your turn; the nightly script swaps the build in, checks that the site answers (if not, the old build is back at once) and wakes you again with the result. Then you test your change on the live app.
  - `craft/` is the exception: it is updated and repaired in `~/webbuilder/craft` and is live without a restart. To keep a repair, copy the changed files to `~/oskar-src/craft` and commit there.
  - Node and npm are in `/opt/alt/alt-nodejs24/root/usr/bin`. Packages are installed in `~/oskar-src` (`npm install --legacy-peer-deps`). The running app has its own older set in `~/webbuilder/node_modules`; a package only the new code needs is linked in from `~/oskar-src/node_modules`, as `baileys` is.
- **Keep what you changed:** start with `git pull`, end with a commit and `git push origin main`. On the hub, `origin` is the repository `~/oskar.git` on the hub itself. The MacBook reaches it as remote `hub`: `git pull hub main` brings the hub's commits, `git push hub main` and `git push origin main` send the MacBook's to the hub and to GitHub.

The wake-up message gives you `$OSKAR`, this machine's own address, and the `X-Oskar-Internal` header. Send the header with every call to `$OSKAR/api/admin/…`. On the hub Oskar's own login gate is on since 16 Dec 2026 (`OSKAR_AUTH_SECRET` + `OSKAR_AUTH_HTPASSWD` in `.env.local`): the header is then the signed token, a plain word like `nightly-audit` answers 401. A script of ours that calls `/api/admin/…` computes the token the way `ops/nightly-audit.sh` does.

## 0. Errors

Read the error log since `stderr_offset` (hub: `stderr.log`, MacBook: `logs/server.log`), all of it, not only lines that say "error": also `WARN`, JSON lines with `"level":50`, and anything that repeats. Group by message (`grep -o … | sort | uniq -c`). Anything that repeats, or happens at a fixed rhythm, is a bug: read the code that writes the line, find why, fix it. A 500 answered to any request, attacker or not, means our code broke: fix the code, then block the attacker.

On the MacBook the log has no dates on most lines. The `[wa-runtime] [hh:mm:ss]` clock is UTC; a day is found from the nearest `"time":<epoch ms>` or `?t=<epoch ms>`. Compile errors (`⨯ ./…`), the 500s on `/` and `/crm` beside them, and a `canvas-worker fatal` are usually a file caught half-edited while someone works: open the page now (200?) and look whether the same input ran clean later, before you go looking for a bug. Open (10 Dec 2026, about 17:10 and 20:40 Zurich): blocks where every request took 34 s, with WhatsApp `timedOut` and mail `ENOTFOUND` beside them. The network was gone, the Mac did not sleep (`pmset -g log`); what in our code makes local requests wait on the network is not found yet.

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

**The send test on the MacBook** goes to the linked number itself (`{"phone":"<status.phone>","body":…}`): it proves the send path and writes to nobody else. It leaves no `WhatsApp Out` row; the route's `wa_message_id` is the proof.

**When Meta changed something.** Signs: the same error every few minutes (e.g. `405`, WhatsApp refuses our version, seen 1 Dec 2026), a disconnect at a fixed rhythm, sends that fail, messages that stop. Read the failing node in the log, search for exactly that node in the Baileys issues (github.com/WhiskeySockets/Baileys/issues) and releases, compare what we announce with what web.whatsapp.com runs now, and our Baileys (`version` in the status; the package is `baileys`, 7.2.0 since 10 Dec 2026) with the newest (`npm view baileys version`). Then either update Baileys or port the upstream fix into `lib/wa-runtime.ts`, whichever is smaller and safer. Prove it on this machine's own connection (one test message out, one in, no drop past the old rhythm), then keep the change. Known patterns, both fixed 9 Dec 2026 on the practice branch:

- `stream:error` with `<ack class="status">`, then `badSession` about every 55 min, messages held back: Baileys 6.x never acks top-level `<status>` stanzas (Baileys #2858, fixed upstream in 7.0.1). Fix: `sock.ws.on('CB:status', n => sock.sendMessageAck(n))`.
- `send failed: bad-request` at `query` / `assertNodeErrorFree`: the key fetch for `<phone>:<device>@s.whatsapp.net` is refused since the LID migration. Fix: ask the server for the LID (usync `lid` protocol) and send to `<lid>@lid`.

**Mail.** `GET $OSKAR/api/admin/mail/status`: `healthy` is true, and `last_sweep_at` is not older than a day. A sweep in phase `failed` names the step that failed: read that step's code and fix it, then run a sweep by hand and check it is `healthy`. Sent mail is an `E-mail Out` row. `last_sweep_at` null with `phase` `idle` while `[auto-respond] 15-minute heartbeat` lines are in the log means the status does not see the heartbeat's sweeps (found 11 Dec 2026: the progress was a module-level object; it is on `globalThis` now, which the heartbeat picks up at the next server start). Until it does, judge by the log (`[mail-eyes] sweep failed`) and by a sweep run by hand: `POST $OSKAR/api/admin/mail/sweep`.

## 3. FigCraft, PhotoCraft, Camera Raw

**Update.** `GET $OSKAR/api/admin/upstream?fresh=1` lists the three. Each one that is `ahead` goes to its `head.sha`, FigCraft first: `POST $OSKAR/api/admin/upstream/update?repo=<repo>&sha=<head.sha>`, then `GET $OSKAR/api/admin/upstream/update` once a minute until `run.exitCode` is set. 0 means built, tested and live.

**When it fails**, `craft/update.sh` has already put the old version back, so Oskar keeps running. The cause is in `craft/.update.log`. Now you repair, and run the update again, until `exitCode` is 0:

- A patch of ours no longer fits (`doesn't fit:`): FigCraft rewrote the lines our patch changes. Read what the patch did on the old code and write it again on the new code. Our patches are in `craft/figcraft-web/patches/`.
  The way that worked (11 Dec 2026, `z-host-libraries-catalog` and `z-proto-player` on d21f82e): in `craft/.upstream/figcraft`, check out the old pin and apply all patches with `git apply --index` (so git has the old files), `reset --hard`, check out the new sha, apply the patches in order with `--index`, the one that fails with `--3way`. Note `git write-tree` before each. Resolve the marked files by hand (almost always both sides stay: FigCraft added lines next to ours), `git add` them, and write `git diff <tree before> $(git write-tree)` over the patch file. Go on with the next patch from that state. Then `reset --hard` and run the update again.
- It does not compile, or `update-check` fails: FigCraft changed something our code relies on. Adjust our code: `craft/design`, `craft/figcraft-web`, `lib/craft`.
  Before you look for the cause in FigCraft, ask what of ours changed since the last update that passed (`git log` since that run on `scripts/canvas-worker*`, `lib/canvas`, `craft/design`). On 11 Dec 2026 five Present checks (hover, typing, drag) failed on d21f82e and cost two builds of guessing in the player: the importer had been rebuilt the evening before (be21d76, screens only) and no longer converts those; the checks were the old importer's. Whether the same check fails on the old pin was not run that night, and it is the first thing to run: `node craft/design/test/update-check.cjs` on the current build  on the current build, when a check fails that the patches do not touch.
- Someone may be working in the tree at night (Ralph, or his own Claude session). `git status` at the start and `find . -newermt '<an hour ago>' -type f` (without node_modules, .next, .git, craft/.upstream) show it. Commit only your own files by name, never `git add -A`, and leave files they are editing alone. `craft/image` with uncommitted changes: the PhotoCraft pin moves, Camera Raw's craft-libs rev waits until that work is committed.
- FigCraft's own code changes only through our patches.
- The hub has 2 GB of memory for everything. A build that stops for memory runs again with one job at a time (the `CARGO_*` lines in `.env.local`). `craft/build.sh` reads only `CARGO_BUILD_JOBS` and `CARGO_PROFILE_*`; the hub's are `CARGO_BUILD_JOBS=1`, `CARGO_PROFILE_RELEASE_CODEGEN_UNITS=16`, `CARGO_PROFILE_WEB_RELEASE_LTO=off`, `CARGO_PROFILE_WEB_RELEASE_CODEGEN_UNITS=16` (13 Dec: an `OSKAR_CARGO_JOBS=1` line did nothing and rustc was killed for memory). A `signal: 9` in `craft/.update.log` is memory. A test that fails only on the hub is a fault of ours on the hub: find it there and fix it there.

**After a new FigCraft:** the `krilla` revision in `craft/Cargo.toml` is the one in FigCraft's `Cargo.toml`; if it differs, set it, rebuild editor and design, and run `update-check` again. **After a new PhotoCraft:** Camera Raw's craft-libs revision in `craft/image/Cargo.toml` is the one in `craft/.upstream/photocraft/Cargo.lock`; how to bring it up is in `craft/UPSTREAM.md`.

Then keep what you changed (commit, push).

**On the hub a build outlives your turn.** You are the app's child, and so is every update the route starts; LiteSpeed ends the app 300 s after its last request. `craft/update.sh` keeps the app awake while it runs (since 13 Dec), so a build survives your turn, but you may not: write tonight's line before you wait for a long build, and read the result first thing the next night (`craft/.update.log`, the pin in `craft/build.sh` against `public/__figcraft__/VERSION`).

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
