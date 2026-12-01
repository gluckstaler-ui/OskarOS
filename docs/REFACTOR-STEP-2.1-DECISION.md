# Refactor Part 2 · Step 2.1 — Snapshots, lead diff, orphans, the one writer

Taken 2026-11-22 by Opus 5.5. Read-only: nothing was changed or deleted on either machine.
Plan: `public/refactor-oskar-main-2026-11-22.html` (Step 2.1, Decision 01). Steps 2.2 and 2.3 act on the
decisions recorded at the end of this file — and only on those.

## Snapshots (`VACUUM INTO`, read-only connection)

| Machine | Snapshot | integrity_check | Leads | Activities | Contacts | Last activity | Last write to the db |
|---|---|---|---|---|---|---|---|
| MacBook (`ralph-mac`) | `db/snapshots-2026-11-22/crm-ralph-mac.db` | ok | 14 | 2,217 | 33 | 22 Nov 2026 | 22 Nov (WAL) |
| Hub (`awesome-ux.ch`) | `db/snapshots-2026-11-22/crm-hub.db` (also `~/oskar-snapshots/crm-hub-2026-11-22.db` on the hub) | ok | 17 | 1,461 | 34 | 26 Oct 2026 | 3 Nov (WAL) |

## What the plan missed: the same id means different things on the two machines

The plan counted "7 hub-only vs. 4 MacBook-only leads" by id. By id that is right; by content it is not:

- **Lead ids collide.** `P034`, `P035`, `P036` are different companies on each machine
  (Mac: Martina Perone · Eliana Feyer · Studio di psicoterapia sistemica — Hub: Centro EUKOS · Laura Soldini · Global Floor).
  Centro EUKOS is `P038` on the Mac and `P034` on the hub.
- **807 activity ids** exist on both machines with different content (same `A0688`, different message).
- **4 contact ids** collide (`C0035`–`C0038` are different people on each side).

So no sync may copy rows by id. A merge has to match leads by company / e-mail / phone and activities by
content (time + type + text), and give the incoming rows new numbers on the writer.

## Every company, matched by content

| Company | Mac id | Hub id | Stage Mac / Hub | Activities only on Mac | only on Hub |
|---|---|---|---|---|---|
| Filomax Wolf | P021 | P021 | Contacted / Incoming | 682 | 40 |
| Microsoft AG, Lugano | P027 | P027 | Closing / Closing | 0 | 0 |
| Aequitas Studio | P029 | P029 | Incoming / Incoming | 0 | 1 |
| Alba Bodenbeläge GmbH | P030 | P030 | Incoming / Incoming | 0 | 0 |
| Fricker Füllemann Rechtsanwälte | P031 | P031 | Incoming / Incoming | 0 | 0 |
| Weingut Barbazza | P032 | P032 | Closing / Closing | 27 | 11 |
| Silke Lengler | P033 | P033 | Demo done / Closing | 17 | 1 |
| Centro EUKOS, Tamara Rìgano | P038 | P034 | Incoming / Incoming | 8 | 7 |
| Martina Perone | P034 | — | Incoming | 10 | — |
| Eliana Elsa Maria Feyer | P035 | — | Demo done | 31 | — |
| Studio di psicoterapia sistemica | P036 | — | Incoming | 10 | — |
| Studio Chōra | P037 | — | Incoming | 12 | — |
| Psychotherapie Schützenmatt | P039 | — | Incoming | 8 | — |
| Praxis WST | P040 | — | Incoming | 9 | — |
| Caffè Sant'Ambrogio | — | P001 | Incoming (created 20 May, demo era) | — | 3 |
| Studio Dentistico Bianchi | — | P002 | Incoming (18 May, demo era) | — | 1 |
| Pizzeria Da Mario | — | P006 | Contacted (14 May, demo era) | — | 10 |
| Walter Beach Management Systems | — | P014 | Incoming (18 Oct) — see the P014 hijack below | — | 9 |
| Filippo Accounting Services Lugano | — | P015 | Incoming (18 Oct; note "ci ho parlato questa sera al telefono…") | — | 0 |
| Bralla Garage Carrozzeria SAGL | — | P016 | Incoming (26 Oct; web dossier) | — | 7 |
| Alpha TEST 2026 AG, Zürich | — | P028 | Contacted (24 May, test lead) | — | 7 |
| Lugano · Laura Soldini – Centro di Psicoterapia | — | P035 | Incoming (18 Oct, from Scout) | — | 8 |
| Global Floor | — | P036 | Incoming (23 Oct; tagged "protetto, non-cancellabile") | — | 10 |

