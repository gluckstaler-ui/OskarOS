# OskarOS — Institutional Memory

**Purpose:** project-wide log of bugs that took 3 or more iterations to fix. The
file exists because the alternative is repeating the same root cause six months
later under a different name. Originally specced as `ANIMATION-MEMORY.md`
(animation-only) per HUASHU-INTEGRATION-PROPOSAL.md v3 §1C; generalized
2026-04-30 by Ralph after the dollar-reset bug burned 6+ turns on something
that should have been a 5-minute fix.

**Owner:** everyone. CD, WebDev, Sentinel Ti, Sage, Ralph, any Jedi Claude.
The first agent (or human) to recognize a 3+-turn failure is the one who logs
it. Subsequent agents read this file on cold-boot and check the Don't-Do List
before reaching for a familiar mistake.

---

## The 3-turn rule

If fixing a single bug took **3 or more iterations** — meaning at least three
rounds of "I tried X / it didn't work / I tried Y / still broken" before the
fix held — log it here. The trigger is **independent of domain**. Animation,
UX, API plumbing, file I/O, race conditions, doctrine misalignment, MCP
wiring, agent prompts — every class of bug counts.

The bar is "I burned at least three rounds before the fix held," NOT "I think
this is interesting." Two-turn fixes don't get logged. Quick wins don't get
logged. Only the bugs where the obvious thing wasn't the actual thing.

---

## How to add an entry

Append a new entry to **Failure Log** (chronological — newest at top). Every
entry must record:

1. **Date** + session ID (or "across sessions" if it spanned multiple)
2. **Symptom** — one line, plain English. What did Ralph see?
3. **Turn count** — rough. "6 turns" / "across 4 sessions" / "9+ attempts"
4. **Root cause** — the actual mechanism, named precisely. NOT "it was
   confusing" or "I forgot." A real causal handle.
   - Bad: "the reset was unclear"
   - Good: "two-click arm-then-commit pattern with 16×16 amber-icon visual
     feedback that nobody noticed; 3s timeout silently re-armed each new click"
5. **Fix applied** — the change that finally landed. File paths + line refs.
6. **Lesson** — how a future agent recognizes this CLASS of bug before
   re-burning the turns. Generalizable.
7. **Tags** — `#animation`, `#ux`, `#api`, `#race`, `#stdin`, `#caching`,
   `#mcp`, `#agent-prompt`, etc.

When a lesson appears in **2 or more entries**, promote it to **Don't-Do
List** as a one-line rule. Sage triages on cold-boot for skills/ promotion
candidates per HUASHU-INTEGRATION-PROPOSAL.md §C8.

---

## Institutional Learnings

(promoted from the Failure Log when a pattern repeats)

- **Destructive file ops take ABSOLUTE paths, alone, after a visible `pwd`.** Never `rm -rf <relative>`, never chained behind `&&` on an unrelated command, never assuming the shell's cwd survived from a previous turn. public/ is NOT in git — the only safety nets are APFS snapshots (~24h). Logged 2026-06-11 after `rm -rf public` from project root deleted all 78 sessions (recovered from snapshot; the evening's work was rebuilt from the agent's context window).

- **A website's DESIGN is judged from rendered pixels — NEVER a text/HTML summary.** A `WebFetch` / `web-reader` dump tells you what is ON the page, not what it LOOKS like — a small model reading HTML will call almost any structured site "modern, clean, professional." Before ANY verdict that rests on visual quality (cold-lead teardowns, the design lamp, the embarrassment-gap read), screenshot the LIVE site with Playwright (dismiss the cookie modal first), open the image, and LOOK. Logged 2026-06-15 after a Consular teardown of `ff-law.ch` (P031) described a heavy, dated ~2015 navy/Elementor build as "modern, professional, clean" from a text summary alone and shipped a wrongful **DISQUALIFY** ("nothing to displace"); the verdict flipped to **WARMING** — a real embarrassment gap, #1 SEO + 625 five-star reviews sitting on an ugly site — the instant the rendered page was actually viewed. Same class as the stale-render and "verified-interactivity-that-wasn't" entries: the rendered artifact is truth, every proxy for it lies. The screenshot tool was available the whole time; reaching for the text read instead is the laziness that costs a real lead.

- **The nightly audit fixes; it does not propose.** A system pattern found in the run (a misassigned upload, a false alarm, a request storm, a possible duplicate row) is traced to its cause and fixed in the same run, in code, in the FileMaker script generator, or by checking FileMaker directly. «Should I…?» and «please check…» are for doctor decisions only. Logged 2026-11-15 after the Consular listed «FileMaker uploads land on the wrong patient» as a proposal after two incidents (Pakiela 08.11., Balsamo 14.11.). The cause was a ten-minute read: the global container `Patienten::Oskar:Upload` holds a file across patients. Fix: `ops/filemaker/scripts/gen-upload.py`, which now shows a confirmation with the patient for a file that was already in the field.

