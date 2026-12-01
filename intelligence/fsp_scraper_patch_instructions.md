# FSP Psyfinder Scraper — Patch Instructions & Concerns

Hand this to Claude Code as changes to the existing spec (Parts 1–5). Each item is
tagged by severity and states **why** (most reasons are things that bit us live, not theory).
Two of these write *plausible wrong data that looks verified* — fix those first.

Source of truth for every record stays the `profile_url`. Never fabricate a field;
emit honest "not listed" / empty instead.

---

## CRITICAL — fix before any further runs

### C1. Slug resolver must gate on the FIRST NAME, not just the surname  (Part 3)
**Bug:** `pickBest` accepts a sole surname match. The ambiguity guard only fires when
there are *multiple* candidates, so if the register holds exactly one *same-surname,
different person*, the resolver returns it and the orchestrator writes that stranger's
phone/email/availability against your target — with a `profile_url` that makes it look audited.

**Seen live:** `Theo Matter` → `milena-matter-meisser`; `Maria Zünd` → `timothee-zund`/`annika-zund`;
`Heike Hari` → `sylvie-hari`. If any of those had been the *only* same-surname hit, the spec
ships wrong data silently.

**Fix:** in `scoreSlug`, return `null` when the first-name token is absent from the slug parts.
Acceptance requires first-name corroboration **plus** ≥1 surname token. This trades a few
false-negatives (we mark a real person "not listed") for eliminating false-positives
(we never mis-assign). That trade is correct and matches L3. Rewritten function in Appendix A.

### C2. Diacritic fold must be BARE-VOWEL, never expansion  (Part 3)
"Strip diacritics" is underspecified and the wrong choice 404s everything.
FSP slugs **drop** the umlaut, they do **not** expand it:

| name | FSP slug | NOT |
|---|---|---|
| Mona Läuchli | `mona-lauchli` | ~~mona-laeuchli~~ |
| Karin Hörhager | `karin-horhager` | ~~karin-hoerhager~~ |
| Ueli Müller | `ueli-muller` | ~~ueli-mueller~~ |
| Arlette Bär Deucher | `arlette-bar-deucher` | ~~baer~~ |

Trap: the person's **own website** often uses the *other* convention
(`mona-laeuchli.ch` vs slug `mona-lauchli`) — so you cannot derive the slug from their domain.

French diacritics also fold to bare: `Klinger-Guélat` → `klinger-guelat`, `Cléia` → `cleia`,
`Françoise` → `francoise`. Exact fold table in Appendix A. Apply the **identical** fold to
both the search query and the candidate comparison.