Stage conflicts, by the last stage change on record: Filomax Wolf → **Contacted** (Mac, 13 Jul; the hub never
got it). Silke Lengler → **Closing** (hub, 21 Aug; the Mac never got it).

## Orphans (rows whose lead no longer exists)

MacBook — 27 rows, all from May demo leads that were deleted:

| Lead id | What is left | Contact |
|---|---|---|
| P008 | 13 activities (23–25 May, status / discovery) | Carlo Bianchi, carlo@lapergola.ch |
| P013 | — | Klaus Schneider, k.schneider@garage-schneider.ch |
| P014 | 10 activities (25–26 May, notes / status) | Marta Bellucci, marta@atelier-bellucci.ch |
| P018 | — | Roberto Greco, r.greco@sportcenter-olimpia.ch |

Hub — 16 rows: P008's 13 activities + 3 contacts (P008, P013, P018).

**The P014 hijack already happened on the hub.** The hub re-issued `P014` on 18 Oct to "Walter Beach
Management Systems". Its 10 activities are dated 25–26 May — they are the deleted Atelier Bellucci lead's
history, identical to the MacBook's 10 orphan rows, and now show on Walter Beach's timeline.
(The MacBook's id allocator can no longer do this since commit a4efd34; the hub still runs the old code.)

## Decisions (Ralph, 2026-11-22)

1. **Writer: both machines, synced both ways** — "We need to sync both ways, not only one way."
   This replaces the plan's single-writer rule (Step 2.1 / Decision 01 / Step 2.3). See *Consequences*.
2. **Hub-only leads carried into the merged CRM** (on both machines):
   - Walter Beach Management Systems (hub P014) — *without* the 10 May Atelier Bellucci activities (decision 3)
   - Filippo Accounting Services Lugano (hub P015)
   - Bralla Garage Carrozzeria SAGL (hub P016)
   - Lugano · Laura Soldini – Centro di Psicoterapia (hub P035)
   - Global Floor (hub P036)

   **Not carried** (remain only in the snapshots; removed from the hub in Step 2.2): Caffè Sant'Ambrogio (P001),
   Studio Dentistico Bianchi (P002), Pizzeria Da Mario (P006), Alpha TEST 2026 AG (P028).
3. **Orphans: delete all, and clean P014.** Step 2.2 deletes the 27 orphan rows on the MacBook and the 16 on the
   hub, and removes the 10 Atelier Bellucci activities (25–26 May) from Walter Beach's timeline.
   The snapshots above keep a copy of every deleted row.
4. **Event log: not yet.** `db/events/` keeps being written; Step 2.2 does not archive it.

Shared leads are merged by content: every activity that exists on only one side is kept. Where the stage
differs, the most recent stage change wins (Filomax Wolf → Contacted, Silke Lengler → Closing).

## Consequences for Steps 2.2 and 2.3 (open — needs Ralph's call before 2.2 runs)

- **Ids:** with two writers, "highest number + 1" on each machine hands out the same number twice again
  (exactly how P034–P036, 807 activity ids and 4 contact ids collided). Proposal: after the one-time merge both
  machines hold identical rows with identical ids, and from then on each machine numbers from its own range
  (e.g. hub leads from P500, activities from A50000, contacts from C5000). Ids stay identical on both sides and
  quotable; no ULIDs. Carrying the hub leads in needs new numbers for hub P035 / P036 (taken on the Mac).
- **Step 2.3** as written (one writer, `VACUUM INTO` + `ATTACH` copy one way) would overwrite the other side's
  writes. It becomes a two-way merge: new rows by id (safe once the ranges exist), changed fields by most recent
  change, deletes by an explicit record so a deleted row is not brought back by the other side — which is what
  the event log carries today (decision 4 keeps it).

## Ralph, 2026-11-22 (second round): number ranges + the log repaired

Ralph chose: after the one-time merge both machines hold identical rows and ids; from then on each numbers
from its own range. The event log stays the two-way channel, repaired. (Sync without restarts: not now.)

Built on `main` (not live anywhere yet):

| Part | Commit | What |
|---|---|---|
| A · ranges | 16112fc | Hub (`OSKAR_NODE_ID=hub`) numbers from P500 / A50000 / C5000 / R50000; every other machine below. |
| B · log | 5634ac0 | Replay by applied *lines* per file (not Lamport); replaced file → read again; later change wins per field; a delete always applies; refused lines skipped + counted; inserts never REPLACE. Existing dbs count today's log lines as already applied. |
| C · merge | 512260e | `scripts/merge-crm.ts` — dry run only. |

**Dry run** (`db/snapshots-2026-11-22/crm-merged.db`, report `merge-report.md` beside it): 19 leads,
2,268 activities, 35 contacts; integrity ok, 0 broken foreign keys. **Normalized (Ralph, 23 Nov: one unique id per
record):** every lead, activity and contact is numbered once in date order — P001–P019, A0001–A2268, C0001–C0035 —
the same on both machines; no machine's old numbers survive. The report opens with the table new ↔ old MacBook ↔ old hub.
21 Aug). 12 hub activities left out as already present; 14 WhatsApp photos from the hub kept (different files).