- **Verify the exact thing the user named, in the state and on the surface the user sees.** "The pins are clickable" was tested on two pins in open space; the pin he had named lay under a panel that swallowed the click. A menu passed 24 checks over `http://` and did nothing where he opened the page. A language switch was wired in the source and dead in the browser, because the runtime had replaced the node the code searched for. So: test the named element itself — Playwright's `elementHandle.click` refuses with "… intercepts pointer events" when something covers it, and a coordinate `mouse.click` shows what a hand would hit; test every way the page gets opened (`file://` and `http://`, with touch emulation for mobile); and test the page after it has booted, not the template you wrote. Logged 2026-06-11, 2026-06-12 and 2026-07-10; each had been reported as verified before it worked.

- **A capture is a proxy. When it shows something missing or old, question the capture before you touch the page.** Ways a correct page has produced a wrong picture here: (1) a full-page capture without a scroll pass leaves images below about 2,500 px blank on tall pages (`app/api/mcp/screenshot/route.ts` still has none) — scroll to the bottom, back to the top, wait about a second, then capture; (2) content that starts at `opacity:0` and is revealed by an `IntersectionObserver` never shows in a capture that does not scroll — reveal on load, the CSS transition still gives the fade; (3) a second shot of the same URL after an edit showed the old page — copy the file to a new name and shoot that; (4) a capture at thumbnail size hides a fallen-back font and weak contrast — crop sections at full size and check `document.fonts.check()` for each family. One check tells "page broken" from "capture lying": ask the source. `grep` the file on disk, or run `page.evaluate` over `document.images` (`complete`, `naturalWidth`). When the picture and `grep` disagree, `grep` wins. Logged 2026-06-12, 2026-06-14 and twice on 2026-07-05; once a page that was not broken was "fixed" through five capture rounds.

- **When a correction names a reference, open the reference before the first fix and take numbers from it.** "Like the deployed site", "like Brockmann", a screenshot, a URL: that is a spec, not a mood. Open or screenshot it, measure it (frame, column edges, sizes) and build to those numbers. Do not derive the next attempt from the previous complaint. Measure anything you add to an existing page against the lines the page already has: a new component on its own grid reads as a foreign object. Logged 2026-08-04: five corrections on one instruction ("white gutter like on the deployed site"); the deployed site was first opened after the fourth.

- **A global correction is done when every place the text can live has been listed and checked — not when `grep` returns zero.** A fix of "15 years" to "nine" that was logged as done had reached 1 of 12 live files: the grep was written for the German rendered markup in the folder root and could not see the subfolder that actually ships, the English strings (stored under keys that share no word with the German), or the same content in its other forms (a JS array, literal HTML, map captions). List first: every language, every folder that is delivered, every key scheme, every form. After the replace, grep for the NEW value as well and read its neighbours: `15`→`neun` inside `Fünfzehn` had produced "Fünfneun Jahre", which no search for the old text will ever find. A bug fixed on one page is checked on its sibling pages before it is reported as fixed. Verify on the file that ships, rendered. Logged 2026-08-03 and 2026-07-05.

- **When several places describe one contract, nothing keeps them equal. Check the implementation before you trust the description, and change every place in one edit.** A card's limit was 4 in the agent's doctrine and 2 in the component; the agent announced "pick max 4" and the user had to type the rest into the chat. A field that had been removed from the doctrine came back, because the next agent copied it from the validator that still had it (seven places, synced by hand). A wrapper kept testing for `status === 'complete'` after its route had changed to `'running'` and reported every successful build as "error: unknown". A spec was checked against a file of the same name in a different folder, whose content differed. So: before you act on (or write) a statement about the system, open the thing itself — `grep` the validator, the component, the target folder's own file. When you change a contract, `grep` its field name across code, prompts and docs and change all of them together. Logged 2026-04-30, 2026-05-14, 2026-05-20 and 2026-07-05.

- **A repair, or a new default, switches on code that has never run. Run that path once on its own first.** An "overwrite source" option had failed on every single use for ten weeks (the image library refuses to write onto the file it is reading); nobody noticed until a new feature made overwrite the default. A text-edit route had answered 400 to every request; once it was repaired, an edit that resolved to `<body>` replaced the whole page with its plain text — the broken route had also been a safety net. Before you build on a fix: exercise the newly reachable path by itself, and list what the old failure was holding back. Logged 2026-07-16 and 2026-06-19.

