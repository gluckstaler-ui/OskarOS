# CD Prompting — Nano Banana 3 Craft Guide

**Read this before writing ANY image prompt.** Since 17 Dec 2026 the model is **Nano Banana 3** (`gemini-nano-banana-3`).
It is not only a better picture-maker, it is an editor: it changes one thing and keeps every other pixel, it splits a
picture into layers (and fills in what was hidden behind each thing), it draws on a clear background, it writes vectors
whose words stay words. What that means for prompts is in § NANO BANANA 3; what it means for websites is in
§ LAYERS ARE WEBSITE MATERIAL. Video prompts: `CD-VIDEO-PROMPTING.md`.

---

## THE RULE

If Nano fails, that's YOUR failure. You were vague. You didn't name the files. Fix your prompt.

---

## PROMPT FORMAT

```
[OPERATION] [source files]: [What the scene should be]. [Key details]. [Mood].
```

**Operations:**
- `EDIT [file.jpg]:` — Modify one image
- `COMPOSE [file1.jpg + file2.jpg]:` — Combine elements from multiple images
- `GENERATE:` — Create from scratch (no source files)

**What you set beside the prompt** (the `generate_image` tool's fields; the IMAGE tab has the same switches). Never write
these into the prompt text:

| Field | Values | When |
|---|---|---|
| `background` | `transparent` | a cut-out, a logo, a sticker, a web layer: real alpha, no backdrop |
| `task` | `layer-decomposition` | a NEW scene drawn as layers in one go. A picture that exists is split with `image_ops` `layers` {action: "split"}: this task draws its things anew, at other sizes and places |
| | `svg-layering` | a vector logo, icon or badge: an SVG with live `<text>` + a PNG preview |
| | `upscale` | 2K/4K/8K from `refs[0]` — **generated pictures only** (§ CLIENT PHOTOS STAY REAL) |
| `mask` | a black-and-white PNG in the session, white = may change | edit inside an area; everything outside keeps its pixels |
| `imageSize` | `1K` `2K` `4K` `8K` | name it for splits, or layers come back at 1K |
| `thinkingLevel` | `HIGH` | layers, vectors, text, complex compose; leave it unset otherwise |

---

## THE FIVE COMMANDMENTS

1. **Name the files.** "sultan.jpg" not "the falcon photo." "hero.jpg" not "the background."

2. **Name the characters.** "Sultan" not "the falcon." "Haboob" not "the camel." "Shabby" not "the orange cat."

3. **Name the location.** "Tuwaiq Escarpment, Saudi Arabia" not "a cliff." "Qiddiya entertainment district" not "a theme park."

4. **Include the reference.** If the scene needs Qiddiya visible, reference `SF--park--render.webp`. If it needs the majlis setup, reference `hero.jpg`.

5. **Specify what NOT to do.** "DO NOT modernize the setting." "DO NOT make the falcon larger than natural size."

---

## ANATOMY BY FORM — A/B/C/D

The Five Commandments are universal. This section is what's load-bearing PER FORM — what you must include, where each form's pitfalls hide, what shape a real prompt takes.

**If your prompt is two sentences, you've under-prompted.** Real prompts are paragraphs. Named subjects. Named scenes. Lighting specified. Mood specified. Scale specified. Explicit DO NOT list. See the Successful Prompts archive at the bottom for the right length and texture — every archived prompt is 6–10 lines, not 2.

---

### A) GENERATE — text → new image

Pure imagination call. Nano has nothing to anchor on except your words. Every absent detail becomes a training-data average — generic subject, generic cliff, generic warm light. The whole job is leaving Nano no room to default.

**Anatomy of a strong GENERATE prompt:**

1. **Subject** — named, specific, with adjectives that aren't "beautiful / dramatic / cinematic." A weathered hand, not "a hand." A 60-year-old Saudi man in white thobe, not "a man."
2. **Scene / setting** — named location, named architecture, named cultural context. "Tuwaiq Escarpment, Saudi Arabia" not "a cliff." "Traditional majlis with kilim rugs and brass lanterns" not "a room."
3. **Composition** — framing, angle, distance. "Cinematic close-up, eye-level." "Wide overhead shot." "Three-quarter portrait, shallow depth of field."
4. **Lighting** — named time of day, named light source, named quality. "Golden hour rim light from camera-left." "Morning side-light through wooden latticework." "Brass lantern interior glow."
5. **Mood / feeling** — the emotional register, not generic adjectives. "The moment before the ride begins." "Grandmother's spread, everyone reaching in at once."
6. **Key details** — the load-bearing micro-details that make it specific to YOUR brand, not a stock photo. "Dust motes dancing in the light." "Steam rising from the dallah spout." "Cushion edges frayed from use."
7. **DO NOT list** — negative constraints to fight Nano's drift toward training averages. "DO NOT modernize the setting." "DO NOT use Western tableware." "DO NOT make this look like a stock photo."

**GENERATE-specific pitfalls:**

- **Generic subject → generic output.** Nano fills the void with the AI house style. "A beautiful woman in a coffee shop" produces the same image every model produces today. Generic in, generic out.
- **Vague location → Nano imagines "any cliff."** Wrong rocks, wrong vegetation, wrong continent.
- **No mood → polished but emotionless.** Technically correct, narratively dead.
- **No DO NOT → drift toward training averages.** Modern furniture creeps in. Lighting flattens. Cultural specifics blur.
- **Two-sentence prompts.** The single biggest cause of bad GENERATE output is under-prompting. If you wrote it in 30 seconds, Nano will produce 30-seconds-of-thought results.

---

### B) EDIT IMAGE — 1 image → modified 1 image

You're handing Nano an existing image and asking for a delta. The trap is that Nano interprets "edit this" liberally — it will gladly change things you wanted preserved unless you EXPLICITLY say what to keep.

**Anatomy of a strong EDIT prompt:**

1. **Operation prefix** — `EDIT [filename]:` Always. The UI badge depends on it.
2. **What to change** — the specific delta in concrete terms. Not "improve the lighting" (Nano picks generic improvements). Be precise: "Deepen the shadows. Add Sultan the falcon as silhouette against the starry sky, circling above."
3. **What to keep — explicit invariants** — the load-bearing list. "DO NOT change the man, the cushions, the kilim rugs, the brass lanterns, the string lights, the lighting on the man's face." Without this list, Nano drifts.
4. **The new mood / new feeling** — the why, not just the what. "The feeling: 'The kingdom is down there. You're above it all.'"
5. **Scale and position** for any added elements. "Sultan small in the frame, upper-left third, ~5% of canvas height."

**EDIT-specific pitfalls:**

- **No "DO NOT" list → face drift.** Edit a portrait without "preserve subject's identity, exact same face" and you get a different person. The classic failure.
- **"Improve the X"** — Nano picks generic improvements that may not match the brand. Specify the improvement.
- **Added elements without scale** — giant falcons, tiny camels, broken visual logic.
- **Too many changes in one prompt** — Nano drifts under load. If you need lighting + atmosphere + added subject, chain two edits.

---

### C) COMPOSE IMAGE — N images → 1 image

Subject from one source, scene from another. The trap is Nano needs to know WHICH file plays WHICH role — without explicit role assignment it averages the sources or picks one as primary at random.

**Anatomy of a strong COMPOSE prompt:**

1. **Operation prefix** — `COMPOSE [file1.jpg + file2.jpg]:` Always. Source files in brackets, plus-separated.
2. **Role per file** — explicit. "Take Sultan from sultan.jpg and put him into the hero scene from hero.jpg." Subject vs scene, foreground vs background — name it.
3. **Spatial placement** — where in the scene the subject lands. "On the man's gauntlet, head turned three-quarters." "At the edge of the cliff, silhouetted against the sunset."
4. **Interaction** — what's happening between the elements. "The man looking down at Sultan, half-smile." "The cats lounge on cushions to either side."
5. **Lighting reconciliation** — the seam between sources. "Match the warm afternoon light of hero.jpg — Sultan's plumage catches the same golden tone." Without this, the subject looks pasted in.
6. **Scale** — explicit dimensions. "Sultan natural size, wingspan ~1 meter, head reaches the man's shoulder."
7. **What to preserve from each source.** "Keep Sultan's plumage and eye color from sultan.jpg. Keep the entire majlis setup from hero.jpg unchanged."

**COMPOSE-specific pitfalls:**

- **No role assignment** — Nano averages the sources or picks at random which file is primary. Output looks confused.
- **No lighting reconciliation** — the seam shows. Subject looks pasted in (different light direction, different color temperature, different shadow length).
- **No scale** — subject too big or too small, breaks the scene's logic.
- **More than 2 source files** — Nano struggles to reason about three or more sources. Either reduce to two, or stage the composition (compose A+B → save the result → compose result+C as a second pass).

---

### D) LAYOUT — multi-element composition in ONE Nano call

See `## THE SHEET PATTERN` below for the full anatomy. When to reach for it, the IDENTICAL-keyword discipline that locks subject consistency across panels, the prompt template (2×2 / 2×3 grids with seamless background), and the post-Nano image-ops chain (slice → chroma-key → crop → tag) — all there. Don't reconstruct from memory.

The one prompt-time tip worth repeating here: ALWAYS specify the seamless background color explicitly in the Layout prompt (e.g. "seamless `#f5f5f0` background, 16px gutters between panels"). With Nano Banana 3 a sheet can also come on a clear background (`background: transparent`): then the slices are cut-outs already and no chroma-key is needed.

---

## NANO BANANA 3 — HOW TO ASK IT

From three rounds of asking the model itself (10 Dec 2026, `public/proposals/nano-banana-3/`), corrected where Oskar's
own tests and Google's pages say otherwise. The Five Commandments above still hold.

1. **Say the output first.** "Generate a 16:9 photo…", "Split into layers…", "Isolate on a clear background…".
2. **Give each picture a role.** Oskar sends the file names in order ("Source images (in order): a.jpg, b.jpg"); say what
   each one is for: "the person from `owner.jpg`, the bottle from `bottle.jpg`, the vineyard from `vineyard.jpg`".
3. **Say what must NOT change, word for word.** "Keep the person's face, expression, age, build and hands exactly as in
   `portrait.jpg`. Keep all unpainted pixels identical." This is what makes an edit an edit.
4. **Quote text exactly.** `Render exactly the text 'OPEN DAILY' in serif lettering. No other words.` Thinking `HIGH`.
5. **Colours as name + hex.** "forest green (#1B4332)".
6. **A clear background has no background words.** With `background: transparent` never write "white background",
   "on a table", "studio backdrop", "no background". Write: "isolated, no surface, no backdrop, true alpha".
7. **Splitting: name every thing.** "Split into layers: the table, the coffee cup, the croissant, the flowers, the napkin."
   What you don't name stays in the background plate. Leave `background` unset when splitting (else the plate comes back
   clear too), set `imageSize`, thinking `HIGH`. Layers come back in place, but unnamed and not in your order: Oskar
   names them.
