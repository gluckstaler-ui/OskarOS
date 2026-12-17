# scroll-craft in Oskar — read this before `skills/scroll-craft/SKILL.md`

`skills/scroll-craft/` is Nate Herk's skill as published (v0.3.1, 30 Sep 2026, MIT, pin in its `UPSTREAM.md`). Its craft is
sound and stays: plan a journey with one peak, vary the devices, keep text real, verify by scrolling. It was written
**before Nano Banana 3** (8 Dec 2026), and outside Oskar. Where this page and the skill differ, this page wins.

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
| Step 4 build | WebDev, by `agents/webdev-agent.md`: ONE self-contained HTML file — the engine is inlined (`scrollcraft.css` into `<style>`, `scrollcraft.js` into `<script>`), never edited per page. Every plane and state is an `<img>` with `data-slot` + `data-usage` inside the engine's layer elements (hot-swap and the inline editor need them). |
| Step 5 verify (`shoot.mjs`, Playwright) | The `screenshot` tool with `scroll`: `screenshot({ target, frame: 'desktop', scroll: [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1] })`, then the same with `frame: 'mobile'`. Each position is a picture of the window after the motion settled. Look at every one: dead scroll, a cue that never arrives, text on a bright frame, a hole behind a moving layer. A real phone is still not covered — say so. |

## The pictures: Nano Banana 3 instead of the skill's pipeline
The skill makes stills with Seedream through kie.ai (`scripts/kie.mjs`) and builds its layers by hand: a clean plate
generated separately, cut-outs generated separately, then aligned by measuring ("separately generated layers often need
measured alignment", "a generated checkerboard is not transparency"). Nano Banana 3 does that work in one picture:

| The skill asks for | Ask Oskar for (`generate_image` fields; prompts by `agents/CD-PROMPTING.md`) |
|---|---|
| A clean background plate + cut-outs of subject, foreground, atmosphere (hero-depth steps 1–2) | ONE scene, then `task: layer-decomposition` naming each plane. The plate comes back with the hidden part filled in, each plane as a full-frame layer with real alpha, aligned by construction (steps 3–4: same picture, same perspective, contact points shared). Still check the edges (step 5). |
| A cut-out of the product or a prop | `background: transparent` on the picture with the product — or from the split. |
| The product the same in every shot (`--ref` every time) | Edit the SAME picture: "change only X" or a painted `mask`. The rest stays pixel-identical — this is what makes **states**: summer/winter, day/night, a door open and shut, a jar filled per variety, a lamp on. A scroll or a hover swaps states without a jump. |
| A thing that moves across the scene | Split it out: its layer moves, the place behind it is already filled. |
| Exploded product (parts in the air) | Split the product photo into its parts, or cut out each part from the product photo. |
| A logo, icons | `task: svg-layering`: words stay words. |
| Mobile composition (hero-depth § mobile) | A 9:16 version of the scene, art-directed; split it the same way. |
| A scrub clip (Kling 2.1, 5 s) | Omni Flash: first frame and last frame = two of our stills (a clip that begins and ends on the page's own pictures), 3–10 s, extendable to 40 s. Encode it for scrubbing with the skill's `scripts/encode.sh` (dense keyframes; ffmpeg is on the MacBook, not on the hub). |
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
