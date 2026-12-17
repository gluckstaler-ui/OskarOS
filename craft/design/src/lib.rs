//! `craft-design`: what Oskar's TypeScript sees of FigCraft. Bytes and JSON in, bytes and JSON out;
//! FigCraft's own command JSON comes back unchanged, so an upstream change shows as a changed answer,
//! not as a broken translation. Every function is named (no generic `exec`).
//!
//! One name per command: the flow says `design_changes`, `design_context`, `design_compare`,
//! `design_audit` (Oskar's MCP tools); the functions behind them are `changes`, `context`, `compare`,
//! `audit`; FigCraft's command strings appear only here.
use std::cell::RefCell;
use std::collections::BTreeMap;

use base64::Engine as _;
use figcraft_doc::NodeId;
use figcraft_engine::{Session, measure::TextMeasure};
use serde_json::{Value, json};
use wasm_bindgen::prelude::*;

thread_local! {
    static OPEN: RefCell<BTreeMap<u32, Session>> = RefCell::new(BTreeMap::new());
    static NEXT: RefCell<u32> = const { RefCell::new(1) };
}

fn err(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

fn b64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn with<T>(handle: u32, f: impl FnOnce(&mut Session) -> Result<T, JsError>) -> Result<T, JsError> {
    OPEN.with(|o| {
        let mut o = o.borrow_mut();
        let s = o.get_mut(&handle).ok_or_else(|| JsError::new("no open working copy with this handle"))?;
        f(s)
    })
}

fn run(s: &mut Session, cmd: &str, params: Value) -> Result<String, JsError> {
    s.execute(cmd, &params).map(|v| v.to_string()).map_err(err)
}

/// The module's own version and the FigCraft commit it was built from (stamped into working copies).
#[wasm_bindgen]
pub fn version() -> String {
    json!({"crate": env!("CARGO_PKG_VERSION"), "figcraft": option_env!("FIGCRAFT_COMMIT").unwrap_or("unknown")}).to_string()
}

/// Adds a font file (OTF, TTF or a collection) to the module's one font database; returns its
/// families. Fonts belong to the module, not to a document, so this takes no handle.
#[wasm_bindgen]
pub fn load_font(ttf: &[u8]) -> String {
    json!(figcraft_text::load_font_bytes(ttf.to_vec())).to_string()
}

/// The loaded face Chrome named by its PostScript name, as FigCraft's text style names it:
/// `{family, style}`, or `null` when no loaded face carries that name.
#[wasm_bindgen]
pub fn face(postscript: &str) -> String {
    figcraft_text::fontdb::postscript_face(postscript).map_or_else(|| "null".into(), |(family, style)| json!({"family": family, "style": style}).to_string())
}

/// Most layers of one working copy: a page with a hundred screens at three widths has several hundred thousand.
/// FigCraft's reader leaves out what is past it without a word, so the canvas worker counts what arrived.
const MAX_LAYERS: usize = 600_000;

/// A walked page (Figma file JSON) as a working copy: FigCraft's reader, the SVGs through FigCraft's
/// SVG reader into the frames the walk marked (`oskar.svg` = key of its markup in `images`), then its
/// layout places the auto layout frames, then `.figcraft` bytes. `images` maps a key to its bytes.
/// An SVG the reader refuses leaves its frame empty, with `oskar.svgError` saying why.
#[wasm_bindgen]
pub fn import_page(page_json: &str, images: &js_sys::Object) -> Result<Vec<u8>, JsError> {
    let v: Value = serde_json::from_str(page_json).map_err(err)?;
    let mut map: BTreeMap<String, Vec<u8>> = BTreeMap::new();
    for entry in js_sys::Object::entries(images).iter() {
        let pair = js_sys::Array::from(&entry);
        if let (Some(k), Ok(b)) = (pair.get(0).as_string(), pair.get(1).dyn_into::<js_sys::Uint8Array>()) {
            map.insert(k, b.to_vec());
        }
    }
    let resolver = |key: &str| map.get(key).cloned();
    let (mut doc, _warnings) = figcraft_format::rest::import_capped(&v, &resolver, MAX_LAYERS).map_err(err)?;
    let marked: Vec<(NodeId, String)> = doc.nodes().filter_map(|n| n.plugin_data.get("oskar.svg").map(|k| (n.id, k.clone()))).collect();
    for (id, key) in marked {
        let failed = match map.get(&key) {
            Some(svg) => figcraft_svg::import_svg(&mut doc, svg, id, 0.0, 0.0, "svg").err().map(|e| e.to_string()),
            None => Some("no markup".into()),
        };
        if let (Some(why), Some(n)) = (failed, doc.node_mut(id)) {
            n.plugin_data.insert("oskar.svgError".into(), why.chars().take(200).collect());
        }
    }
    let page = doc.pages[0];
    figcraft_layout::layout_page(&mut doc, page, &TextMeasure);
    figcraft_format::save_bytes(&doc, None).map_err(err)
}

/// Opens a working copy; returns a handle. The engine session stays in the module until `close`.
#[wasm_bindgen]
pub fn open(bytes: &[u8]) -> Result<u32, JsError> {
    let mut s = Session::new();
    s.execute("file.open", &json!({"name": "working.figcraft", "data": b64(bytes)})).map_err(err)?;
    let h = NEXT.with(|n| {
        let mut n = n.borrow_mut();
        let h = *n;
        *n += 1;
        h
    });
    OPEN.with(|o| o.borrow_mut().insert(h, s));
    Ok(h)
}

/// The working copy as `.figcraft` bytes (after stamping, re-marking or a library sync).
#[wasm_bindgen]
pub fn save(handle: u32) -> Result<Vec<u8>, JsError> {
    with(handle, |s| figcraft_format::save_bytes(s.doc().map_err(err)?, None).map_err(err))
}

/// The top-level frames of the first page: `[{id, name, width, height}]`.
#[wasm_bindgen]
pub fn frames(handle: u32) -> Result<String, JsError> {
    with(handle, |s| {
        let d = s.doc().map_err(err)?;
        let page = d.node(d.pages[0]).ok_or_else(|| JsError::new("no page"))?;
        let out: Vec<Value> = page
            .children
            .iter()
            .filter_map(|id| d.node(*id).map(|n| json!({"id": id.0, "name": n.name, "width": n.width, "height": n.height})))
            .collect();
        Ok(Value::Array(out).to_string())
    })
}

/// Oskar's marks, read back: every layer that carries `oskar.*` plugin data, as
/// `[{id, name, type, oskar: {selector, tag, …}}]`. This is how a changed layer finds its element.
#[wasm_bindgen]
pub fn anchors(handle: u32) -> Result<String, JsError> {
    with(handle, |s| {
        let d = s.doc().map_err(err)?;
        let out: Vec<Value> = d
            .nodes()
            .filter_map(|n| {
                let marks: serde_json::Map<String, Value> =
                    n.plugin_data.iter().filter_map(|(k, v)| k.strip_prefix("oskar.").map(|k| (k.to_string(), Value::String(v.clone())))).collect();
                (!marks.is_empty()).then(|| json!({"id": n.id.0, "name": n.name, "type": n.kind.type_name(), "oskar": marks}))
            })
            .collect();
        Ok(Value::Array(out).to_string())
    })
}

/// `design_changes`: "dev.compare" for a frame marked ready for dev.
#[wasm_bindgen]
pub fn changes(handle: u32, frame: u64) -> Result<String, JsError> {
    with(handle, |s| run(s, "dev.compare", json!({"id": frame})))
}

/// `design_context`: "inspect.designContext" for the given layer ids (JSON array of numbers).
#[wasm_bindgen]
pub fn context(handle: u32, ids: &str) -> Result<String, JsError> {
    let ids: Value = serde_json::from_str(ids).map_err(err)?;
    with(handle, |s| run(s, "inspect.designContext", json!({"ids": ids, "maxNodes": 20000})))
}

/// `design_compare`: "inspect.compare" of a frame against a captured PNG. The baseline taken at open
/// is subtracted in TypeScript, by layer id, kind and percent.
#[wasm_bindgen]
pub fn compare(handle: u32, frame: u64, png: &[u8], density: f64) -> Result<String, JsError> {
    with(handle, |s| run(s, "inspect.compare", json!({"id": frame, "data": b64(png), "density": density})))
}

/// Writes Oskar's marks on a layer: `marks` is a JSON object `{"oskar.stamp": "…", …}` (a null
/// value removes the mark). FigCraft's own "node.set" with pluginData, so marks of any length (the
/// baseline) go in after import, where the reader keeps at most 4,096 characters per mark.
#[wasm_bindgen]
pub fn mark(handle: u32, id: u64, marks: &str) -> Result<String, JsError> {
    let marks: Value = serde_json::from_str(marks).map_err(err)?;
    with(handle, |s| run(s, "node.set", json!({"ids": [id], "props": {"pluginData": marks}})))
}

/// Marks a frame ready for dev: FigCraft keeps it as it is now, and `changes` lists what was
/// edited since (the exit's "design_changes"). The walk marks every top-level frame before the copy
/// first opens, so open, look and close leave nothing to hand over.
#[wasm_bindgen]
pub fn ready(handle: u32, frame: u64) -> Result<String, JsError> {
    with(handle, |s| run(s, "node.set", json!({"ids": [frame], "devStatus": "readyForDev"})))
}

/// The file's variables as FigCraft's JSON ("variable.export", format json): the input of Oskar's
/// tokens.css writer (F5.2) and of the variables-at-open check of the exit (F3.2).
#[wasm_bindgen]
pub fn tokens(handle: u32) -> Result<String, JsError> {
    with(handle, |s| run(s, "variable.export", json!({"format": "json"})))
}

/// `design_audit`: "design.audit".
#[wasm_bindgen]
pub fn audit(handle: u32) -> Result<String, JsError> {
    with(handle, |s| run(s, "design.audit", json!({})))
}

/// A frame drawn as PNG (CPU, tiny-skia).
#[wasm_bindgen]
pub fn render(handle: u32, frame: u64, scale: f64) -> Result<Vec<u8>, JsError> {
    with(handle, |s| {
        let d = s.doc().map_err(err)?;
        let pix = figcraft_render::render_node(d, NodeId(frame), scale).ok_or_else(|| JsError::new("nothing to draw"))?;
        figcraft_render::encode_png(&pix).map_err(err)
    })
}

/// Closes a working copy and frees its session.
#[wasm_bindgen]
pub fn close(handle: u32) {
    OPEN.with(|o| o.borrow_mut().remove(&handle));
}

/// Publishes this document's components, component sets, styles, and variable collections as an
/// embedded FigCraft Library (`library.publish`). Idempotent: if there are no changes since the
/// previous publish, returns the existing manifest summary with `"unchanged": true`.
#[wasm_bindgen]
pub fn publish_library(handle: u32, description: Option<String>) -> Result<String, JsError> {
    with(handle, |s| {
        let mut params = json!({});
        if let Some(desc) = description.filter(|d| !d.trim().is_empty()) {
            params["description"] = json!(desc);
        }
        match s.execute("library.publish", &params) {
            Ok(v) => Ok(v.to_string()),
            Err(e) => {
                let msg = e.to_string();
                if msg.contains("no changes to publish")
                    && let Ok(doc) = s.doc()
                    && let Some(pub_lib) = doc.published.as_ref()
                {
                    let m = &pub_lib.manifest;
                    return Ok(json!({
                        "id": m.id,
                        "name": m.name,
                        "version": m.version,
                        "components": m.components.iter().filter(|a| a.published).count(),
                        "styles": m.styles.iter().filter(|a| a.published).count(),
                        "collections": m.collections.iter().filter(|a| a.published).count(),
                        "variables": m.variables.iter().filter(|a| a.published).count(),
                        "unchanged": true
                    })
                    .to_string());
                }
                Err(err(e))
            }
        }
    })
}

/// Lists enabled libraries and this file's published library status (`library.list`).
#[wasm_bindgen]
pub fn list_libraries(handle: u32, with_assets: bool) -> Result<String, JsError> {
    with(handle, |s| run(s, "library.list", json!({"assets": with_assets})))
}

/// Registers `.figcraft` library bytes into the session cache under `path` without modifying the doc.
#[wasm_bindgen]
pub fn register_library(handle: u32, path: &str, bytes: &[u8]) -> Result<String, JsError> {
    with(handle, |s| run(s, "library.register", json!({"path": path, "data": b64(bytes)})))
}

/// Enables a `.figcraft` library from raw bytes under virtual path `path` (`library.add`).
#[wasm_bindgen]
pub fn add_library(handle: u32, path: &str, bytes: &[u8]) -> Result<String, JsError> {
    with(handle, |s| run(s, "library.add", json!({"path": path, "data": b64(bytes)})))
}

/// Pulls pending updates from all enabled libraries (`library.acceptUpdates`).
#[wasm_bindgen]
pub fn accept_library_updates(handle: u32) -> Result<String, JsError> {
    with(handle, |s| run(s, "library.acceptUpdates", json!({})))
}

/// Returns a structured inventory of pages, frames, components, styles, variables, and libraries
/// in this `.figcraft` file for Creative Director / agent inspection.
#[wasm_bindgen]
pub fn inspect_assets(handle: u32) -> Result<String, JsError> {
    with(handle, |s| {
        let libs = s.execute("library.list", &json!({"assets": false})).unwrap_or_else(|_| json!({}));
        let vars_export = s.execute("variable.export", &json!({"format": "json"})).unwrap_or_else(|_| json!({}));
        let d = s.doc().map_err(err)?;
        let pages: Vec<Value> = d
            .pages
            .iter()
            .filter_map(|pid| {
                let p = d.node(*pid)?;
                let frames: Vec<Value> = p
                    .children
                    .iter()
                    .filter_map(|cid| {
                        let c = d.node(*cid)?;
                        Some(json!({
                            "id": cid.0,
                            "name": c.name,
                            "type": c.kind.type_name(),
                            "width": c.width,
                            "height": c.height,
                        }))
                    })
                    .collect();
                Some(json!({
                    "id": pid.0,
                    "name": p.name,
                    "childCount": p.children.len(),
                    "topFrames": frames,
                }))
            })
            .collect();
        let components: Vec<Value> = figcraft_engine::library::local_components(d)
            .into_iter()
            .filter_map(|cid| {
                let n = d.node(cid)?;
                let page_id = d.page_of(cid).map(|p| p.0);
                Some(json!({
                    "id": cid.0,
                    "name": n.name,
                    "type": n.kind.type_name(),
                    "width": n.width,
                    "height": n.height,
                    "pageId": page_id,
                }))
            })
            .collect();
        let styles: Vec<Value> = d
            .styles
            .iter()
            .map(|st| {
                json!({ "id": st.id, "name": st.name, "type": st.kind.type_name() })
            })
            .collect();
        let collections: Vec<Value> = d
            .variables
            .collections
            .iter()
            .map(|c| {
                let count = d.variables.variables.iter().filter(|v| v.collection == c.id).count();
                let modes: Vec<Value> = c.modes.iter().map(|m| json!({"id": m.id, "name": m.name})).collect();
                json!({ "id": c.id, "name": c.name, "modes": modes, "variableCount": count })
            })
            .collect();
        Ok(json!({
            "name": d.name,
            "imageCount": d.images.len(),
            "pages": pages,
            "components": components,
            "styles": styles,
            "variableCollections": collections,
            "variablesExport": vars_export,
            "libraries": libs,
        })
        .to_string())
    })
}

/// Places or replaces an image on the canvas from raw PNG/JPEG/WebP/SVG bytes.
/// `options_json`: `{ target?: number, mode?: "fill"|"fit"|"crop"|"tile", x?: number, y?: number, width?: number, height?: number, replace?: boolean }`.
#[wasm_bindgen]
pub fn place_image(handle: u32, bytes: &[u8], name: &str, options_json: &str) -> Result<String, JsError> {
    let opts: Value = if options_json.trim().is_empty() {
        json!({})
    } else {
        serde_json::from_str(options_json).map_err(err)?
    };
    // An SVG (a logo, F of the Nano Banana 3 plan, 17 Dec 2026) comes in as vector layers through FigCraft's SVG
    // reader — the same one a page's inline SVGs go through — into the target frame, or onto the page, at x/y.
    if name.to_ascii_lowercase().ends_with(".svg") {
        let x = opts.get("x").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let y = opts.get("y").and_then(|v| v.as_f64()).unwrap_or(0.0);
        let target = opts.get("target").and_then(|v| v.as_u64());
        return with(handle, |s| {
            let parent = match target {
                Some(t) => NodeId(t),
                None => s.page().map_err(err)?,
            };
            let doc = s.doc_mut().map_err(err)?;
            let im = figcraft_svg::import_svg_with_notes(doc, bytes, parent, x, y, name).map_err(err)?;
            Ok(json!({"action": "svg.import", "parent": parent.0, "frame": im.frame.0, "notes": im.notes}).to_string())
        });
    }
    let data = b64(bytes);
    with(handle, |s| {
        if let Some(target) = opts.get("target").and_then(|v| v.as_u64()) {
            let try_replace = opts.get("replace").and_then(|v| v.as_bool()).unwrap_or(true);
            if try_replace && let Ok(v) = s.execute("image.replace", &json!({"ids": [target], "data": data})) {
                return Ok(json!({"action": "image.replace", "target": target, "result": v}).to_string());
            }
            let mode = opts.get("mode").and_then(|v| v.as_str()).unwrap_or("fill");
            let v = s
                .execute("image.place", &json!({"target": target, "data": data, "name": name, "mode": mode}))
                .map_err(err)?;
            return Ok(json!({"action": "image.place", "target": target, "result": v}).to_string());
        }
        let mut p = json!({
            "data": data,
            "name": name,
            "mode": opts.get("mode").and_then(|v| v.as_str()).unwrap_or("fill"),
        });
        for k in ["x", "y", "width", "height"] {
            if let Some(val) = opts.get(k).filter(|v| !v.is_null()) {
                p[k] = val.clone();
            }
        }
        let v = s.execute("image.place", &p).map_err(err)?;
        Ok(json!({"action": "image.place", "result": v}).to_string())
    })
}

fn allowed_edit_command(cmd: &str) -> bool {
    const ALLOWED_PREFIXES: &[&str] = &[
        "node.",
        "text.",
        "fill.",
        "stroke.",
        "effect.",
        "layout.",
        "transform.",
        "arrange.",
        "object.",
        "shape.",
        "bool.",
        "vector.",
        "style.",
        "variable.",
        "component.",
        "instance.",
        "library.",
        "image.",
        "page.",
        "select.",
        "comment.",
        "grid.",
        "guide.",
        "inspect.",
        "design.",
    ];
    const ALLOWED_EXACT: &[&str] = &["edit.delete", "edit.duplicate", "dev.compare"];
    if cmd == "library.publishToServer" || cmd == "file.open" || cmd == "file.save" || cmd == "file.saveAs" {
        return false;
    }
    ALLOWED_EXACT.contains(&cmd) || ALLOWED_PREFIXES.iter().any(|p| cmd.starts_with(p))
}

/// Executes a batch of FigCraft design/asset commands (`[{command, params}]`) on an open working copy.
#[wasm_bindgen]
pub fn edit_batch(handle: u32, commands_json: &str) -> Result<String, JsError> {
    let steps: Vec<Value> = serde_json::from_str(commands_json).map_err(err)?;
    with(handle, |s| {
        let mut results = Vec::with_capacity(steps.len());
        let mut succeeded = 0usize;
        for (idx, step) in steps.iter().enumerate() {
            let cmd = step
                .get("command")
                .and_then(|v| v.as_str())
                .ok_or_else(|| JsError::new(&format!("step {idx}: missing `command` string")))?;
            if !allowed_edit_command(cmd) {
                return Err(JsError::new(&format!("step {idx}: command `{cmd}` is not allowed in canvas_edit")));
            }
            let params = step.get("params").cloned().unwrap_or_else(|| json!({}));
            match s.execute(cmd, &params) {
                Ok(v) => {
                    succeeded += 1;
                    results.push(json!({"index": idx, "command": cmd, "ok": true, "result": v}));
                }
                Err(e) => {
                    return Err(JsError::new(&format!("step {idx} (`{cmd}`): {e}")));
                }
            }
        }
        Ok(json!({"executed": succeeded, "results": results}).to_string())
    })
}