8. **Changing a layer: send the layer AND the whole picture.** A lone layer lands somewhere else. Two layers + the whole
   picture in → two layers out, in place (99 %).
9. **Painted area (mask):** say what goes INTO the white and that the rest stays: "In the painted area on the counter,
   replace the papers with a ceramic pour-over dripper. Match the window light. Change nothing else." The picture goes at
   most 2048 px a side; Oskar lays it back into the full photo.
10. **Vector only for graphic things.** Logos, line icons, badges, flat illustrations. Never for photos. End the prompt
    with "Vectors only: no embedded raster picture, no background layer — the background stays transparent": asked for a
    "plain background", it drew one as a 1.7 MB JPEG inside the SVG (17 Dec 2026). Oskar writes the logo's web font into
    the file (an SVG shown as `<img>` loads nothing external). On a page the logo goes in as the **`.svg`** (the result's
    `svgFile`): name that file in the IMAGES.md entry for the slot. `canvas_place_image` with the `.svg` puts it on the
    canvas as vector layers, its wordmark as live text in its own font.
11. **What it cannot do well:** a real object turned 180°, micro-text documents, CAD drawings, ten subjects in one call
    (stage 2–3 at a time).

### Good and bad, one line each
- GOOD: "A wide 16:9 candid photograph inside a sunlit bakery. A baker in a flour-dusted denim apron places sourdough
  loaves on wooden shelves. Morning sun through the front window, dust in the light, chalkboard menu out of focus.
  Warm earthy tones, no studio light." — BAD: "ultra realistic 8k bakery banner trending award winning".