**Found:** the hub's own log has no lines from July to October. The hub has no `OSKAR_NODE_ID`, so it writes
`events-unknown.jsonl`; `scripts/sync-crm.sh` pushes the MacBook's whole `db/events/` (line 43), overwriting the
hub's file of that name, and its pull excludes that file (line 56). Those hub changes exist only in the hub db.

## Part 2 built on main, 2026-11-23 (Opus 5.5) — nothing live on the hub yet

| Step | Commit | What |
|---|---|---|
| 2.2 D · schema v1 + go-live tools | 0219864 | `lib/crm-schema-v1.ts` (FKs on raw_prospects / email_headers SET NULL, scheduled_sends / auto_respond_state CASCADE; WhatsApp id + Message-ID UNIQUE; 170 empty ids → NULL; user_version 1). Merge file on v1 with fingerprints + lead map. `scripts/crm-apply-merge.mjs` (go-live into one live db, `--dry`), `crm-snapshot.mjs`, `crm-fingerprint.mjs`. Scripts outside Next read OSKAR_NODE_ID from .env.local. |
| 2.3 · sync both ways, no restart | c83a5e0 | `sync-crm.sh` pushes only `events-<this machine>.jsonl`, pulls only `events-hub.jsonl`, then `POST /api/admin/sync/apply` on both (replay inside the running server). No kill -9. Refuses until the merge went live on both. SYNC indicator compares the databases. |
| 2.4 · login Ralph + Fil | 3864a74, e42cf5d | `proxy.ts` + `lib/auth*.ts`, `/login`, argon2id, signed cookie. Off until `.env.local` has OSKAR_AUTH_SECRET; settings re-read without restart. Through without login: static files, GET /api/dream, client contact forms, /api/cron, agents/internal callers (token), the spoke's sync token. `ops/hub-htaccess-state-files.txt` for LiteSpeed. |
| 2.5 · WhatsApp retry | cc70297 | Parked messages (`parked_for`) are filed by the next WhatsApp In that lands. No timer. |
| 2.5 · nightly audit + Sage | ac5a23d | `scripts/crm-backup.mjs` (14 kept), `ops/nightly-audit.sh` (backup → wakes the Consular → mail only on alert/failure), Consular § THE NIGHTLY AUDIT, `ops/hub-crontab.txt` (not installed). |
| deploy | 5ed070c | `deploy-server.sh` also ships those plain-Node tools to the hub. |
| 2.6 · disk | 9869316 | Ralph: archive, not delete. Five unread db files + `db/mail/` moved to `db/archive-2026-11-23/` (manifest inside). `SESSION.md.bak` and `query-log.jsonl` are live and stay. |

Verified: unit tests (CRM 33, sync/apply 5, login 11, WhatsApp retry), `tsc` clean, production build of 5ed070c's parent in a scratch clone (exit 0; Proxy, /login, /api/auth/login, /api/admin/sync/apply present). Go-live tools rehearsed on scratch copies of both 22 Nov snapshots with a reader open. Not tested: anything on the hub (the classifier refused even a harmless POST there).

## Go-live — in this order, each step on Ralph's word