- **When a guard does not stop a trigger, the trigger is not reading what the guard writes. Fix the trigger's source; do not add more guards.** The inbound-mail briefing presented the same two prospects as "fresh" six times although nothing new had arrived, and the decline notes written to stop it changed nothing. The first recorded diagnosis ("the list bypasses the SQL gate") was wrong and stood for two months. The real cause: the query filtered `type = 'note'` while notes are stored as `'Note'`, and it matched `nötig` while the notes said `noetig`. So: when a briefing claims something is new, check the canonical store before reading deeply; when a stop mechanism does not stop it, read the trigger's own query; and treat a diagnosis written in a log as a hypothesis until the code confirms it. Logged 2026-08-22; fixed 2026-10-23 in `lib/mail-briefing.ts`.

- **Decide what the deliverable is before you answer: a judgment is delivered in the chat, an artifact is a file that stays.** Asked "what do you think of X" (an evaluation, a comparison, a recommendation), the thinking is the deliverable: write it out in full in the reply and file it afterwards. Five turns of three-line receipts ("banked in the brief") for an analysis that sat in a file read as no analysis at all. Asked to "create an English version", the deliverable is a named file that opens in English and is kept: English copies were once built, screenshotted to check them, and then deleted as scratch. Never delete a copy that was made to be the thing asked for. Logged 2026-07-07 and 2026-06-12.

- **An interaction the user did not specify is specified with him before it is built, and explained when it ships.** A reset button was given a two-click pattern nobody had asked for ("arm, then click again within 3 seconds"); the only sign of the armed state was a colour change on a 16×16 icon. He clicked it across several sessions and concluded the button was broken; the backend had worked the whole time. Logged 2026-04-30 (six turns).

- **Two names that differ only in upper and lower case are ONE file on this Mac. Never `rm` a "duplicate" before you have compared inodes.** APFS here is case-insensitive: `P1550248.JPG` and `p1550248.jpg` are one file listed under two spellings, so identical `md5` sums prove it is the same file, not two copies. `stat -f %i <a> <b>` prints the inode numbers; equal numbers mean one file, and one `rm` removes it under both names. In a bulk rename, `mv` first and look afterwards whether the other spelling still exists; print the `mv` commands as a dry run before running them; and copy the folder first (`cp -pR <dir> <dir>.bak`) whenever git does not hold it — `public/` is ignored by git and `/DRIVE` is no repository at all. If an untracked file is lost anyway, look in this order: APFS local snapshot (about 24 h), then the deployed copy (check `Last-Modified`; expect it to be old and to use other folder paths), then what is still in your context. Logged 2026-06-29 after "uppercase duplicates" were removed and three photos used by seven pages were gone, and 2026-06-22 after a 160 KB page was found with an empty `<body>` and the newest other copy was four days old.

- **In `db/crm.db` six tables are rebuilt from the event log; raw SQL may read them, never write them.** `prospects`, `activities`, `contacts`, `raw_prospects`, `merge_conflicts` and `suggestions`: a row written with a plain `INSERT` has no event and is removed at the next replay. That is how a draft written by raw SQL was gone the next morning. Write through `lib/crm-store.ts` or its routes. (This holds for as long as the event log exists.) And before you delete a row, check whether it holds the only copy of something: cancelling a scheduled send deleted the row that held the only copy of the e-mail's text. Logged 2026-08-25.

- **Change one thing in a hand-written file by replacing that span, never by parsing the whole document and writing it back.** `new JSDOM(html)`, a change, then `serialize()` re-emits every byte: it normalises tags, re-encodes entities and round-trips inline scripts and SVG, so a one-attribute edit altered the page far from the edit. For a targeted change take the exact source offsets (parse5 with `sourceCodeLocationInfo`) and splice only that span; every other byte stays as it was. `lib/director-surgery.ts` does it this way. Logged 2026-06-19.

- **When turns come back empty, cut off in mid-sentence, or in a different voice, read the session transcript instead of arguing about causes.** `grep '"model":' ~/.claude/projects/<project>/<session>.jsonl | sort | uniq -c` shows which model served each turn; a turn marked `<synthetic>` was served by no model. The model name on the badge or in the prompt is a label; the transcript is the record. Logged 2026-08-06 after three rounds of wrong explanations (a tool disconnect, a manual model switch) before anyone read the transcript.

- **"Verified live" must include a cold start and a restart of the other side.** A bridge between two processes was tested in a session that had already loaded everything, and marked verified. The next morning it did not connect at boot (the client loads HTTP-type MCP servers lazily; a small stdio proxy that is started at boot fixed that), and after every restart of the dev server it stayed dead until the client was restarted as well (the proxy kept sending a session id the server had forgotten; `scripts/mcp-stdio-proxy.mjs` now clears the id on "Session not found", repeats the handshake and sends the request once more). Before you call a connection between two processes done: start both cold, then restart each one while the other keeps running. Logged 2026-05-01.