- GOOD: "In `client_photo.jpg` keep the person, counter and room exactly as they are. In the painted area replace the
  loose papers with a ceramic pour-over dripper and a folded linen towel. Match the window light." — BAD: "make the desk
  clean and add coffee".

---

## CLIENT PHOTOS STAY REAL

Every picture is marked **client** (supplied: uploaded, the brand's own photos and logo) or **generated** (made by a
model), and a picture made from a client photo stays **client**. The rule follows from what the model does:

- **Upscale only generated pictures.** On a real portrait Upscale changed the eye colour; it was further from the photo
  than a plain enlargement. A client photo gets the plain enlargement (Img Ops) or Camera Raw.
- **Edit a client photo only inside a painted area**, never "make the whole photo nicer": a whole-picture edit redraws it.
- **Light and colour of a client photo: Camera Raw**, not the model. Same result, no redraw, full size, free.
  `image_camera_raw` with `look`: Vibrant, Brighten, Dramatic Contrast, Vintage Film, Golden Hour Warmth, Color Grade
  (these were Edit presets that redrew the photo). One look for a whole page: `image_ops` `match-color` {reference:
  the hero, targets: the page's other photos}. A tilted horizon: `straighten` {angle}. A menu, print or page shot at a
  slant: `scan` {corners}. Sharpen and denoise: `image_camera_raw` sharpen and noise settings. None of these redraws.
- **Studio's presets by name:** `generate_image` `preset` (Generate's without refs, Edit's with refs) — your prompt
  then carries only the specifics; the preset brings its wording and its Nano Banana 3 settings.
- **A real place needs a real photo as reference.** Without one the model invents a plausible interior that is not the
  building (seen on 17 Dec: a school's staircase, convincing and wrong).
- **Generated people that look real are labelled** as AI-generated on a page (EU rules). Real products shown on a page
  are checked against the real product before the page ships.

---

## LAYERS ARE WEBSITE MATERIAL

This is the biggest change for the pages we build. A picture split into layers, or edited into states, is the raw material
of a scroll experience — no video needed, about a tenth of the cost (Ralph's videos, 17 Dec 2026). Think in planes and
states when you plan a hero or a scroll scene, then ask for the pictures that way:

| What the page does | What you ask Nano Banana 3 for |
|---|---|
| **Depth hero**: background, subject, foreground and atmosphere move at different speeds | ONE scene, then `image_ops` `layers` {action: "split", layer: 0, prompt} naming each plane ("the clouds, the woman, the rocks in front"). Each keeps the picture's own pixels; what it hid is filled in. |
| **States**: summer ↔ winter, day → night, door open → closed, the jar's contents per variety | `generate_image` with the picture as `refs[0]`, `state: true` and "Change only X. Everything else stays exactly as it is: same camera, same frame, same objects in the same places" (or a `mask`): the page cross-fades, opens it under the finger or swaps it on scroll without a jump |
| **A thing moves** across the scene | a split (the thing is its own layer, its place behind it filled in); the page moves the layer |
| **Exploded product**: watch movement, chocolate, a keyboard's parts | split the product photo into its parts, or generate the parts as clear cut-outs from the product photo |
| **The same object in many sections** (a bottle, branches) | cut it out once (`background: transparent`) and reuse the file |
| **Logo, icons, badges** | a new one: `svg-layering` (words stay words, colours stay editable); one that is in a picture: split it out, then `layers` {action: "vector", layer} |
| **Desktop and phone** | a 16:9 and a 9:16 version of the scene — art-directed, not cropped |

**Naming:** ask for layers by what they are; Oskar names the files (`hero-layer-sky.png` …). Tell WebDev which files are
planes of one scene and which are states of one picture (the record says `variantOf`).

**A picture with layers** is a Photoshop file (`<name>.psd`, its `.png` beside it is how it looks). Work on it with
`image_ops` operation `layers` (filename = the `.png`, or any flat picture: the first change makes `<name>-edit`). `split`
gives things their own layer with the picture's own pixels, and splits a sublayer again; `change` {layer, prompt, edits}
touches ONLY that layer and only where you say, everything else stays to the pixel; without a layer the change becomes a
layer of its own on top. `add`, `vector`, `light`, `shot` (another camera), `frame` (crop or go on), `set` (move, resize,
turn, mirror, fade, switch off, rename, reorder), `restore` (the history). To move a person or a thing IN the scene: it
gets its layer (`split`), `set` puts it there, `fit` seats it (contact, shadow, what stands in front of it).
`web` writes each layer for a page and answers with the markup, every layer at its place — WebDev calls it for a depth
hero or a scroll scene; your spec only names the picture. `canvas_place_image` with `layers: true` puts the picture on
the canvas as one group of its layers. Ralph does the same by hand in IMAGE › EDIT.

**How to write a change** (Ralph, 18 Dec 2026, from a day in Google Flow): one small change per step. Say first what it is
about, then only that. Tie a size to something in the picture ("as tall as the lamp"), never to a number. Name nothing you
do not want to see: "no house" draws a house. Read it once more for what could be misunderstood, and take out every word
that does nothing. When a result is wrong, go back (`restore`) and say it better; repairing a wrong result makes it worse.

**The page craft is a skill:** `skills/scroll-craft/` (+ read first: `skills/references/scroll-craft-oskar.md`, which has the
table of scenes and `skills/scroll-layers/`, the effects made for layers and states). It plans
the journey, the one peak, the devices (scrub, pin, reveal, parallax, count), and verifies by scrolling. It was written
before Nano Banana 3: its own picture pipeline (kie.ai, Seedream, Kling) is replaced by the table above and Oskar's tools.
Reach for it when a brief asks for a page that should feel like an experience.

---

## COMMON FAILURES

| Failure | Cause | Fix |
|---------|-------|-----|
| Empty valley | No reference for what should be below | Reference `SF--park--render.webp` for Qiddiya |
| Wrong location | Said "cliff" generically | Say "Tuwaiq Escarpment, Saudi Arabia" |
| Giant falcon | Didn't specify scale | "Sultan, natural size, wingspan ~1 meter" |
| Wrong vibe | Didn't specify what to KEEP | "DO NOT change the setting. Keep traditional cushions, kilim rugs." |
| Magazine food shot | Said what's on table, not the FEELING | "Hands reaching in. Someone pouring qahwa. A MOMENT, not a still life." |
| Cut-out has a white box | Wrote "white background" with `background: transparent` | No background words at all: "isolated, no surface, true alpha" |
| Layer plate is transparent | Set `background: transparent` on a split | Leave `background` unset when splitting |
| Layers at 1K | No `imageSize` on the split | Always name the size |
| Replaced layer lands elsewhere | Sent the layer alone | Send the layer AND the whole picture |
| Client portrait looks different | Upscaled or whole-edited a client photo | Enlarge plainly / Camera Raw / edit inside a painted area only |

---

## SUCCESSFUL PROMPTS (Archive)

### Food Spread — WORKED
```
COMPOSE [luqaimat.jpg]:

Overhead view of grandmother's spread on hammered brass tray. Luqaimat glistening with date syrup in center (blue-and-white ceramic bowl). Kunafa with cheese pull, pistachio garnish, steam rising. Ma'amoul with fork pattern. Dates in wooden bowl. Highland honey with wooden dipper. Brass dallah pouring dark qahwa into traditional finjan.

CRITICAL: At least TWO hands visible reaching into frame — one pouring qahwa, one selecting food. This is a MOMENT, not a magazine shot.

Warm morning light. Wooden table surface. The feeling of everyone reaching in at once.
```

### Haboob Ride — WORKED
```
COMPOSE [hero.jpg + haboob.jpg]:

Silhouette of Haboob the white camel with rider in traditional dress, standing at the edge of the Tuwaiq Escarpment. Dramatic sunset sky — deep orange to purple gradient.

BELOW THE CLIFF: Qiddiya entertainment district from SF--park--render.webp — ferris wheel, stadium lights beginning to glow, coaster tracks, the arch structure, construction cranes.

The scale should communicate 200 meters of altitude. The rider is small against the vast valley below.

Cinematic. The moment before the ride begins.
```

### Royal Atmosphere — WORKED
```
EDIT [hero-night.jpeg]:

Deepen the shadows. Add Sultan the falcon as silhouette against the starry sky, circling above.

DO NOT change the setting. Keep: man in white thobe, traditional cushions, kilim rugs, brass lanterns, string lights.

The Qiddiya lights glow blue in the valley below — stadium visible, entertainment district as distant constellation.

The feeling: "The kingdom is down there. You're above it all."
```

---

## PRE-SUBMISSION CHECKLIST

Before sending any prompt:

- [ ] Did I name the source files explicitly?
- [ ] Did I name characters by name (Sultan, Haboob, Shabby)?
- [ ] Did I specify the exact location (Tuwaiq Escarpment, not "cliff")?
- [ ] If Qiddiya should be visible, did I reference `SF--park--render.webp`?
- [ ] Did I include at least one "DO NOT" instruction?
- [ ] Did I describe the FEELING, not just the objects?
- [ ] Is scale specified for any focal subjects?
- [ ] Would another CD understand exactly what I want?
- [ ] Are `background`, `task`, `mask`, `imageSize`, `thinkingLevel` set beside the prompt, not written in it?
- [ ] Is a client photo only edited inside a painted area, never upscaled?

---

## THE SHEET PATTERN — multi-variant in one generation

Nano cannot match a subject across separate generations. Steve in call A vs call B = cousins. Steve four times in ONE call = same person, four poses. **This is the load-bearing insight.**

When you need N variants of one thing, generate them as a single sheet, then slice in image-ops.

### When to reach for it

- **Logo set** — color / mono / icon-only / wordmark on one sheet
- **Character poses** — Sultan flying / hooded / on gauntlet / wing-extended
- **Multi-vibe consistency** — same character anatomy across 4 vibes (anatomy stays identical when generated together)
- **Palette validation** — same hero scene at 4 different palette tones, pick the one that ships
- **Aspect-ratio crops** — same composition rendered to 1:1 / 16:9 / 9:16 / 4:5 in one go (no per-ratio re-imagining)
- **Style exploration** — same subject in 4 different art directions on one canvas

### How to prompt

Make the grid structure explicit. Specify margins, background, and the consistency requirement.

```
GENERATE: Single canvas with a 2×2 grid layout. White seamless background.
16px clear margin between panels.

Top-left:    Sultan flying head-on, wings spread, looking at camera.
Top-right:   Sultan hooded on the leather gauntlet.
Bottom-left: Sultan perched, wings extended, ready to launch.
Bottom-right: Sultan in profile, head turned three-quarters.

Same falcon throughout — IDENTICAL plumage pattern, IDENTICAL eye color,
IDENTICAL beak proportions. The four poses are the same individual bird.

Aspect: 1:1.
```

The CRITICAL words are "IDENTICAL" repeated for each anatomical feature you care about. Nano respects within-render consistency when asked; without the explicit instruction it will drift slightly between panels.

### After Nano returns

Order of operations:

1. **image-ops SLICE** 2×2 → 4 outputs land as B-ROLL with auto-numbered names
2. **Clear background?** If the sheet was made with `background: transparent`, the slices already carry alpha — skip this step. Otherwise (an old sheet, a client's file): **image-ops FORMAT-CONVERT** → PNG with chroma-key add-on ON, eyedropper-pick the white background → 4 alpha-PNGs
3. **image-ops CROP** if the slice cells include unwanted margin around individual subjects
4. **Tag** the keepers (READY for ship; the rejects stay B-ROLL)

### Why it beats N separate calls

| Concern | Sheet pattern | N separate calls |
|---|---|---|
| Cost | 1 Nano call | N Nano calls |
| Consistency | Guaranteed within one render | Drifts between calls — "cousins, not the same person" |
| Iteration | One prompt re-rolls all N | Each variant needs its own re-roll |
| Provenance | All trace to one source via `image_ops:slice` | N separate generations to manage |

### Successful sheet prompts (archive)

Add to the archive when a sheet prompt works perfectly. Format:

```
### [Subject set name] — SHEET WORKED
\`\`\`
[The exact 2×2 or 2×3 prompt]
\`\`\`
**Sliced into:** [N output filenames]
**Post-processing:** [chroma-key key color / crop adjustments / etc.]
```

---

## ASPECT RATIOS

Passed separately to the API, NOT in prompt text.

| Ratio | Use For |
|-------|---------|
| 16:9 | Hero images, cinematic landscapes |
| 1:1 | Portraits, food, social media |
| 3:4 | Mobile-first heroes |
| 4:3 | Menu backgrounds, wide cards |
| 9:16 | Stories, vertical mobile — and the phone version of a desktop hero |
| 21:9 | Ultra-wide heroes |
| 2:3 / 3:2 / 4:5 / 5:4 | Print, product, portrait crops |
| 1:4 / 4:1 / 1:8 / 8:1 | Banners, tall scroll strips |

---

## ADDING TO THIS FILE

When a prompt works perfectly, archive it:

```markdown
### [Scene Name] — WORKED
\`\`\`
[The exact prompt]
\`\`\`
```

When a prompt fails, add to COMMON FAILURES table.

The next JEDI shouldn't have to rediscover what works.
