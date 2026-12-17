// The canvas tools (F3.4): how CD and WebDev read what Ralph did on the canvas, check a page against it,
// and put a file on his open canvas. Each calls POST /api/mcp/canvas (lib/canvas/agent.ts).
import { postJson } from './api-client.js';
const PAGE = {
    type: 'string',
    description: 'The page inside the session folder (e.g. "vibe-2-majlis-landing.html"), or "design-system" for the session\'s design system library.',
};
export const CANVAS_TOOL_DEFINITIONS = [
    {
        name: 'design_changes',
        description: "What Ralph changed on the canvas since the page was opened there: FigCraft's change list per width " +
            '(Desktop 1440 / Tablet 768 / Mobile 390), each changed layer with its page selector, its type and ' +
            'the properties before → after (text, size, position, fills, gap …). The same list BUILD HTML hands ' +
            'to WebDev. Empty = nothing changed.',
        inputSchema: { type: 'object', properties: { page: PAGE }, required: ['page'] },
    },
    {
        name: 'design_context',
        description: "FigCraft's description of layers on the canvas, for building them: sizes, auto layout, text and " +
            'type, fills, effects, variables. Pass the page selectors (from design_changes) of the layers you ' +
            'need; without selectors you get the top frames.',
        inputSchema: {
            type: 'object',
            properties: { page: PAGE, selectors: { type: 'array', items: { type: 'string' }, description: 'Page selectors (oskar.selector) of the layers.' } },
            required: ['page'],
        },
    },
    {
        name: 'design_compare',
        description: 'The page as it is NOW — measured in Ralph\'s browser, in its own window (an open Oskar tab does it; ' +
            'an unchanged page reuses its last measurement) — against its canvas copy, at each width Ralph changed ' +
            'on the canvas: every anchored layer\'s position and size against its element on the page (4 px), what ' +
            'the walk itself left subtracted, each with its page selector and `kind` (position / size / missing), and ' +
            'every text on the canvas checked at its element. `clean: true` = the page shows what the canvas shows. ' +
            'After writing canvas changes into a page, run this and fix what it lists until it is clean (text ' +
            'mismatches first, then size and position). A frame whose width the window could not reach is compared ' +
            'at the width it reached (`note`).',
        inputSchema: { type: 'object', properties: { page: PAGE }, required: ['page'] },
    },
    {
        name: 'design_audit',
        description: "FigCraft's design audit of a canvas file (contrast, detached styles, inconsistencies).",
        inputSchema: { type: 'object', properties: { page: PAGE }, required: ['page'] },
    },
    {
        name: 'canvas_open',
        description: "Put a file on Ralph's open canvas, in place (no reload): a page of the session, \"design-system\", or a saved \"figma/<name>.figcraft\". " +
            'reload: true re-reads it from disk after it changed (a page you rebuilt, a design system you ' +
            'regenerated). Only reaches a canvas page that is open.',
        inputSchema: { type: 'object', properties: { page: PAGE, reload: { type: 'boolean' } }, required: ['page'] },
    },
    {
        name: 'canvas_inspect_assets',
        description: 'Inspect all Figma/FigCraft assets inside a session canvas file (any HTML page working copy, "design-system", or "figma/<name>.figcraft"): ' +
            'returns pages, top-level frames, DOM selector anchors (oskar.selector → node id), local components, paint/text/effect styles, ' +
            'variable collections & token values, and enabled/published library status. Call this before editing canvas assets.',
        inputSchema: { type: 'object', properties: { page: PAGE }, required: ['page'] },
    },
    {
        name: 'canvas_edit',
        description: 'Directly edit Figma/FigCraft layers, text, fills, strokes, effects, layout, components, styles, variables, or library links on a session canvas file ' +
            '(HTML working copy, "design-system", or "figma/<name>.figcraft"), save atomically, and live-reload Ralph\'s open canvas. ' +
            'Pass `commands`: an array of `{ command, params }` FigCraft engine commands (e.g. `node.set`, `text.set`, `fill.set`, `variable.set`, `variable.bind`, ' +
            '`style.create`, `style.update`, `style.apply`, `component.create`, `library.place`, `library.applyStyle`, `library.bindVariable`, `image.place`, `image.replace`). ' +
            'Convenience shortcuts inside `params`: pass `selector` (oskar.selector) to auto-resolve node IDs, or `imageFile` (session image filename like "hero-night.jpg") ' +
            'to auto-encode bytes from the session folder. For "design-system", pass `publish: true` to also publish the FigCraft Library + regenerate tokens.css & DESIGN-SYSTEM.md.',
        inputSchema: {
            type: 'object',
            properties: {
                page: PAGE,
                commands: {
                    type: 'array',
                    description: 'Ordered FigCraft engine commands to apply atomically.',
                    items: {
                        type: 'object',
                        properties: {
                            command: { type: 'string', description: 'FigCraft command name, e.g. "variable.set", "text.set", "node.set", "fill.set", "style.apply", "library.place".' },
                            params: { type: 'object', description: 'Command parameters (supports `selector` and `imageFile` convenience fields).' },
                        },
                        required: ['command'],
                    },
                },
                publish: { type: 'boolean', description: 'When editing "design-system", also publish the library and regenerate tokens.css + DESIGN-SYSTEM.md.' },
                description: { type: 'string', description: 'Optional version note when publishing a library.' },
                reload: { type: 'boolean', description: 'Push live reload to Ralph\'s open canvas (default true).' },
            },
            required: ['page', 'commands'],
        },
    },
    {
        name: 'canvas_place_image',
        description: 'Place or swap a session image (e.g. "hero-night.jpg", "dallah.jpg") directly onto a FigCraft canvas layer — by node `target` ID, CSS `selector`, ' +
            'or centered on the page — save atomically, and live-reload Ralph\'s open canvas. Replaces existing image fill cleanly when targeting an image layer. ' +
            'An .svg (a logo\'s svgFile) comes in as vector layers instead — named groups, paths, its wordmark as live text in the font written into the file — into the target frame or onto the page at x/y.',
        inputSchema: {
            type: 'object',
            properties: {
                page: PAGE,
                imageFile: { type: 'string', description: 'Filename inside the session folder (e.g. "hero-night.jpg").' },
                layers: { type: 'boolean', description: 'A layered picture (split into layers): true places it as ONE group of its layers — each that is on, cut to what it holds, at its place (scaled to width when given) — so they can be moved apart on the canvas.' },
                target: { type: 'number', description: 'Optional FigCraft node ID to fill/replace.' },
                selector: { type: 'string', description: 'Optional DOM selector (oskar.selector) to resolve the target layer.' },
                mode: { type: 'string', enum: ['fill', 'fit', 'crop', 'tile'], description: 'Image scale mode (default "fill").' },
                x: { type: 'number', description: 'Optional X coordinate when placing a new image layer.' },
                y: { type: 'number', description: 'Optional Y coordinate when placing a new image layer.' },
                width: { type: 'number', description: 'Optional width when placing a new image layer.' },
                height: { type: 'number', description: 'Optional height when placing a new image layer.' },
                replace: { type: 'boolean', description: 'Try image.replace first on targeted layer (default true).' },
                reload: { type: 'boolean', description: 'Push live reload to Ralph\'s open canvas (default true).' },
            },
            required: ['page', 'imageFile'],
        },
    },
    {
        name: 'canvas_library_sync',
        description: 'Manage FigCraft Design System libraries for this session: `action: "publish"` publishes figma/design-system.figcraft as a FigCraft Library AND regenerates ' +
            'tokens.css + DESIGN-SYSTEM.md; `action: "link"` enables the session Design System (or `libraryFile`) as a live library inside `page`; ' +
            '`action: "update"` pulls the latest published library changes (`library.acceptUpdates`) into `page`.',
        inputSchema: {
            type: 'object',
            properties: {
                action: { type: 'string', enum: ['publish', 'link', 'update'], description: 'Library sync operation.' },
                page: { ...PAGE, description: 'Target vibe page (required for "link" and "update").' },
                libraryFile: { type: 'string', description: 'Library filename inside figma/ (default "design-system.figcraft").' },
                description: { type: 'string', description: 'Optional release note for "publish".' },
                reload: { type: 'boolean', description: 'Push live reload to Ralph\'s open canvas (default true).' },
            },
            required: ['action'],
        },
    },
];
const ACTION = {
    design_changes: 'changes',
    design_context: 'context',
    design_compare: 'compare',
    design_audit: 'audit',
    canvas_open: 'open',
    canvas_inspect_assets: 'inspect_assets',
    canvas_edit: 'edit',
    canvas_place_image: 'place_image',
    canvas_library_sync: 'library_sync',
};
export async function callCanvasTool(name, args, ctx) {
    const page = String(args.page || '').trim();
    if (!page && name !== 'canvas_library_sync')
        return { text: 'Error: page is required', isError: true };
    const r = await postJson('/api/mcp/canvas', {
        sessionId: ctx.sessionId,
        action: ACTION[name],
        page: page || undefined,
        selectors: Array.isArray(args.selectors) ? args.selectors : undefined,
        reload: args.reload === undefined ? undefined : args.reload === true,
        commands: Array.isArray(args.commands) ? args.commands : undefined,
        publish: args.publish === true,
        description: typeof args.description === 'string' ? args.description : undefined,
        imageFile: typeof args.imageFile === 'string' ? args.imageFile : undefined,
        target: typeof args.target === 'number' ? args.target : undefined,
        selector: typeof args.selector === 'string' ? args.selector : undefined,
        mode: typeof args.mode === 'string' ? args.mode : undefined,
        x: typeof args.x === 'number' ? args.x : undefined,
        y: typeof args.y === 'number' ? args.y : undefined,
        width: typeof args.width === 'number' ? args.width : undefined,
        height: typeof args.height === 'number' ? args.height : undefined,
        replace: typeof args.replace === 'boolean' ? args.replace : undefined,
        libraryAction: name === 'canvas_library_sync' ? args.action : undefined,
        libraryFile: typeof args.libraryFile === 'string' ? args.libraryFile : undefined,
    });
    if (!r.ok)
        return { text: `${name} failed: ${r.error}`, isError: true };
    const body = r.body;
    if (body?.ok === false)
        return { text: `${name} failed: ${body.error}`, isError: true };
    return { text: JSON.stringify(body?.result ?? body, null, 1), isError: false };
}
//# sourceMappingURL=tools-canvas.js.map