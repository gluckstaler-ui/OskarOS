/**
 * Capability tools (Tier S/A/B of Phase 2 MCP refactor — 2026-04-30).
 *
 * Unlike the Family-1 submit/report tools (pure ack), these RPC tools do
 * real work: fire Nano Banana, capture a Playwright screenshot, publish a
 * snackbar event, ask the user a synchronous question, patch HTML in place,
 * lint a vibe for brand compliance, run Sharp pipelines, etc.
 *
 * Each handler POSTs to a dedicated /api/mcp/{slug} route that does the work
 * and returns a structured result.
 *
 * Per-agent permissions (tier S = mostly all agents; A/B = mostly CD-only):
 *   Tier S: generate_image (CD), screenshot (CD/WebDev),
 *           snackbar (all), modal (all)
 *   Tier A: apply_patch (CD), list_assets (CD/WebDev),
 *           find_assets (CD), session_meta (all),
 *           lint_brand_compliance (CD/WebDev)
 *   Tier B: image_ops (CD), vibe_diff (CD)
 *
 * Permission scoping is enforced at SPAWN time via --allowed-tools (see
 * lib/mcp-config.ts). The MCP server serves all tools; the CLI flag gates.
 */
import { getText, postJson } from './api-client.js';
export const CAPABILITY_TOOL_DEFINITIONS = [
    // ── Tier S: generate_image ────────────────────────────────────────────
    {
        name: 'generate_image',
        description: 'Fire Nano Banana directly without waiting for the user to click Generate. ' +
            'Use after writing a prompt (or after the user agrees you should generate). ' +
            'Refs are filenames already in the session folder (matches Image Mode). ' +
            'Slot is optional — sets the suggested role for the new image. ' +
            'Returns the new filename + saved path + Nano\'s self-description. The ' +
            '`image_ready` event-bus publish (existing pipeline, Phase 1) still ' +
            'fires so the user sees the snackbar.',
        inputSchema: {
            type: 'object',
            properties: {
                prompt: { type: 'string', description: 'Nano Banana prompt. With a preset: only the specifics (what, where, the brand) — the preset brings its own wording.' },
                preset: { type: 'string', description: "A preset of IMAGE by its label, as Ralph's pills: without refs one of Generate's (e.g. \"Hero Banner\"), with refs one of Edit's (e.g. \"Remove Object\", \"Golden Hour\"). Its wording takes your prompt as the specifics, and its Nano Banana 3 settings (task, background, size, thinking) apply unless you set them. An unknown label answers with the list. Tone looks are image_camera_raw `look`, not presets." },
                ratio: {
                    type: 'string',
                    enum: ['1:1', '16:9', '9:16', '3:4', '4:3'],
                    description: 'Aspect ratio. Default 16:9 if omitted.',
                },
                refs: {
                    type: 'array',
                    items: { type: 'string' },
                    description: 'Optional reference image filenames in the session folder. The server ' +
                        'loads them, base64-encodes, and passes them to Nano. Names must already ' +
                        'exist on disk; missing files cause the tool to error before the API call.',
                },
                slot: {
                    type: 'string',
                    description: 'Optional vibe slot the image targets (e.g. "hero", "menu-bg"). Becomes ' +
                        'the `purpose` field in IMAGES.md.',
                },
                imageSize: {
                    type: 'string',
                    enum: ['1K', '2K', '4K', '8K'],
                    description: 'Output resolution (Nano Banana 3 supports up to 8K; default 2K).',
                },
                background: {
                    type: 'string',
                    enum: ['auto', 'opaque', 'transparent'],
                    description: 'Use "transparent" for native RGBA PNG cutouts/logos/stickers.',
                },
                task: {
                    type: 'string',
                    enum: ['generate', 'upscale', 'layer-decomposition', 'svg-layering'],
                    description: 'NB3 task: "generate" (default), "upscale" (faithful 2K/4K/8K upsampling of refs[0]), ' +
                        '"layer-decomposition" (splits refs[0] into an inpainted background + one aligned RGBA layer per thing you name), or ' +
                        '"svg-layering" (editable layered SVG with live <text> + PNG preview).',
                },
                thinkingLevel: {
                    type: 'string',
                    enum: ['MINIMAL', 'MEDIUM', 'HIGH'],
                    description: 'NB3 reasoning depth (HIGH for typography/layouts/decomposition, MINIMAL for fast drafts/upscale).',
                },
                mask: {
                    type: 'string',
                    description: 'Edit inside a mask: filename of a black-and-white PNG in the session folder, the size of refs[0] — white may change, black stays as it is. refs[0] is the picture edited. Everything outside the white keeps its pixels.',
                },
                state: {
                    type: 'boolean',
                    description: 'true: the result is a STATE of refs[0] — the same picture with one thing changed (winter → summer, closed → open, the jar with another honey). It keeps that picture\'s frame and size and is recorded as its state, so a page can open, cross-fade or swap the two (skills/scroll-layers). Say what changes and "everything else stays exactly as it is".',
                },
                packPsd: {
                    type: 'boolean',
                    description: 'Also write the result as a Photoshop .psd (layers named). Not needed for layers: image_ops "layers" {action:"psd"} writes it any time.',
                },
                defringe: {
                    type: 'boolean',
                    description: 'Run PhotoCraft alpha edge color decontamination on transparent PNG output.',
                },
            },
            required: ['prompt'],
        },
    },
    // ── Tier S: generate_video (18 Dec 2026) ─────────────────────────────
    {
        name: 'generate_video',
        description: 'Film what a page scrolls through (Gemini Omni Flash, the VIDEO tab\'s model): the bee flies into the hive, honey runs ' +
            'into the jar. Returns a jobId; job_status has {filename, scrub, poster}: `scrub` is the film cut for scrolling ' +
            '(dense keyframes, no sound) for <video data-sc-scrub>, `poster` its first frame. Start and end on our own pictures ' +
            '(first, last) so the film meets the page without a jump, or show the thing it must keep (refs). About $0.10 a second ' +
            'at 720p, $0.15 at 1080p: one film a page, none when the brief says pictures only. Prompting: agents/CD-VIDEO-PROMPTING.md.',
        inputSchema: {
            type: 'object',
            properties: {
                prompt: { type: 'string', description: 'What happens, in order, as one camera move. One continuous shot: a cut jumps under the scroll.' },
                first: { type: 'string', description: 'First frame: a picture of the session.' },
                last: { type: 'string', description: 'Last frame (needs first; 10 s or less).' },
                refs: { type: 'array', items: { type: 'string' }, description: 'Pictures of what must look the same (the jar, the logo). Not together with first/last.' },
                ratio: { type: 'string', enum: ['16:9', '9:16'], description: '16:9 for desktop, 9:16 for the phone. Default 16:9.' },
                seconds: { type: 'number', description: '3–40, default 8. Above 10 it is made in parts.' },
                resolution: { type: 'string', enum: ['720p', '1080p'], description: 'Default 720p.' },
                name: { type: 'string', description: 'File name without extension, e.g. "bienenflug".' },
            },
            required: ['prompt'],
        },
    },
    // ── Tier S: screenshot ────────────────────────────────────────────────
    {
        name: 'screenshot',
        description: 'Render a page and return the actual visual output as an image. ' +
            'Replaces the "read HTML and pretend that\'s verification" failure mode. ' +
            'Target accepts THREE forms: ' +
            '(1) vibe slug — "vibe-3" → resolves to vibe-3-*.html inside the session folder; ' +
            '(2) vibe filename — "vibe-3-the-deployment.html"; ' +
            '(3) root-relative path — "/admin.html" OR a Next.js route like "/crm" — for ' +
            'global pages outside any session. Use "/crm" to audit the live React CRM ' +
            '(deck, lead list, detail) — server-rendered routes work, not just public/* files. ' +
            'Frame controls viewport (default desktop). Screenshots accumulate in ' +
            '`public/{session}/screenshots/` and are wiped by Order 66 on session close.',
        inputSchema: {
            type: 'object',
            properties: {
                target: {
                    type: 'string',
                    description: 'Vibe slug ("vibe-3"), filename ("vibe-3-the-deployment.html"), or ' +
                        'root-relative path with a leading slash — a static file ("/admin.html") ' +
                        'OR a Next.js route ("/crm") for pages outside the session folder.',
                },
                frame: {
                    type: 'string',
                    enum: ['mobile', 'tablet', 'desktop'],
                    description: 'Viewport size. Default desktop (1280x800).',
                },
                scroll: {
                    type: 'array',
                    items: { type: 'number' },
                    description: 'A scroll page has no single state: positions 0…1 of the page (e.g. [0, 0.2, 0.4, 0.6, 0.8, 1]); each becomes a picture of the window at that position once the scroll motion has settled. Without it: one full-page picture.',
                },
                pointer: {
                    type: 'object',
                    description: 'With scroll: puts the cursor into the window at every position, so what answers to it is in the picture — a lens, a magnifier, steam on hover. {x, y} are 0…1 of the window; press: true holds the button down (press and hold → the other state). Take the same position without it to compare.',
                    properties: { x: { type: 'number' }, y: { type: 'number' }, press: { type: 'boolean' } },
                },
            },
            required: ['target'],
        },
    },
    // ── Tier S: snackbar (fire-and-forget) ────────────────────────────────
    {
        name: 'snackbar',
        description: 'Speak unprompted to the user via a snackbar. Fire-and-forget: no return ' +
            'value. Uses the SAME UI as every other snackbar in the app (image ' +
            'pipeline, hot-swap, etc.). Severity drives color + default persistence:\n' +
            '  • info     → blue,      auto-dismiss 5s\n' +
            '  • success  → green,     auto-dismiss 5s\n' +
            '  • progress → cyan,      sticky (an op is in flight; dismiss when done)\n' +
            '  • warning  → yellow,    sticky\n' +
            '  • error    → red,       sticky\n\n' +
            '`sticky` is ORTHOGONAL to severity. Pass sticky:true to keep info/success ' +
            'visible; pass sticky:false to auto-dismiss warning/error/progress. Fire ' +
            'whenever you want — there is no penalty for snackbar volume. For questions, ' +
            'use `modal`.',
        inputSchema: {
            type: 'object',
            properties: {
                text: { type: 'string', description: 'Snackbar message.' },
                severity: {
                    type: 'string',
                    enum: ['info', 'success', 'progress', 'warning', 'error'],
                    description: 'Default `info`. `info`=blue, `success`=green, `progress`=cyan, ' +
                        '`warning`=yellow, `error`=red. `warn` is accepted as an alias for ' +
                        '`warning` for back-compat.',
                },
                sticky: {
                    type: 'boolean',
                    description: 'Override the per-severity default. true → stay until dismissed; ' +
                        'false → auto-dismiss after 5s. Defaults: info/success auto, ' +
                        'progress/warning/error sticky.',
                },
            },
            required: ['text'],
        },
    },
    // ── Tier S: modal (synchronous question with options) ──────────────
    {
        name: 'modal',
        description: 'Ask the user a question with discrete options. Synchronous from your POV: ' +
            'this tool blocks until the user picks (or 10 minutes pass, in which case ' +
            'it returns the cancel sentinel "__cancelled__"). Use for: "you have three ' +
            'vibes failing AA contrast, want me to fix?" / "should I commit this prompt ' +
            'or keep iterating?" / "OK to ship the deck as-is?" Returns the chosen option ' +
            'string (or "__cancelled__"). Do NOT use this in a tight loop — it blocks the ' +
            'agent until the user responds.',
        inputSchema: {
            type: 'object',
            properties: {
                question: {
                    type: 'string',
                    description: 'The question to display in the modal.',
                },
                options: {
                    type: 'array',
                    items: { type: 'string' },
                    minItems: 2,
                    description: 'Discrete option strings. The user picks one. Returned verbatim.',
                },
            },
            required: ['question', 'options'],
        },
    },
    // ── Tier A: session_meta ─────────────────────────────────────────────
    {
        name: 'session_meta',
        description: 'Snapshot of the entire session in one call. Returns vibesBuilt, vibesPending, ' +
            'imagesByStatus histogram, deckFiles, brokenRefs (IMAGES.md entries pointing ' +
            'to missing files), and currentPhase (discovery/vibes/final/unknown). Cheap — ' +
            'no Sharp, no JSDOM. Call this at the start of any decision rather than ' +
            'reading six files separately.',
        inputSchema: { type: 'object', properties: {} },
    },
    // ── Tier A: list_assets (state index — no thumbnails) ────────────────
    {
        name: 'list_assets',
        description: 'State index of every image in the session. Returns metadata only — NO ' +
            'thumbnails, NO base64. If you need to look at a file, FileRead it (Claude ' +
            'is multimodal; the actual file beats a 160px shrink). Per-asset shape: ' +
            'filename, status, broken, sizeKB, dimensions ("WxH"), aspectRatio ("W:H"), ' +
            'mtime, vibeUsage (["vibe-3:hero", "vibe-7:portrait"]), cdNote (one line ' +
            '≤120 chars from IMAGES.md), layers (names back to front when the picture is split: image_ops ' +
            '"layers" {action:"web"} gives them as page markup), variantOf (it is a STATE of that picture: same ' +
            'frame, one thing changed — a page cross-fades, opens or swaps the two). A layered picture is one row; ' +
            'its layer files are not listed. Filters: tag, vibe, broken (true=isolate dead ' +
            'refs), usedIn (false=orphans on disk with zero HTML refs). Paginated: ' +
            'limit default 50, max 200. Response envelope: { assets, total, truncated }.',
        inputSchema: {
            type: 'object',
            properties: {
                filter: {
                    type: 'object',
                    properties: {
                        tag: {
                            type: 'string',
                            description: 'HERO | USED | B-ROLL | TRASH | READY | INGESTED | APPROVED | REDO | UNTAGGED',
                        },
                        vibe: { type: 'string', description: 'Vibe slug (e.g. "vibe-3"). Matches usage in HTML or suggestedVibes in IMAGES.md.' },
                        broken: { type: 'boolean', description: 'true → only dead refs; false → exclude them.' },
                        usedIn: { type: 'boolean', description: 'true → only assets referenced in HTML; false → orphans.' },
                    },
                },
                limit: { type: 'number', description: 'Default 50, max 200.' },
                offset: { type: 'number', description: 'Default 0. Use with limit for paging.' },
            },
        },
    },
    // ── Tier A: find_assets ──────────────────────────────────────────────
    {
        name: 'find_assets',
        description: 'Keyword search over filenames + Nano CD analysis text. Returns ranked ' +
            '{filename, score, snippet}[]. Score: filename match=3, word-boundary desc ' +
            'match=2, partial desc match=1, +1 bonus when matched in BOTH sources. v1 ' +
            'has no embedding — use literal terms. Use to recover a specific shot you ' +
            'remember describing without remembering the filename.',
        inputSchema: {
            type: 'object',
            properties: {
                query: {
                    type: 'string',
                    description: 'One or more keywords. Whitespace-separated.',
                },
                limit: { type: 'number', description: 'Default 10, max 50.' },
            },
            required: ['query'],
        },
    },
    // ── Tier A: lint_brand_compliance ────────────────────────────────────
    {
        name: 'lint_brand_compliance',
        description: 'Lint a vibe HTML file for the v1 rule set: (1) every <img> must have BOTH ' +
            'data-slot AND data-usage; (2) every <img src> must point to a file that ' +
            'exists on disk. Returns {violations:[{rule, severity, snippet, suggestion}]}. ' +
            'No banned phrases, no AI-default palette detection, no contrast checks in ' +
            'v1 — these are the two failures we have actually seen ship.',
        inputSchema: {
            type: 'object',
            properties: {
                file: {
                    type: 'string',
                    description: 'Filename in the session folder, must end in .html.',
                },
            },
            required: ['file'],
        },
    },
    // ── Tier A: apply_patch ──────────────────────────────────────────────
    {
        name: 'apply_patch',
        description: 'Surgically edit a built vibe HTML in place — no full rebuild. The edit ' +
            'must be one of the typed kinds: css-var-set / text-replace / attr-set / ' +
            'class-toggle / delete / insert. Anything more complex goes through ' +
            'build_vibe. Refuses any selector that targets <script> or descendants. ' +
            'Records a diff for Director Mode revert. Use to: tweak a CSS var, fix a ' +
            'typo, swap an attribute, toggle a class on the body, delete a stray ' +
            'element, insert a small block. ' +
            'css-var-set: pass NO selector to edit `:root { --foo: ... }` in the ' +
            'inline <style>; pass a selector to set inline style on matched elements. ' +
            'insert: requires `anchor` (not `selector`).',
        inputSchema: {
            type: 'object',
            properties: {
                target: {
                    type: 'string',
                    description: 'Vibe slug ("vibe-3") or filename ("vibe-3-the-deployment.html").',
                },
                edit: {
                    type: 'object',
                    description: 'Discriminated by `kind`. Each kind has its own required params; ' +
                        'see lib/html-patch-engine.ts for the type unions.',
                    properties: {
                        kind: {
                            type: 'string',
                            enum: ['css-var-set', 'text-replace', 'attr-set', 'class-toggle', 'delete', 'insert'],
                        },
                        selector: { type: 'string' },
                        anchor: { type: 'string', description: 'For kind=insert (instead of selector).' },
                        position: { type: 'string', enum: ['before', 'after', 'append', 'prepend'] },
                        html: { type: 'string', description: 'For kind=insert.' },
                        varName: { type: 'string', description: 'For kind=css-var-set.' },
                        value: { type: 'string' },
                        text: { type: 'string', description: 'For kind=text-replace.' },
                        attr: { type: 'string', description: 'For kind=attr-set.' },
                        className: { type: 'string', description: 'For kind=class-toggle.' },
                        force: { type: 'boolean', description: 'For kind=class-toggle (force on/off).' },
                    },
                    required: ['kind'],
                },
            },
            required: ['target', 'edit'],
        },
    },
    // ── Tier B: image_ops ────────────────────────────────────────────────
    {
        name: 'image_ops',
        description: 'Sharp + PhotoCraft pipeline. Operations: crop ({x,y,w,h} or {aspect}), slice ({rows,cols}), ' +
            'resize ({w?,h?,fit?}), rotate ({angle: 90|180|270 clockwise}), mirror ' +
            '({axis: horizontal|vertical}), chroma-key ({color?,tolerance?}), format-convert ({to}), ' +
            'composite ({source,output,position,scale?,opacity?,source_alpha?}), ' +
            'pack-psd ({layers?:[{file,name?,opacity?,blendMode?,visible?}], dpi?, outputName?} — PhotoCraft real .psd export), ' +
            'defringe ({mode?:"decontaminate"|"white"|"black", radius?, amount?, outputName?, overwrite?} — PhotoCraft alpha edge cleanup), ' +
            'svg-edit-text ({replacements:[{index,text}], previewFilename?} — live zero-cost text edits on SVG_LAYERING files), ' +
            'cutout ({subject?, outputName?} — Nano Banana 3 finds the outline, the picture keeps its OWN pixels at full size: safe on a client photo), ' +
            'upscale ({size?: "2K"|"4K"|"8K", outputName?} — a generated picture by Nano Banana 3; a client\'s picture is enlarged plainly, never redrawn), ' +
            'pick-mask ({subject} or {from: a cut-out/layer file}, grow? — writes masks/<picture>-<subject>.png: white where the thing is; pass it as generate_image\'s mask to edit only there. The result is a STATE of the picture), ' +
            'layers ({action, …} — a picture as layers, kept as a Photoshop file. filename: any picture (a flat one becomes `<name>-edit.png` + `.psd` with the first change, the picture itself stays as it is), or a .psd with "open-psd". Layers are named by id or name. ' +
            '"state" lists them; "split" {layer, prompt?: "the man, the sofa, the logo"} gives each thing its own layer with the photo\'s OWN pixels, what was hidden is filled in (split a sublayer again for its parts; or things: [{label, box}] exactly as "objects" gave them); "cut" {subject, layer?} takes out one thing; ' +
            '"change" {layer?, prompt?, edits?: [{label, box: [left, top, right, bottom] 0–1, kind: "prompt"|"color"|"remove"|"move", text?, to?: box, angle?}]} changes ONLY that layer and only there, every other pixel stays ("objects" {layer?} gives names and boxes). Without a layer, on a picture with several: what changed comes as a layer of its own on top, nothing below is touched; "fit" {layer} after you moved a layer with "set": it is seated where it is now, with contact, shadow, light and what stands in front of it, and stays a layer; "add" {prompt} a new thing as a layer; "image" {file} a picture of the session as a layer; ' +
            '"vector" {layer} turns one layer (a logo) into shapes, the others stay pixels; "shot" {shot: "overhead"|"side"|"back"|"low"|"left"|"right"|"up"|"down"|"in"|"out"|"detail" or words} the same moment from another camera; "light" {light: {x, y: 0–100 where it comes from, kelvin, power, contrast}} new light, the detail stays the photo\'s; "frame" {left, top, width, height} crops, or goes on beyond the edges; ' +
            '"set" {layers, note?} the whole list as "state" gave it, with your changes to name, order, hidden, locked, left/top/width/height, angle (degrees clockwise), flipX/flipY, opacity, blend, parent; "merge"/"group" {layers}; "duplicate" {layer}; "extract" {layers} saves them as a picture of their own; "flatten"; "psd" the Photoshop file now; ' +
            '"web" writes each layer for a page (WebP, a vector layer its SVG) and answers with the finished page markup, every layer at its place (skills/scroll-layers moves them); "name" names them; "restore" {version} goes back in the history "state" lists), ' +
            'match-color ({reference: the hero photo, targets?: [the page\'s other photos], strength? 0–1 = 0.8} — one look for a set: each photo takes the reference\'s colour, its own pixels, no model; writes <stem>-matched.<ext>), ' +
            'straighten ({angle: degrees, + clockwise} — a tilted horizon or wall levelled, cut to the largest rectangle of the same proportions; <stem>-straight.<ext>), ' +
            'scan ({corners: [[x,y] top-left, top-right, bottom-right, bottom-left] in the photo\'s pixels, paper?: true makes the paper white} — a page, print or menu photographed at a slant comes back flat; <stem>-scan.<ext>). ' +
            'Sharpen and denoise: image_camera_raw (sharpenAmount…, noiseLuminance, noiseColor). ' +
            'New files are appended to IMAGES.md as B-ROLL for your evaluation. ' +
            'CAUTION rotate/mirror: overwrite DEFAULTS TO TRUE; pass overwrite:false or outputName to fork.',
        inputSchema: {
            type: 'object',
            properties: {
                filename: {
                    type: 'string',
                    description: 'Source filename in the session folder.',
                },
                operation: {
                    type: 'string',
                    enum: ['crop', 'slice', 'resize', 'rotate', 'mirror', 'chroma-key', 'format-convert', 'composite', 'pack-psd', 'defringe', 'svg-edit-text', 'cutout', 'upscale', 'pick-mask', 'layers', 'match-color', 'straighten', 'scan'],
                },
                params: {
                    type: 'object',
                    description: 'Op-specific parameters; see operation enum + lib/image-ops.ts for shape.',
                },
            },
            required: ['filename', 'operation', 'params'],
        },
    },
    // ── Tier B: Camera Raw (work package CR, 2026-12-01) ─────────────────
    {
        name: 'image_inspect',
        description: 'Read a photo before you grade it: size, luminance percentiles (p1 p5 median p95 p99, 0–255), ' +
            'channel means, highlight/shadow clipping and a 16-bin luminance histogram. For a photo made in ' +
            'Camera Raw it also returns the photo it was made from and the settings. Writes nothing.',
        inputSchema: {
            type: 'object',
            properties: {
                filename: { type: 'string', description: 'A photo in the session folder.' },
            },
            required: ['filename'],
        },
    },
    {
        name: 'image_camera_raw',
        description: "PhotoCraft's Camera Raw filter (Photoshop's mini-Lightroom) on a photo, at full size: saves " +
            '<stem>-cr.<ext> beside it (never over it), adds it to IMAGES.md as B-ROLL and records the settings ' +
            'in LINEAGE.json, so the user can open it in IMAGE › CAMERA RAW and go on. A tone or colour ' +
            'correction is this tool, not a Nano generation. `settings` = only the controls you change ' +
            '(the rest stay at rest): exposure (stops −5…5), contrast, highlights, shadows, whites, blacks, ' +
            'texture, clarity, dehaze, vibrance, saturation, temperature, tint (−100…100); curveHighlights/' +
            'curveLights/curveDarks/curveShadows (−100…100); pointCurve / pointCurveRed / pointCurveGreen / ' +
            'pointCurveBlue ([[in,out],…] 0–255, 2–16 points, inputs rising); hslHue/hslSat/hslLum (8 values: ' +
            'reds oranges yellows greens aquas blues purples magentas, −100…100); gradeShadows/gradeMidtones/' +
            'gradeHighlights/gradeGlobal ({hue 0–360, sat 0–100, lum −100…100}), gradeBlending, gradeBalance; ' +
            'sharpenAmount (0–150), sharpenRadius (0.5–3), noiseLuminance, noiseColor; vignetteAmount (−100…100), ' +
            'grainAmount; shadowTint, calibrationHue/calibrationSat ([r,g,b]). Read image_inspect first; ' +
            'pass `replace` (a -cr file of this photo) to render that one again with new settings. ' +
            '`look` applies a saved look by name — Vibrant, Brighten, Dramatic Contrast, Vintage Film, Golden Hour Warmth, Color Grade ' +
            '(lib/craft/looks.ts: the tone presets, local, the photo\'s own pixels); `settings` given with it win over the look\'s.',
        inputSchema: {
            type: 'object',
            properties: {
                filename: { type: 'string', description: 'The original photo in the session folder (for a re-grade: the photo the -cr file was made from).' },
                settings: { type: 'object', description: "craft-develop's Camera Raw settings (camelCase), only the controls you change." },
                look: { type: 'string', description: 'A saved look by name: Vibrant, Brighten, Dramatic Contrast, Vintage Film, Golden Hour Warmth, Color Grade.' },
                replace: { type: 'string', description: 'Optional: an earlier Camera Raw save of this photo to update instead of writing a new file.' },
            },
            required: ['filename'],
        },
    },
    // ── Tier B: vibe_diff ────────────────────────────────────────────────
    {
        name: 'vibe_diff',
        description: 'Compare a vibe HTML to its `last-build` snapshot. Returns unified diff + ' +
            'summary {linesAdded, linesRemoved, sectionsChanged}. v1 SPEC LOCK: only ' +
            '`since=last-build` is supported. Director-Mode changes are PUSHED via the ' +
            'director_save event-bus event — do NOT poll vibe_diff for that case.',
        inputSchema: {
            type: 'object',
            properties: {
                target: {
                    type: 'string',
                    description: 'Vibe slug or filename.',
                },
                since: {
                    type: 'string',
                    enum: ['last-build'],
                    description: 'v1 spec lock — only "last-build" is supported.',
                },
            },
            required: ['target'],
        },
    },
];
export async function callCapabilityTool(name, args, ctx) {
    const sessionId = ctx.sessionId;
    if (!sessionId)
        return { text: 'sessionId missing from tool context', isError: true };
    switch (name) {
        // 2026-04-30 (Ralph + CD): same escrow refactor as the build tools.
        // /api/mcp/generate-image returns `{status:'running', jobId,
        // deduped, originalStartedAt}` immediately. The Nano call runs in
        // the background; CD polls via job_status to get the filename.
        case 'generate_image': {
            const prompt = String(args.prompt || '').trim();
            if (!prompt && !args.preset)
                return { text: 'Error: prompt (or a preset) is required', isError: true };
            const r = await postJson('/api/mcp/generate-image', {
                sessionId,
                prompt,
                ratio: args.ratio,
                refs: args.refs,
                slot: args.slot,
                imageSize: args.imageSize,
                background: args.background,
                task: args.task,
                thinkingLevel: args.thinkingLevel,
                mask: args.mask,
                state: args.state === true,
                preset: args.preset,
                packPsd: args.packPsd,
                defringe: args.defringe,
            });
            if (!r.ok)
                return { text: `generate_image failed: ${r.error}`, isError: true };
            if (r.body?.status === 'running' && r.body.jobId) {
                const dedupNote = r.body.deduped
                    ? ` (deduped — already running since ${r.body.originalStartedAt})`
                    : '';
                return {
                    text: `generate_image enqueued: jobId=${r.body.jobId}${dedupNote}. ` +
                        `Poll via job_status; do 1–2 turns of other work between polls. ` +
                        `On complete, FileRead the result.filename and evaluate.`,
                    isError: false,
                };
            }
            return { text: `generate_image error: ${r.body?.error || 'unknown'}`, isError: true };
        }
        case 'generate_video': {
            const prompt = String(args.prompt || '').trim();
            if (!prompt)
                return { text: 'Error: prompt is required', isError: true };
            const r = await postJson('/api/mcp/generate-video', { ...args, sessionId, prompt });
            if (!r.ok || !r.body?.jobId)
                return { text: `generate_video failed: ${r.error || r.body?.error || 'unknown'}`, isError: true };
            return { text: `generate_video enqueued: jobId=${r.body.jobId}${r.body.deduped ? ' (already running)' : ''}. One to four minutes; poll via job_status.`, isError: false };
        }
        case 'screenshot': {
            const target = String(args.target || '').trim();
            if (!target)
                return { text: 'Error: target is required', isError: true };
            const r = await postJson('/api/mcp/screenshot', {
                sessionId,
                target,
                frame: args.frame || 'desktop',
                ...(Array.isArray(args.scroll) ? { scroll: args.scroll } : {}),
                ...(args.pointer ? { pointer: args.pointer } : {}),
            });
            if (!r.ok)
                return { text: `screenshot failed: ${r.error}`, isError: true };
            const over = r.body?.wider ? `\nFAULT: the page is ${r.body.wider} px wider than the ${args.frame || 'desktop'} window (${r.body.widest || 'an element'} runs out at the right): it is cut off and scrolls sideways.` : '';
            if (r.body?.savedPaths?.length)
                return { text: `Screenshots saved (one per scroll position): ${r.body.savedPaths.join(', ')}${over}`, isError: false };
            // Return text payload only — the image content block is opt-in (the MCP
            // SDK lets us return image content blocks but the test harness keeps
            // text-only for simplicity). The caller can inspect the saved file.
            if (r.body?.savedPath)
                return { text: `Screenshot saved: ${r.body.savedPath}${over}`, isError: false };
            return { text: `screenshot error: ${r.body?.error || 'unknown'}`, isError: true };
        }
        case 'snackbar': {
            const text = String(args.text || '').trim();
            if (!text)
                return { text: 'Error: text is required', isError: true };
            // Accept the full 5-severity set + 'warn' alias for 'warning'.
            const sevIn = String(args.severity || 'info');
            const sev = sevIn === 'success' ? 'success' :
                sevIn === 'progress' ? 'progress' :
                    sevIn === 'warning' || sevIn === 'warn' ? 'warning' :
                        sevIn === 'error' ? 'error' :
                            'info';
            const sticky = typeof args.sticky === 'boolean' ? args.sticky : undefined;
            const r = await postJson('/api/mcp/snackbar', {
                sessionId,
                text,
                severity: sev,
                sticky,
            });
            if (!r.ok)
                return { text: `snackbar failed: ${r.error}`, isError: true };
            return { text: 'snackbar published', isError: false };
        }
        case 'modal': {
            const question = String(args.question || '').trim();
            const options = Array.isArray(args.options)
                ? args.options.filter((o) => typeof o === 'string')
                : [];
            if (!question)
                return { text: 'Error: question is required', isError: true };
            if (options.length < 2)
                return { text: 'Error: need at least 2 options', isError: true };
            const r = await postJson('/api/mcp/ask-user', { sessionId, question, options });
            if (!r.ok)
                return { text: `modal failed: ${r.error}`, isError: true };
            const choice = r.body?.choice;
            if (!choice)
                return { text: `modal error: ${r.body?.error || 'no choice'}`, isError: true };
            return { text: choice, isError: false };
        }
        // ── Tier A ────────────────────────────────────────────────────────
        case 'session_meta': {
            const r = await postJson('/api/mcp/session-meta', { sessionId });
            if (!r.ok)
                return { text: `session_meta failed: ${r.error}`, isError: true };
            return { text: JSON.stringify(r.body), isError: false };
        }
        case 'list_assets': {
            const r = await postJson('/api/mcp/list-assets', {
                sessionId,
                filter: args.filter,
                limit: args.limit,
                offset: args.offset,
            });
            if (!r.ok)
                return { text: `list_assets failed: ${r.error}`, isError: true };
            // Return the full envelope (assets + total + truncated) so the caller
            // can decide whether to page. The agent sees the truncation signal
            // and re-calls with offset if needed.
            return {
                text: JSON.stringify({
                    assets: r.body?.assets || [],
                    total: r.body?.total ?? 0,
                    truncated: r.body?.truncated ?? false,
                }),
                isError: false,
            };
        }
        case 'find_assets': {
            const query = String(args.query || '').trim();
            if (!query)
                return { text: 'Error: query is required', isError: true };
            const r = await postJson('/api/mcp/find-assets', {
                sessionId,
                query,
                limit: args.limit,
            });
            if (!r.ok)
                return { text: `find_assets failed: ${r.error}`, isError: true };
            return { text: JSON.stringify(r.body?.hits || []), isError: false };
        }
        case 'lint_brand_compliance': {
            const file = String(args.file || '').trim();
            if (!file)
                return { text: 'Error: file is required', isError: true };
            const r = await postJson('/api/mcp/lint-brand', {
                sessionId,
                file,
            });
            if (!r.ok)
                return { text: `lint_brand_compliance failed: ${r.error}`, isError: true };
            return { text: JSON.stringify(r.body?.violations || []), isError: false };
        }
        case 'apply_patch': {
            const target = String(args.target || '').trim();
            const edit = args.edit;
            if (!target || !edit) {
                return { text: 'Error: target + edit required', isError: true };
            }
            const r = await postJson('/api/mcp/apply-patch', { sessionId, target, edit });
            if (!r.ok)
                return { text: `apply_patch failed: ${r.error}`, isError: true };
            if (!r.body?.ok) {
                return { text: `apply_patch error: ${r.body?.error || 'unknown'}`, isError: true };
            }
            return {
                text: `Patched ${target} (${r.body.affected} node(s) affected).`,
                isError: false,
            };
        }
        // ── Tier B ────────────────────────────────────────────────────────
        case 'image_ops': {
            const filename = String(args.filename || '').trim();
            const operation = String(args.operation || '').trim();
            if (!filename || !operation) {
                return { text: 'Error: filename + operation required', isError: true };
            }
            const r = await postJson('/api/mcp/image-ops', { sessionId, filename, operation, params: args.params, ...(operation === 'layers' ? { job: true } : {}) });
            // the model can take minutes: such a step runs as a job on the server, asked for until it is done
            for (let id = r.body?.job; r.ok && id;) {
                await new Promise((ok) => setTimeout(ok, 2000));
                const g = await getText(`/api/mcp/image-ops?job=${id}`);
                if (!g.ok)
                    return { text: `image_ops failed: ${g.error}`, isError: true };
                const j = JSON.parse(g.body);
                if (j.done) {
                    r.body = j;
                    id = undefined;
                }
            }
            if (!r.ok)
                return { text: `image_ops failed: ${r.error}`, isError: true };
            if (!r.body?.ok)
                return { text: `image_ops error: ${r.body?.error}`, isError: true };
            // 2026-04-30 (Ralph bug C): surface dimensions + sizeKB in the agent
            // result so the caller can verify the op landed (e.g. resize w=400
            // → "400x600 (37KB)") — not just that some file got written.
            const summary = (r.body.outputs || [])
                .map((o) => `${o.filename} (${o.dimensions || '?'}, ${o.sizeKB}KB)`)
                .join(', ');
            // The layers themselves: without them nobody but Studio's Layers tab knew a layer's name, index or place
            // (until 18 Dec 2026 the answer named the written files only, and no page was ever built with layers).
            const L = r.body.layers;
            const list = L?.layers.length
                ? `\n${L.layers.length} layers of ${L.picture} (${L.width}x${L.height}), back to front:\n` + L.layers.map((l) => `${l.id}: ${l.name}${l.kind === 'group' ? ' (group)' : ` — ${l.file} at ${l.left},${l.top} ${l.width}x${l.height}`}${l.kind === 'vector' ? ' · vector' : ''}${l.parent ? ` · in ${l.parent}` : ''}${l.hidden ? ' · off' : ''}${l.opacity != null && l.opacity < 1 ? ` · opacity ${l.opacity}` : ''}${l.web ? ` · web ${l.web.file} x${l.web.x} y${l.web.y} w${l.web.w} h${l.web.h}` : ''}`).join('\n')
                    + (L.versions?.length ? `\nHistory: ${L.versions.map((v) => `${v.id} ${v.note}${v.current ? ' (now)' : ''}`).join(' · ')}` : '')
                : L ? `\n${filename} is flat (give its things layers: image_ops "layers" {action:"split", layer:0, prompt?}).` : '';
            const seen = L?.objects?.length ? `\nIn it (box: left, top, right, bottom, 0–1): ${L.objects.map((o) => `${o.label}${o.kind ? ` (${o.kind})` : ''} [${o.box.map((v) => v.toFixed(3)).join(', ')}]`).join('; ')}` : '';
            return {
                text: `image_ops ${operation} → ${summary}${list}${seen}${L?.notes?.length ? `\n${L.notes.join('\n')}` : ''}${L?.markup ? `\n\nOn the page (skills/scroll-layers/layers.js; inside a .ol-scene):\n${L.markup}` : ''}`,
                isError: false,
            };
        }
        case 'image_inspect': {
            const filename = String(args.filename || '').trim();
            if (!filename)
                return { text: 'Error: filename required', isError: true };
            const r = await postJson('/api/mcp/image-ops', { sessionId, filename, operation: 'inspect' });
            if (!r.ok)
                return { text: `image_inspect failed: ${r.error}`, isError: true };
            if (!r.body?.ok || !r.body.inspect)
                return { text: `image_inspect error: ${r.body?.error}`, isError: true };
            const i = r.body.inspect;
            const p = (v) => `${(v * 100).toFixed(2)} %`;
            const lines = [
                `${filename}: ${i.width} × ${i.height} (${((i.width * i.height) / 1e6).toFixed(1)} MP), measured on ${i.measured.width} × ${i.measured.height}`,
                `luminance 0–255: p1 ${i.luminance.p1} · p5 ${i.luminance.p5} · median ${i.luminance.median} · p95 ${i.luminance.p95} · p99 ${i.luminance.p99}`,
                `mean R ${i.mean.r} G ${i.mean.g} B ${i.mean.b}`,
                `clipping: highlights ${p(i.clipping.highlights.any)} (a channel at 255), ${p(i.clipping.highlights.all)} (all three); shadows ${p(i.clipping.shadows.any)} / ${p(i.clipping.shadows.all)}`,
                `luminance histogram, 16 bins dark → light, % of pixels: ${i.histogram16.join(' ')}`,
            ];
            if (r.body.cameraRaw)
                lines.push(`made in Camera Raw from ${r.body.cameraRaw.parentImage} with ${JSON.stringify(r.body.cameraRaw.settings)}`);
            return { text: lines.join('\n'), isError: false };
        }
        case 'image_camera_raw': {
            const filename = String(args.filename || '').trim();
            if (!filename || ((!args.settings || typeof args.settings !== 'object') && !args.look)) {
                return { text: 'Error: filename + settings (or a look) required', isError: true };
            }
            const r = await postJson('/api/mcp/image-ops', { sessionId, filename, operation: 'camera-raw', params: { settings: args.settings, look: args.look, replace: args.replace } });
            if (!r.ok)
                return { text: `image_camera_raw failed: ${r.error}`, isError: true };
            if (!r.body?.ok)
                return { text: `image_camera_raw error: ${r.body?.error}`, isError: true };
            const o = (r.body.outputs || [])[0];
            return { text: `image_camera_raw → ${o?.filename} (${o?.dimensions || '?'}, ${o?.sizeKB}KB). Check it with image_inspect.`, isError: false };
        }
        case 'vibe_diff': {
            const target = String(args.target || '').trim();
            if (!target)
                return { text: 'Error: target is required', isError: true };
            const since = args.since || 'last-build';
            const r = await postJson('/api/mcp/vibe-diff', { sessionId, target, since });
            if (!r.ok)
                return { text: `vibe_diff failed: ${r.error}`, isError: true };
            if (r.body?.error)
                return { text: `vibe_diff error: ${r.body.error}`, isError: true };
            const note = r.body?.note ? `\n${r.body.note}` : '';
            const summary = r.body?.summary
                ? `\nSummary: +${r.body.summary.linesAdded}/-${r.body.summary.linesRemoved} lines, ${r.body.summary.sectionsChanged} sections changed`
                : '';
            return { text: `${r.body?.diff || ''}${summary}${note}`, isError: false };
        }
        default:
            return { text: `Unknown capability tool: ${name}`, isError: true };
    }
}
//# sourceMappingURL=tools-capabilities.js.map