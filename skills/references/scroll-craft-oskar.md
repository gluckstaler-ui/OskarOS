# scroll-craft in Oskar — read this before `skills/scroll-craft/SKILL.md`

`skills/scroll-craft/` is Nate Herk's skill as published (v0.3.1, 30 Sep 2026, MIT, pin in its `UPSTREAM.md`). Its craft is
sound and stays: plan a journey with one peak, vary the devices, keep text real, verify by scrolling. It was written
**before Nano Banana 3** (8 Dec 2026), and outside Oskar. Where this page and the skill differ, this page wins.

## One sentence → a finished page (CD's path)

Ralph writes one sentence: "build me a site for …, scrolling, layers". What comes back is one finished, checked page — not
ten directions, wireframes and a choice of vibes. That is this path; the five phases are for brands that need finding.

1. **Read the sentence for facts.** What is sold, the ONE action (order, book, call), real facts (prices, hours, dates,
   place), own photos and logo, the look, the language (the sentence's own), film or pictures only, a site to rework or
   to take as a model. Session uploads count: look at every one.
2. **One card for what is missing**, all of it at once (`tc_discovery`), each question with your proposal as its default, so
   one click is enough. Never ask what the sentence or the uploads say. Never invent a price, an hour, a name, a review:
   what nobody told you stays off the page or is asked here.
3. **Plan the scroll** in `vibe-1-{slug}.md`: the line "It's the site where ___"; the scenes in order, each with its device
   (below), its picture and its real copy; ONE peak; where the action stays in reach. A scene per thing the visitor needs to
   know, six to nine scenes. Vary the devices: not one of them twice in a row.
4. **Make the pictures** (next section): the scenes first, then their layers and states from those same pictures. Look at
   every one before you go on; a state where something else moved, or a product with a wrong label, is made again.
   Independent pictures go out together (two run at a time).
   While they run, write the spec; then wait with `job_status({ wait: 90 })`, again and again, until all are there: you
   stay in this turn until the page stands and you have looked at it. Google is busy at times; the jobs keep trying.
5. **`build_vibe`.** The spec names every file: which picture is split, which are states of which, which film.
6. **Look at the page yourself**: `screenshot` with `scroll` on desktop and phone, and with `pointer` on every scene that
   answers to the cursor. What is wrong goes back to WebDev in one list. Then tell Ralph in three lines what it is, and what
   a person should still check (the real product against its pictures, invented rooms, AI people labelled).

## Scenes and what they are made of

`skills/scroll-layers/` is Oskar's own small engine beside scroll-craft's: what Nano Banana 3's layers and states do on a
page. Its header lists every attribute. Both engines run on one page: scroll-craft has the acts (`data-sc-act`), film,
cues, reveals, counters; a scene inside an act follows that act.

| On the page | Pictures | In the page |
|---|---|---|
| **Depth**: the camera goes into the scene, stones pass in front, clouds drift, everything leans with the cursor | one scene, split naming every plane | `data-ol-push` `data-ol-follow`, clouds `data-ol-float` |
| **Press and hold**: the whole picture becomes summer, let go and it is winter | the scene + `generate_image` with `state: true` | two `ol-set`, `data-ol-hold` |
| **Look inside**: moving over the picture opens a round view into the other state (the closed hive, the cut loaf, the open watch) | the same, "cut open" as the state | `data-ol-lens` — with `data-ol-hold` on the same scene: move looks in, press opens it all |
| **The same jar, another honey**: the product stays put, what is in it and the light change while scrolling | the product once, one `state: true` per variety | one `ol-set` each with `data-ol-at`; the copy beside it by `data-sc-cue` |
| **Day to night, door open to closed, oven off to on** | states | `data-ol-at` |
| **Colour variants on click** | states | `<button data-ol-show>` |
| **Magnifier** | one picture at 4K | `data-ol-magnify` |
| **Exploded / put together**: the watch's parts, the product from its ingredients | the product split into its parts, or each part as a clear cut-out | `data-ol-fly` per part |
| **Gathers from crumbs** | a clear cut-out of the product | `data-ol-particles` |
| **Steam, a person appears on hover** | an extra layer (`image_ops` layers `add`, or a cut-out) | `data-ol-hover` `data-ol-float` |
| **The film the scroll plays**: bee → hive → comb → jar | `generate_video`, first and last frame our own pictures; desktop 16:9, phone 9:16 | `data-sc-act="scrub"` + `<video data-sc-scrub src="…-scrub.mp4">`, the poster under it |
| **The same bottle, the same branches in every section** | one clear cut-out, reused as a file | an `<img>` |

Two pictures for two windows: the 16:9 scene in `ol-frame ol-wide`, the 9:16 one in `ol-frame ol-tall`, in the same
`ol-scene`. The hold and lens scenes work best as two whole pictures (states), depth scenes as layers.

## What the skill gives, unchanged
- Step 0–2: the eight interview topics, the journey, the eight grammars and their bans, the fingerprint gate, the
  feeling curve with ONE peak, one bespoke signature move, the device score (`references/uniqueness.md`, `feel.md`,
  `devices.md`).
- The engine: `engine/scrollcraft.js` + `scrollcraft.css`, driven by `data-sc-*` attributes on real markup (acts `scrub`,
  `pin`, `pan`, `flow`; `reveal`, `parallax`, `count`, …). Vanilla JS, no dependencies; its only network access loads the
  page's own scrub video.
- Taste and its hard rules (`references/taste.md`, SKILL.md § Hard rules): photographic worlds, no scroll cues, no
  `01 / 06` counters, no em dashes, no text baked into pictures, no invented numbers, motion with `transform`/`opacity`.
- `references/hero-depth.md`: dimensional layering as the baseline of a premium hero, choreography, mobile art direction.

## Who does what in Oskar
| Skill step | In Oskar |
|---|---|
| Step 0 interview → `BRIEF.md` | CD, in the session's discovery. The eight topics, the feeling curve, the peak and the "It's the site where ___" sentence go into `CREATIVE-BRIEF.md` under `## Scroll experience`, not a new file. Real facts (prices, hours), the client's own photos and logo, the one action, the language, pictures or film, desktop and phone. |
| Bootstrap (`doctor.mjs`, `workspace.mjs`, `KIE_AI_API_KEY`) | Not used. The session folder is the build folder. |
| Fingerprint registry `FINGERPRINTS.md` | `skills/references/scroll-craft-fingerprints.md` — one registry for all Oskar builds; CD appends one row per scroll build. |
| Step 3 assets | **Nano Banana 3 through Oskar's own tools** — the next section. Video: Oskar's VIDEO tab (Gemini Omni Flash, `agents/CD-VIDEO-PROMPTING.md`). |
| Step 4 build | WebDev, by `agents/webdev-agent.md`: ONE self-contained HTML file. The engines are put in by a script, never typed and never edited per page: empty `<style data-engine="scroll-craft"></style>`, `<style data-engine="scroll-layers"></style>` in the head, `<script data-engine="scroll-craft"></script>`, `<script>ScrollCraft.mount(document)</script>`, `<script data-engine="scroll-layers"></script>` at the end of the body, then `node skills/scroll-layers/inline.mjs public/<session>/<page>.html`. Layers come as finished markup: `image_ops` on the split picture, operation `layers`, `{action:"web"}` — every layer at its place, with `data-slot` + `data-usage`. |
| Step 5 verify (`shoot.mjs`, Playwright) | The `screenshot` tool with `scroll`: `screenshot({ target, frame: 'desktop', scroll: [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1] })`, then the same with `frame: 'mobile'`. Each position is a picture of the window after the motion settled. Look at every one: dead scroll, a cue that never arrives, text on a bright frame, a hole behind a moving layer. Scenes that answer to the cursor: the same position again with `pointer: {x, y}` (lens, magnifier, hover) and `{x, y, press: true}` (press and hold). Click every button. A real phone is still not covered — say so. |

## The pictures: Nano Banana 3 instead of the skill's pipeline
The skill makes stills with Seedream through kie.ai (`scripts/kie.mjs`) and builds its layers by hand: a clean plate
generated separately, cut-outs generated separately, then aligned by measuring ("separately generated layers often need
measured alignment", "a generated checkerboard is not transparency"). Nano Banana 3 does that work in one picture:

| The skill asks for | Ask Oskar for (`generate_image` fields; prompts by `agents/CD-PROMPTING.md`) |
|---|---|
| A clean background plate + cut-outs of subject, foreground, atmosphere (hero-depth steps 1–2) | ONE scene, then `image_ops` `layers` {action: "split", layer: 0, prompt} naming each plane. The plate comes back with the hidden part filled in, each plane as a layer with real alpha and the picture's own pixels, at its exact place (steps 3–4: same picture, same perspective, contact points shared). Still check the edges (step 5). |
| A cut-out of the product or a prop | `background: transparent` on the picture with the product — or from the split. |
| The product the same in every shot (`--ref` every time) | Edit the SAME picture: `state: true` with it as `refs[0]` and "change only X, everything else stays exactly as it is", or a `mask`. The rest stays in place — this is what makes **states**: summer/winter, day/night, a door open and shut, a jar filled per variety, a lamp on. A scroll or a hover swaps states without a jump. |
| A thing that moves across the scene | Split it out: its layer moves, the place behind it is already filled. |
| Exploded product (parts in the air) | Split the product photo into its parts, or cut out each part from the product photo. |
| A logo, icons | `task: svg-layering`: words stay words. |
| Mobile composition (hero-depth § mobile) | A 9:16 version of the scene, art-directed; split it the same way. |
| A scrub clip (Kling 2.1, 5 s) | `generate_video`: first frame and last frame = two of our stills (a clip that begins and ends on the page's own pictures), 3–10 s, up to 40 s without a last frame. It comes back already cut for scrubbing (`…-scrub.mp4` + `…-poster.webp`; on the hub, which has no ffmpeg, only as filmed). |
| Text in a picture | Never for page copy (the skill's rule stands). Nano Banana 3's text is for logos and mockups. |

Costs (measured 10 Dec 2026): a picture at 2K about $0.05; a split $0.23 and two minutes; a state edit like a picture.
A page made of pictures and layers costs a tenth of one built on video — and scrolls as well (Ralph's videos, 17 Dec).

## Honesty, in Oskar's words
- A client's photo stays the client's: edited only inside a painted area, never upscaled, light and colour in Camera Raw
  (`CD-PROMPTING.md` § CLIENT PHOTOS STAY REAL). Their logo stays their file.
- A real place needs a real photo as reference; without one the model invents a plausible interior that is not the building.
- Generated people that look real are labelled on the page as AI-generated.

## When to reach for it
A brief whose page should feel like an experience: a depth hero, scroll scenes, products that change as you scroll, a
story told by scrolling. Not for working surfaces (dashboards, the CRM) and not when the brief asks for a plain page.