### C3. Pin every profile + search fetch to the `/de/` locale  (Parts 1–2)
`deriveAvailability` only matches German. FSP renders the field per locale; on `/en/` the same
states read "Available" / "At least four weeks" / "No date currently available". A single fetch
that lands on `/en/`, `/fr/`, or `/it/` silently makes the row `unknown`. Force `/de/` in the URL.
Add an assertion: if availability text is **non-empty but matches none** of the five phrases,
**log it** (don't grey it out) — that's either a locale leak or a new sixth phrase, both worth seeing.

### C4. Don't read availability by substring — it collides with ONLINE-BERATUNG  (Parts 1–2)
Every profile has **two** fields that can both say "Verfügbar":
`VERFÜGBARKEIT` (the one you want) and `ONLINE-BERATUNG` (whether they offer video sessions).
A `text.includes('verfügbar')` grep will mis-read closed practices as open.
Read the value as the line **immediately following the `VERFÜGBARKEIT` label specifically**
(extraction recipe in Appendix B).

---

## HIGH

### H1. Filter by PLZ — the geographic search bleeds across cantons  (Parts 3–4, enumeration)
A Baden search returns Zürich `8003/8004/8032/8048` addresses, and the "N found" count includes
them. For backfill (works from an existing universe) this is minor; for any "capture everyone in
town X" enumeration it pollutes the list with the wrong canton. Add a per-town PLZ allowlist and
filter parsed profiles by the address PLZ before insert. Baden = `5400/5401/5405/5406`;
Wettingen = `5430`; Brugg = `5200`; Aarau = `5000/5001/5004`.

### H2. Enumeration ≠ resolution — raw-HTML regex only yields ~10  (Part 3, L2b is half-true)
L2b holds for **resolving one person** from a surname search (first ~10 links are in raw HTML).
It is **false for enumerating a town**: the result list is Livewire-hydrated, so raw HTML gives
only the first ~10 of ~80. Confirmed live — full enumeration needed rendering + scrolling the panel
six times.

**Do two things:**
1. State the boundary in the spec: raw-HTML harvest = resolution only.
2. For enumeration, **find the data endpoint** the map calls instead of scraping the rendered DOM.
   The map is Google-Maps + a result panel fed by a Livewire/XHR call that almost certainly returns
   the full result set with address (→ PLZ) and lat/lng in one response. Inspect the network tab,
   replicate that POST, paginate it. That endpoint is the robust path and hands you PLZ per record
   for free; DOM-scrolling is the fragile fallback.
3. Termination signal for the fallback: parse `Wir haben (\d+) Psycholog:innen gefunden`, then scroll
   until `querySelectorAll('a[href*="/psyfinder/"]').length` reaches N (or stops growing across two scrolls).

---

## MEDIUM

### M1. Merge can clobber good data on a transient empty parse  (Parts 1 & 4 contradict)
Part 1 says "never overwrite if absent," but Part 4's `merged = { ...rp, ...fresh.raw_payload }`
blanket-spreads — so a re-run where the profile momentarily fails to parse writes `availability:''`
over a previously-good value, making `refreshAll` destructive. Fix: make `parseFspProfile` **omit**
keys it couldn't extract (never emit empty strings), or filter empties out of `fresh.raw_payload`
before the spread.

### M2. Retry/backoff, and treat 404 as definitive  (Part 4)
`politeFetch` implies a delay (good) but has no retry. Add exponential backoff with jitter on
`429/5xx/timeout`. Treat **404 as a clean "stale/not-listed" signal** (no retry, its own counter) —
stale slugs 404 constantly and you want that as data, not lumped into `errors`. Keep a hard global
request budget; 6 concurrent workers against one host is fine *with* a jittered delay.

### M3. Store `availability_checked_at`  (Parts 2 & 5)
Availability changes weekly; you're storing a snapshot with no timestamp. Persist the fetch time so
the UI can flag staleness and the next re-scrape can prioritise oldest-first. The whole value of the
field is freshness.

### M4. Classify booking/builder hosts as LEAD, not own-site  (Part 2)
`app.aepsy.com/...` and `*.jimdofree.com` are booking widgets / free builders, not a real own site —
treat as LEAD. Seen live: Delia Humbel & Sabine Hoffmann (aepsy), Barbara Zoli (jimdofree).
Separately, flag **shared group-practice domains** (e.g. `pppraxis-kaiserstrasse.ch`,
`praxis-weitegasse.ch`, `aidmentis.ch`, `vt-aarau.ch`) — they're real sites but shared by several
practitioners, so "needs own website" lead-scoring should treat them as a softer signal than a
solo domain.

### M5. Defensive phone normalisation — input is dirty  (Part 2)
Don't assume clean E.164. Real values pulled: `+410762233908` (stray 0 after +41) and
`+4941798223301` (over-length). Strip spaces, collapse `00→+`, drop a leading `0` after `+41`,
then format `+41 XX XXX XX XX` **only if it parses to 9 national digits**; otherwise store the raw
string rather than mangle it.

---

## LOW

### L-a. Make the unresolved set actionable  (Part 4)
The 101 unresolved currently vanish into a counter. Emit a report: `name + best near-miss slug +
its score`, so a human can separate XLSX typos from genuine not-listed in seconds.

### L-b. Capture `ABRECHNUNG` for lead-scoring  (optional, Part 2)
The billing field (`Grundversicherung` vs `Selbstzahler`/self-pay) is a useful qualifier — a
self-pay practice has more reason to value marketing. Cheap to grab while you're parsing.

### L-c. Tool artifact, not a site behaviour — don't code around it
While scraping via the browser extension, a couple of profile fetches returned
`[BLOCKED: Cookie/query string data]` (notably `petra-daum`, twice). That is the **browser-MCP
tool's** own response filter, not the FSP site. A server-side `fetch` won't hit it — don't add
retry logic for a phantom.

---

## The "FSP-in-title ⇒ findable" assumption is only ~62% true (the big one)

Our live numbers and your run agree: **~38% of valid FSP holders are NOT in the searchable
Psyfinder.** Confirmed not-listed despite valid titles + own websites: Hedwig Bieri, Heike Hari,
Birgit Quennoz, Theo Matter, Tamara Klain Guti, Maria Zünd, Claudia Schmid-Schüller, Kathrin Bollok,
Ruth Luchsinger, Claudia Rederer, Andrea Hugentobler, Nicole Leu, and others. They suppress their
own search listing. So:
- The resolver **must** return null cleanly for them (C1 makes this safe), and the row is marked
  `availability_status = unknown` + a note like "kein Psyfinder-Profil auffindbar".
- For these, contact/website still come from other sources (their own site, the XLSX) — don't blank
  those columns just because the FSP profile is missing.
- **FMH psychiatrists are a separate register** (`doctorfmh.ch`) and structurally have **no**
  availability field — never search FSP for them; leave availability `unknown` by design.

---

## Appendix A — rewritten `foldName` + `resolveFspSlug` (drop-in for Part 3)

```
FUNCTION foldName(s) → { first, rest, all }
  s = lowercase(s)
  // BARE-VOWEL fold — never ä→ae / ö→oe / ü→ue
  map: ä→a ö→o ü→u ß→ss  é è ê ë→e  à â ä→a  ô ö→o  î ï→i  û ü→u  ç→c  ñ→n  ' →(drop)
  s = camelCaseSplit(s)                 // "SavariaPraxis" → "savaria praxis"
  drop title tokens:  dr med phil lic prof dipl msc ma mas fsp fmh eidg
  truncate at first practice-suffix token:
       praxis beratung zentrum gmbh ag institut ambulatorium gemeinschaftspraxis psychotherapie
  ws = split(s) on whitespace/comma                       // ["daniela","frei-pirovino"]
  first = ws[0]
  restRaw = ws[1..]
  // expand hyphenated surname tokens into pieces too:
  rest = flatten(restRaw + each restRaw token split on '-')   // ["frei-pirovino","frei","pirovino"]
  RETURN { first, rest: unique(rest), all: unique(ws + rest) }

FUNCTION scoreSlug(slug, first, rest) → number | null
  parts = slug.split('-')                                  // ["ruth","elisabeth","kohli"]
  surnameHits = count(t in rest where t in parts)
  IF surnameHits == 0            → null                    // no surname overlap
  IF first NOT in parts          → null                    // ◀ SAFETY GATE (C1)
  score = 10 + 3*surnameHits
  IF slug matches /-\d+$/        → score -= 2              // "-1" disambiguator: valid, rank lower
  RETURN score

FUNCTION pickBest(slugs, first, rest) → slug | null
  scored = [ [s, scoreSlug(s,first,rest)] for s in slugs ]  keep score≠null,  sort desc by score
  IF scored empty                       → null
  IF scored.length == 1                 → scored[0].slug
  IF scored[0].score - scored[1].score ≥ 3 → scored[0].slug
  ELSE                                  → null              // ambiguous → not-listed, don't fabricate

FUNCTION resolveFspSlug(name, town?, signal) → slug | null
  { first, rest, all } = foldName(name)
  IF rest is empty               → null                    // need first + ≥1 surname
  s1 = harvest("/de/psyfinder-map?search=" + join(all," "))   // raw HTML, regex /de/psyfinder/<slug>
  IF pickBest(s1, first, rest)   → RETURN it
  IF town:
     s2 = harvest("/de/psyfinder-map?search=" + rest[0] + " " + town)
     IF pickBest(s2, first, rest)→ RETURN it
  IF s1 empty:
     s3 = harvest("/de/psyfinder-map?search=" + rest[0])
     IF pickBest(s3, first, rest)→ RETURN it
  RETURN null
```

Why the gate is worth its false-negatives: a missed real person becomes an honest
"not listed" row (recoverable, visible in the unresolved report). An accepted wrong person
becomes a confident-looking record with someone else's phone, email and availability —
which is the failure you can't see and will act on. Optimise against the second.

## Appendix A2 — `deriveAvailability` (corrected, Part 1)

```
PRECONDITION: html came from a /de/ URL (C3).

FUNCTION deriveAvailability(raw) → { status, label, raw }
  norm = lowercase(raw.replace(\u00a0,' ')).trim()         // fold non-breaking spaces (C4 nuance)
  IF norm == ''                       → unknown, '', ''    // field ABSENT ≠ closed
  IF norm includes 'keine neuen'      → closed,  'Keine neuen Kunden'
  IF norm includes 'weniger als zwei' → open,    '< 2 Wochen Wartezeit'
  IF norm startsWith 'verfügbar'      → open,    'Verfügbar'
  IF norm includes 'zwei bis vier'    → limited, '2–4 Wochen Wartezeit'
  IF norm includes 'mindestens vier'  → limited, '≥ 4 Wochen Wartezeit'
  ELSE → unknown, raw, raw  AND log("unrecognised availability: "+raw)   // locale leak or new phrase
```
Tiers → chip colour: open green · limited amber · closed red · unknown grey.

## Appendix B — field extraction recipe (what actually worked)

```
doc  = DOMParser(html)
text = doc.querySelector('main').innerText.replace(\u00a0,' ')
field(LABEL) = match(text, /^\s*LABEL\s*\n+([^\n]+)/im)?.[1].trim() ?? ''
  // value is the line FOLLOWING a line that IS the label — anchors VERFÜGBARKEIT
  // away from ONLINE-BERATUNG (C4). Match VERFUGBARKEIT too (no-umlaut render).
labels = TELEFON · E-MAIL-ADRESSE · WEBSITE · VERFÜGBARKEIT · ONLINE-BERATUNG · ABRECHNUNG
name = doc.querySelector('title').textContent.split(' - ')[0].trim()
  // NB: main.innerText's first content line is the nav label "Wer bezahlt was?" — do NOT use it for the name
slug = (already known from harvest/resolve)
```

## Appendix C — validation fixtures (write these as tests)

Resolve + availability tier (all verified live):
```
Karin Hörhager        → karin-horhager          open    (< 2 Wochen)
Maria Rothen          → maria-rothen             limited (2–4 Wochen)
Sara Michalik-Imfeld  → sara-michalik-imfeld     closed  (Keine neuen Kunden)
```
Fold / slug-shape edge cases (all verified):
```
Daniela Frei-Pirovino → daniela-frei             (compound surname TRUNCATED to first element)
Emilia Trebacka-Rüedin→ emilia-trebacka          (trailing surname dropped + ü→u)
Ruth E. Kohli         → ruth-elisabeth-kohli      (middle initial EXPANDED in slug)
Nicole Klinger-Guélat → nicole-klinger-guelat     (é→e, hyphen kept)
Martin Brunner        → martin-brunner-1          (digit disambiguator; -2 score, still valid)
```
Must return `null` (not-listed — resolver must NOT mis-assign):
```
Maria Zünd            → search yields timothee-zund / annika-zund   → null   (first-name gate)
Theo Matter           → search yields milena-matter-meisser         → null
Hedwig Bieri          → search yields other Bieris                  → null
Birgit Quennoz        → "Kein Psychologe gefunden"                  → null
```
Website classification:
```
app.aepsy.com/t/...   → LEAD (booking widget, not own site)
*.jimdofree.com       → LEAD (free builder)
pppraxis-kaiserstrasse.ch → own-site but SHARED (soft signal)
```

## Appendix D — operating notes carried over from the working sessions
- Persist after every batch; match rows by name; idempotent re-runs (L6).
- Server-side fetch (node/python) avoids the renderer-freeze class entirely — that was a
  browser-in-page constraint (chaining >~8 fetches in one page-eval froze the tab). Your
  concurrent-worker design is already the right model; just add M2's backoff.
- `web_search`-per-name is a last-resort fallback only: ~4–5k tokens of mostly-noise per query,
  ~1 usable profile. Use the register search, not the open web.
- One profile = up to two lookups: resolve the slug, then fetch the profile. Don't collapse them.