- **When the layout of a `SESSION.md` changes, every scanner that reads it must learn the change, or the compactor silently stops folding.** Order 66 anchored every cut about 840 lines too low for two months: the Block scan looked only below the `## USER SESSION DATA` marker after the Blocks had moved above it, and the walk knew only chat turn headers (`#### User |`), so image-mode entries were stepped over for good. After any change to the file's sections or entry headers, `grep` the scanners in `lib/memory/dreamer.ts` (the anchor, `findCutSeam`, `extractTimestampsFromChunk`) and run `lib/memory/sage-240-cut.test.ts`. Logged 2026-07-04.

- **On `.dc.html` pages nothing that is bound to an element survives the runtime.** `support.js` replaces `<x-dc>` with `<div id="dc-root">` at boot and re-renders by turning the DOM into HTML and back at unpredictable times. Listeners added with `addEventListener`, unknown attributes, and any code that looks up `x-dc` are dead afterwards, while the element is still there and looks wired. Put the behaviour into ONE listener on `document` that routes by class (it survives any re-render); keep the elements plain HTML with CSS classes; look up `#dc-root` first and `x-dc` as the fallback; and in `[style*=…]` selectors match a property name or a bare value, never a `name:value` pair (the runtime may write a space after the colon). Logged 2026-06-12 and 2026-07-10: a menu button that rendered and never opened, and a language switch that was dead in five files and had been declared done twice.

- **A translated node whose content arrives later has two states to protect.** The pages snapshot an English baseline for every `data-i18n` node when the script starts (`el.__en = el.innerHTML`, or a `data-en` attribute) and restore that baseline whenever a key is not found. A node that is filled later from an API therefore snaps back to its placeholder on every language click, and removing its `data-i18n` attribute makes that certain: the node is still in the cached list and now always misses. When the content lands, rewrite the baseline instead (`el.__en = el.textContent; el.setAttribute('data-en', el.textContent)`) and point `data-i18n` at a key that no dictionary defines. Reading the code will approve the broken version; stub the API and click through every language. Logged 2026-08-03.

- **Bold text in `'Helvetica'` or `'Neue Helvetica'` from `public/fonts/hosted-fonts.css` renders in a rounded, outline or condensed cut.** The file registers the clean cut and its Condensed, Extended, Outline and Rounded siblings under one family name, at the same weight and style and without `font-stretch`, so the last `@font-face` wins: weight 700 of `'Helvetica'` is Rounded Bold Oblique, weight 700 of `'Neue Helvetica'` is Bold Outline, weight 500 is Medium Extended Oblique. Regular (400) happens to be safe. The tell: "wrong at bold, fine at regular". Do not edit the shared file. In your own page declare a family of your own that maps each weight to the one clean file, e.g. `@font-face{font-family:'NHGrotesk';src:url('…/HelveticaNeueLT-Bold.woff2');font-weight:700}`, and use that. Logged 2026-06-12; still so on 2026-11-22 (the file has no `font-stretch` at all).

---

## Failure Log

### 2026-11-22 · Dev server froze on a half-written file (refactor Part 1 session)
- **Symptom:** `/crm` and every CRM API route answer 500 with a parse error at a line that is not in the file on disk.
- **Turns:** 4 attempts (touch, a real content change, an atomic rename) — none recovered it.
- **Root cause:** Ralph's `node server.js` (dev, 3 days up) compiles every save. A chain of Edit calls on
  `lib/crm-store.ts` saved a broken in-between state; Turbopack compiled it, and its watcher then stopped
  picking up the file, so the correct version on disk was never compiled again.
- **Fix applied:** none possible without a restart (Ralph's call). Later edits were written in one save each.
- **Lesson:** on the working tree the live dev server runs from, a multi-step edit is a deploy of every step.
  Prepare the whole file off-disk, copy it in once; after the save, check one route with curl.
- **Tags:** `#dev-server` `#turbopack` `#hmr` `#editing`

---

## Animation sub-section

(Originally the entirety of `ANIMATION-MEMORY.md` per HUASHU-INTEGRATION-PROPOSAL.md
v3 §1C. Animation is one domain among many for the 3-turn rule but gets its
own bucket because the failure modes there are well-catalogued in
`skills/references/animation-pitfalls.md`.)

### Tested patterns

_(none logged yet — Sentinel Ti adds entries on first audit per
HUASHU-INTEGRATION-PROPOSAL.md §C4 deliverable)_

### School fingerprints

_(none logged yet)_

### Promote-to-Skills candidates

_(none logged yet — entries promoted from the Failure Log when 2+ entries
share a generalizable lesson per HUASHU-INTEGRATION-PROPOSAL.md §C8)_