1. **Read** `db/snapshots-2026-11-22/merge-report.md` (rerun 23 Nov on v1: same 19 / 2,268 / 35, 0 broken keys) and say go.
2. **No CRM sync** until step 8 — `sync-crm.sh` now refuses on its own until both machines carry `db/events/before-merge-2026-11-22/`.
3. **Hub `.env.local`**: add `OSKAR_NODE_ID=hub` (and, for step 10, `OSKAR_ALERT_EMAIL=…`, `CRON_SECRET=…`). Then **deploy main** (SYNC → Codebase). The deploy restarts the workers and now also ships the plain-Node tools.
   Agent files are not part of the deploy: append the two Consular additions (`agents/CONSULAR-agent.md` — "Two machines hold the same CRM" and § THE NIGHTLY AUDIT) to the hub's own copy, which differs from the MacBook's.
4. **Fresh snapshots**, same moment if possible:
   ```
   D=db/snapshots-$(date +%F); mkdir -p $D
   node scripts/crm-snapshot.mjs $D/crm-ralph-mac.db
   cp db/events/events-ralph-mac.jsonl $D/mac-events-ralph-mac.jsonl      # the MacBook's own changes (as on 22 Nov)
   ssh -i ~/.ssh/oskar_key -p 21098 aweseybn@198.177.120.118 'cd ~/webbuilder && /opt/alt/alt-nodejs24/root/usr/bin/node scripts/crm-snapshot.mjs ~/oskar-snapshots/crm-hub-new.db'
   scp -P 21098 -i ~/.ssh/oskar_key aweseybn@198.177.120.118:oskar-snapshots/crm-hub-new.db $D/crm-hub.db
   for n in unknown hub; do scp -P 21098 -i ~/.ssh/oskar_key aweseybn@198.177.120.118:webbuilder/db/events/events-$n.jsonl $D/hub-events-$n.jsonl; done   # the hub's own changes; events-hub.jsonl = since the deploy
   ```
5. **Merge**: `npx tsx scripts/merge-crm.ts $D` → read `$D/merge-report.md`. It stops when the hub-only lead set is not the one decided on 22 Nov.
6. **Apply**, dry first, then for real, at a quiet moment (each holds the write lock well under a second):
   ```
   node scripts/crm-apply-merge.mjs --side mac --merged $D/crm-merged.db --dry
   node scripts/crm-apply-merge.mjs --side mac --merged $D/crm-merged.db
   scp -P 21098 -i ~/.ssh/oskar_key $D/crm-merged.db aweseybn@198.177.120.118:oskar-snapshots/
   ssh … 'cd ~/webbuilder && /opt/alt/alt-nodejs24/root/usr/bin/node scripts/crm-apply-merge.mjs --side hub --merged ~/oskar-snapshots/crm-merged.db --dry'
   ssh … '… same without --dry'
   ```
   Each refuses ("changed since its snapshot") when that db was written after step 4 → back to step 4.
7. **Check**: `node scripts/crm-fingerprint.mjs db/crm.db` prints the same on both; SYNC → CRM says "In sync".
8. **Sync token**: on the hub `node scripts/sync-token.mjs`, put the printed line into the MacBook's `.env.local`. From now the SYNC → CRM button runs both ways, no restart.
9. **Login** (Decision 02) — REDONE 23 Nov (dbbcdaa), Ralph: "awesome-ux.ch itself should not be password protected" · "the same user and login for both the node-server and the static files. We don't do two databases". ONE user database = LiteSpeed's password file (`/home/aweseybn/.htpasswds/webbuilder/public/passwd`, Ralph + Fil, `$apr1$`); ONE login = the browser popup (Basic, realm "Restricted") for static files and Node alike. Only `/crm` and `/api/admin/*` need it (except Studio's GET `/api/admin/sessions/<id>` and `/api/admin/crm/sessions`); agents/cron/audit pass on the internal token, the spoke on the sync token. Switch on: `OSKAR_AUTH_HTPASSWD=<that path>` + a random `OSKAR_AUTH_SECRET` (made on the hub) in its `.env.local`. Back in, always without a password: delete the `OSKAR_AUTH_SECRET` line (ssh or cPanel File Manager). Append `ops/hub-htaccess-state-files.txt` to `~/webbuilder/public/.htaccess` (server-side `cat >>`). Check from outside: `/api/admin/crm/prospects`, `/api/admin/settings/keys`, `/api/admin/settings/mail` → 401; `/api/dream` → 200; one Consular turn on the hub runs its tools; you and Fil reach Studio, Admin and /crm.
10. **Nightly** (Decision 03): `crontab -e` on the hub with the two lines of `ops/hub-crontab.txt`; one manual run `bash ~/webbuilder/ops/nightly-audit.sh --dry`.
