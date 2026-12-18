//! PSD/PSB packing (via PhotoCraft's `craft-psd`) and alpha matting/defringe + mask refinement
//! helpers for Nano Banana 3 layered & transparent outputs.

use craft_psd::blend::BlendMode;
use craft_psd::builder::{GroupSpec, LayerSpec, PixelData, PsdBuilder};
use craft_psd::compression::Compression;
use craft_psd::header::Version;
use craft_psd::smart::{PlacedLayerOptions, SmartObject, encode_embedded_file};
use craft_psd::tagged::TaggedBlock;
use serde::Deserialize;

/// One entry of a file, bottom to top: a layer, the start of a group (what follows lies in it), or its end.
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Entry {
    /// `layer` (when absent), `group` or `end`.
    pub kind: String,
    /// Stays with the layer through every save (`lyid`).
    pub id: u32,
    pub name: String,
    pub opacity: Option<u8>,
    pub visible: Option<bool>,
    pub blend_mode: String,
    /// The layer's box in the picture; the whole picture when absent.
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub left: i32,
    pub top: i32,
    /// A vector layer: its SVG, embedded as a Smart Object; the pixels are its rendering.
    pub svg: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PsdPackSpec {
    pub width: u32,
    pub height: u32,
    #[serde(default = "default_dpi")]
    pub dpi: f64,
    /// Bottom to top.
    pub layers: Vec<Entry>,
}

fn default_dpi() -> f64 {
    72.0
}

fn parse_blend_mode(raw: &str) -> BlendMode {
    match raw.trim().to_ascii_lowercase().replace(['-', '_', ' '], "").as_str() {
        "multiply" => BlendMode::Multiply,
        "screen" => BlendMode::Screen,
        "overlay" => BlendMode::Overlay,
        "softlight" => BlendMode::SoftLight,
        "hardlight" => BlendMode::HardLight,
        "darken" => BlendMode::Darken,
        "lighten" => BlendMode::Lighten,
        "colordodge" => BlendMode::ColorDodge,
        "colorburn" => BlendMode::ColorBurn,
        "difference" => BlendMode::Difference,
        "exclusion" => BlendMode::Exclusion,
        _ => BlendMode::Normal,
    }
}

/// A Smart Object's ids, the same for the same layer at every save.
fn object_id(id: u32, salt: u64) -> String {
    let h = (u64::from(id) ^ salt).wrapping_mul(0x9E37_79B9_7F4A_7C15);
    let g = h.rotate_left(29).wrapping_mul(0xBF58_476D_1CE4_E5B9);
    format!("{:08x}-{:04x}-{:04x}-{:04x}-{:012x}", (h >> 32) as u32, (h >> 16) as u16, 0x4000 | (h as u16 & 0x0fff), 0x8000 | ((g >> 48) as u16 & 0x3fff), g & 0xffff_ffff_ffff)
}

/// Packs a layered picture into a Photoshop file: groups, names, eyes, opacity, blend modes, each layer its own box.
/// `buffers`: one straight RGBA8 buffer per layer entry in order, then the flat picture (the whole frame), which
/// Finder, Lightroom and every viewer show.
pub fn pack_psd_from_buffers(spec_json: &str, buffers: Vec<Vec<u8>>) -> Result<Vec<u8>, String> {
    let spec: PsdPackSpec = serde_json::from_str(spec_json).map_err(|e| format!("psd spec: {e}"))?;
    let (w, h) = (spec.width, spec.height);
    if w == 0 || h == 0 {
        return Err("PSD width and height must be positive".into());
    }
    let layers = spec.layers.iter().filter(|e| e.kind.is_empty() || e.kind == "layer").count();
    if layers == 0 || buffers.len() != layers + 1 {
        return Err(format!("{layers} layers need {} pixel buffers (the last is the flat picture), got {}", layers + 1, buffers.len()));
    }
    let size = |w: u32, h: u32| (w as usize).checked_mul(h as usize).and_then(|n| n.checked_mul(4)).ok_or("layer dimension overflow");
    let total: usize = buffers.iter().map(Vec::len).sum();
    // a PSD's layers take at most 4 GB, its sides 30,000 pixels; a PSB has no such limit
    let version = if w > 30_000 || h > 30_000 || total > 3_500_000_000 { Version::Psb } else { Version::Psd };
    let mut builder = PsdBuilder::new(w, h).version(version).compression(Compression::Rle).resolution(if spec.dpi > 0.0 { spec.dpi } else { 72.0 });
    let mut embedded: Vec<u8> = Vec::new();
    let mut buffers = buffers.into_iter();
    // the file's records in order: a layer its own, a group a divider below and its header on top
    let (mut ids, mut open): (Vec<u32>, Vec<u32>) = (Vec::new(), Vec::new());
    for e in spec.layers {
        match e.kind.as_str() {
            "group" => {
                let mut g = GroupSpec::new(e.name);
                g.opacity = e.opacity.unwrap_or(255);
                g.visible = e.visible.unwrap_or(true);
                if !matches!(e.blend_mode.as_str(), "" | "normal" | "pass-through") {
                    g.blend_mode = parse_blend_mode(&e.blend_mode);
                }
                builder.begin_group(g);
                ids.push(0);
                open.push(e.id);
            }
            "end" => {
                builder.end_group().map_err(|e| format!("psd groups: {e}"))?;
                ids.push(open.pop().unwrap_or(0));
            }
            _ => {
                let (lw, lh) = (e.width.unwrap_or(w), e.height.unwrap_or(h));
                let px = buffers.next().ok_or("a layer without pixels")?;
                if px.len() != size(lw, lh)? {
                    return Err(format!("layer \"{}\": {lw} × {lh} needs {} bytes, got {}", e.name, size(lw, lh)?, px.len()));
                }
                let mut layer = LayerSpec::new(e.name.clone(), e.left, e.top, lw, lh, PixelData::Rgba8(px));
                layer.opacity = e.opacity.unwrap_or(255);
                layer.visible = e.visible.unwrap_or(true);
                layer.blend_mode = parse_blend_mode(&e.blend_mode);
                ids.push(e.id);
                if let Some(svg) = &e.svg {
                    let (file, placed) = (object_id(e.id, 1), object_id(e.id, 2));
                    let (x0, y0, x1, y1) = (f64::from(e.left), f64::from(e.top), f64::from(e.left) + f64::from(lw), f64::from(e.top) + f64::from(lh));
                    let object = SmartObject { uuid: file.clone(), quad: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], size: Some([f64::from(lw), f64::from(lh)]), warp: None };
                    let mut data = object.to_placed_layer_data(&PlacedLayerOptions { placed: &placed, resolution: spec.dpi, filter_fx: None, template: None });
                    // a drawing, not a picture (Type 1 vector, 2 raster): Photoshop scales it from its shapes
                    if let Some(k) = data.windows(8).position(|w| w == b"Typelong") {
                        data[k + 8..k + 12].copy_from_slice(&1i32.to_be_bytes());
                    }
                    layer.extra_blocks.push(TaggedBlock::new(*b"SoLd", data));
                    embedded.extend(encode_embedded_file(&file, &format!("{}.svg", e.name), svg.as_bytes()));
                }
                builder.push_layer(layer);
            }
        }
    }
    let flat = buffers.next().ok_or("no flat picture")?;
    if flat.len() != size(w, h)? {
        return Err(format!("the flat picture needs {} bytes, got {}", size(w, h)?, flat.len()));
    }
    builder.composite(PixelData::Rgba8(flat));
    let mut psd = builder.build().map_err(|e| format!("psd build: {e}"))?;
    // the builder numbers the records 1, 2, 3 …; a layer keeps its own number through every save
    if let Some(info) = psd.layer_info.as_mut() {
        for (n, (rec, id)) in info.layers.iter_mut().zip(&ids).enumerate() {
            let id = if *id > 0 { *id } else { 1_000_000 + n as u32 };
            if let Some(b) = rec.blocks.iter_mut().find(|b| b.key == *b"lyid") {
                *b = TaggedBlock::layer_id(id);
            }
        }
    }
    if !embedded.is_empty() {
        psd.global_blocks.push(TaggedBlock::new(*b"lnk2", embedded));
    }
    psd.to_bytes().map_err(|e| format!("psd encode: {e}"))
}

/// For the WebAssembly module: the buffers one after the other, in the same order.
pub fn pack_psd_concat(spec_json: &str, concat_rgba: &[u8]) -> Result<Vec<u8>, String> {
    let spec: PsdPackSpec = serde_json::from_str(spec_json).map_err(|e| format!("psd spec: {e}"))?;
    let sizes = spec.layers.iter().filter(|e| e.kind.is_empty() || e.kind == "layer").map(|e| (e.width.unwrap_or(spec.width), e.height.unwrap_or(spec.height))).chain([(spec.width, spec.height)]);
    let (mut at, mut bufs) = (0usize, Vec::new());
    for (w, h) in sizes {
        let len = w as usize * h as usize * 4;
        bufs.push(concat_rgba.get(at..at + len).ok_or("the pixel buffers are too short")?.to_vec());
        at += len;
    }
    pack_psd_from_buffers(spec_json, bufs)
}

/// Alpha edge color decontamination (matching PhotoCraft `matting::decontaminate_surface`):
/// replaces background color spill in semi-transparent boundary pixels with nearby solid
/// foreground colors weighted by alpha^2, leaving fully opaque and fully transparent pixels untouched.
pub fn decontaminate(rgba: &[u8], w: u32, h: u32, radius: u32, amount: f32) -> Result<Vec<u8>, String> {
    let (w, h) = (w as usize, h as usize);
    if w == 0 || h == 0 || rgba.len() != w * h * 4 {
        return Err("invalid RGBA dimensions for decontaminate".into());
    }
    let amt = amount.clamp(0.0, 1.0);
    let r = radius.clamp(1, 24) as usize;
    if amt <= 0.0 {
        return Ok(rgba.to_vec());
    }
    // Separable box-blur of alpha-weighted foreground color (w_px = alpha^2).
    let n = w * h;
    let mut wr = vec![0.0f32; n];
    let mut wg = vec![0.0f32; n];
    let mut wb = vec![0.0f32; n];
    let mut ww = vec![0.0f32; n];
    for i in 0..n {
        let a = f32::from(rgba[i * 4 + 3]) / 255.0;
        if a > 0.55 {
            let wt = a * a;
            wr[i] = (f32::from(rgba[i * 4]) / 255.0) * wt;
            wg[i] = (f32::from(rgba[i * 4 + 1]) / 255.0) * wt;
            wb[i] = (f32::from(rgba[i * 4 + 2]) / 255.0) * wt;
            ww[i] = wt;
        }
    }
    let blur = |src: &[f32]| -> Vec<f32> {
        let mut tmp = vec![0.0f32; n];
        for y in 0..h {
            let row = y * w;
            let mut acc = 0.0f32;
            let mut cnt = 0usize;
            for x in 0..r.min(w) {
                acc += src[row + x];
                cnt += 1;
            }
            for x in 0..w {
                if x + r < w {
                    acc += src[row + x + r];
                    cnt += 1;
                }
                if x > r {
                    acc -= src[row + x - r - 1];
                    cnt -= 1;
                }
                tmp[row + x] = acc / cnt.max(1) as f32;
            }
        }
        let mut out = vec![0.0f32; n];
        for x in 0..w {
            let mut acc = 0.0f32;
            let mut cnt = 0usize;
            for y in 0..r.min(h) {
                acc += tmp[y * w + x];
                cnt += 1;
            }
            for y in 0..h {
                if y + r < h {
                    acc += tmp[(y + r) * w + x];
                    cnt += 1;
                }
                if y > r {
                    acc -= tmp[(y - r - 1) * w + x];
                    cnt -= 1;
                }
                out[y * w + x] = acc / cnt.max(1) as f32;
            }
        }
        out
    };
    // Two box passes approximate a Gaussian cleanly and fast.
    let br = blur(&blur(&wr));
    let bg = blur(&blur(&wg));
    let bb = blur(&blur(&wb));
    let bw = blur(&blur(&ww));

    let mut out = rgba.to_vec();
    for i in 0..n {
        let a8 = out[i * 4 + 3];
        if a8 == 0 || a8 == 255 {
            continue;
        }
        let wsum = bw[i];
        if wsum <= 1e-5 {
            continue;
        }
        let a = f32::from(a8) / 255.0;
        let k = (1.0 - a) * amt;
        let est = [br[i] / wsum, bg[i] / wsum, bb[i] / wsum];
        for c in 0..3 {
            let orig = f32::from(out[i * 4 + c]) / 255.0;
            let mixed = orig * (1.0 - k) + est[c] * k;
            out[i * 4 + c] = (mixed.clamp(0.0, 1.0) * 255.0).round() as u8;
        }
    }
    Ok(out)
}

/// Remove white or black matte color from translucent edges (PhotoCraft `matting::remove_matte_pixel`).
pub fn remove_matte(rgba: &[u8], w: u32, h: u32, white: bool) -> Result<Vec<u8>, String> {
    let (w, h) = (w as usize, h as usize);
    if w == 0 || h == 0 || rgba.len() != w * h * 4 {
        return Err("invalid RGBA dimensions for remove_matte".into());
    }
    let m = if white { 1.0f32 } else { 0.0f32 };
    let mut out = rgba.to_vec();
    for px in out.chunks_exact_mut(4) {
        let a = f32::from(px[3]) / 255.0;
        if a > 0.0 && a < 1.0 {
            for c in 0..3 {
                let v = f32::from(px[c]) / 255.0;
                let unmatted = ((v - (1.0 - a) * m) / a).clamp(0.0, 1.0);
                px[c] = (unmatted * 255.0).round() as u8;
            }
        }
    }
    Ok(out)
}

/// Morphological expand/contract + Gaussian feather on an RGBA mask (reads luminance/red channel,
/// outputs crisp grayscale RGBA mask). Used before hard-mask editing (`BASE_IMAGE` + `MASK`).
pub fn refine_mask(mask_rgba: &[u8], w: u32, h: u32, expand_px: i32, feather_px: f32) -> Result<Vec<u8>, String> {
    let (w, h) = (w as usize, h as usize);
    if w == 0 || h == 0 || mask_rgba.len() != w * h * 4 {
        return Err("invalid RGBA dimensions for refine_mask".into());
    }
    let n = w * h;
    let mut cur: Vec<f32> = (0..n).map(|i| f32::from(mask_rgba[i * 4]) / 255.0).collect();

    if expand_px != 0 {
        let grow = expand_px > 0;
        let r = expand_px.unsigned_abs().min(32) as usize;
        // Separable morphological dilation/erosion (max/min)
        let mut tmp = vec![0.0f32; n];
        for y in 0..h {
            let row = y * w;
            for x in 0..w {
                let mut v = if grow { 0.0f32 } else { 1.0f32 };
                let x0 = x.saturating_sub(r);
                let x1 = (x + r).min(w - 1);
                for xx in x0..=x1 {
                    v = if grow { v.max(cur[row + xx]) } else { v.min(cur[row + xx]) };
                }
                tmp[row + x] = v;
            }
        }
        let mut next = vec![0.0f32; n];
        for y in 0..h {
            let y0 = y.saturating_sub(r);
            let y1 = (y + r).min(h - 1);
            for x in 0..w {
                let mut v = if grow { 0.0f32 } else { 1.0f32 };
                for yy in y0..=y1 {
                    v = if grow { v.max(tmp[yy * w + x]) } else { v.min(tmp[yy * w + x]) };
                }
                next[y * w + x] = v;
            }
        }
        cur = next;
    }

    if feather_px > 0.25 {
        let sigma = feather_px.clamp(0.25, 48.0);
        let rad = (sigma * 3.0).ceil() as usize;
        let mut kernel = Vec::with_capacity(rad * 2 + 1);
        let mut ksum = 0.0f32;
        for i in 0..=(rad * 2) {
            let d = i as f32 - rad as f32;
            let val = (-0.5 * (d / sigma).powi(2)).exp();
            kernel.push(val);
            ksum += val;
        }
        for v in &mut kernel {
            *v /= ksum;
        }
        let mut tmp = vec![0.0f32; n];
        for y in 0..h {
            let row = y * w;
            for x in 0..w {
                let mut acc = 0.0f32;
                for (ki, &kv) in kernel.iter().enumerate() {
                    let sx = (x as isize + ki as isize - rad as isize).clamp(0, w as isize - 1) as usize;
                    acc += cur[row + sx] * kv;
                }
                tmp[row + x] = acc;
            }
        }
        for y in 0..h {
            for x in 0..w {
                let mut acc = 0.0f32;
                for (ki, &kv) in kernel.iter().enumerate() {
                    let sy = (y as isize + ki as isize - rad as isize).clamp(0, h as isize - 1) as usize;
                    acc += tmp[sy * w + x] * kv;
                }
                cur[y * w + x] = acc;
            }
        }
    }

    let mut out = vec![255u8; n * 4];
    for (i, &v) in cur.iter().enumerate() {
        let g = (v.clamp(0.0, 1.0) * 255.0).round() as u8;
        out[i * 4] = g;
        out[i * 4 + 1] = g;
        out[i * 4 + 2] = g;
        out[i * 4 + 3] = 255;
    }
    Ok(out)
}

// ── Reading (18 Dec 2026): a Photoshop file becomes one of Oskar's layered pictures ──────────────────────────────────

/// One picture layer of the file as Oskar takes it: its pixels inside the canvas, mask and clipping already in the alpha.
struct ReadLayer {
    /// A group: no pixels; the layers with its number as `parent` lie in it.
    group: bool,
    id: u32,
    /// Its place in the answer (from 1), and its group's (0: none).
    n: usize,
    parent: usize,
    name: String,
    /// A Smart Object that shows an SVG.
    svg: Option<Vec<u8>>,
    visible: bool,
    opacity: u8,
    blend: String,
    left: i32,
    top: i32,
    width: usize,
    height: usize,
    rgba: Vec<u8>,
}

struct Reader<'a> {
    file: &'a craft_psd::file::PsdFile,
    w: i32,
    h: i32,
    out: Vec<ReadLayer>,
    /// Layers without pixels of their own (adjustments, empty ones): named for the user, not taken.
    skipped: Vec<String>,
}

impl Reader<'_> {
    /// Nodes bottom to top, a group before what lies in it.
    fn walk(&mut self, nodes: &[craft_psd::tree::LayerNode], parent: usize) -> Result<(), String> {
        let mut base: Option<usize> = None; // the layer a clipped one is clipped to
        for node in nodes {
            let Some(layer) = self.file.layer(node.index()) else { continue };
            let rec = layer.record;
            let id = rec.layer_id().unwrap_or(0);
            if node.is_group() {
                let n = self.out.len() + 1;
                self.out.push(ReadLayer {
                    group: true, id, n, parent, name: layer.name(), svg: None, visible: rec.is_visible(), opacity: rec.opacity,
                    blend: format!("{:?}", rec.blend_mode), left: 0, top: 0, width: 0, height: 0, rgba: Vec::new(),
                });
                self.walk(node.children(), n)?;
                base = None;
                continue;
            }
            let name = layer.name();
            if rec.rect.is_empty() {
                self.skipped.push(name);
                continue;
            }
            let img = layer.rgba8().map_err(|e| format!("layer \"{name}\": {e}"))?;
            let (x0, y0) = (img.left.max(0), img.top.max(0));
            let (x1, y1) = ((img.left + img.width as i32).min(self.w), (img.top + img.height as i32).min(self.h));
            if x1 <= x0 || y1 <= y0 {
                self.skipped.push(name);
                continue;
            }
            let (lw, lh) = ((x1 - x0) as usize, (y1 - y0) as usize);
            let mut rgba = Vec::with_capacity(lw * lh * 4);
            for y in y0..y1 {
                let row = (((y - img.top) as usize) * img.width as usize + (x0 - img.left) as usize) * 4;
                rgba.extend_from_slice(&img.data[row..row + lw * 4]);
            }
            if !rec.layer_mask().is_some_and(craft_psd::layer::LayerMask::disabled) {
                if let Some(mask) = layer.user_mask() {
                    let m = mask.map_err(|e| format!("mask of \"{name}\": {e}"))?;
                    for (i, px) in rgba.chunks_exact_mut(4).enumerate() {
                        let (x, y) = (x0 + (i % lw) as i32 - m.left, y0 + (i / lw) as i32 - m.top);
                        let v = if x >= 0 && y >= 0 && x < m.width as i32 && y < m.height as i32 { m.data[y as usize * m.width as usize + x as usize] } else { m.default_value };
                        px[3] = (u16::from(px[3]) * u16::from(v) / 255) as u8;
                    }
                }
            }
            let clipped = rec.clipping == 1;
            if let (true, Some(b)) = (clipped, base.map(|i| &self.out[i])) {
                for (i, px) in rgba.chunks_exact_mut(4).enumerate() {
                    let (x, y) = (x0 + (i % lw) as i32 - b.left, y0 + (i / lw) as i32 - b.top);
                    let a = if x >= 0 && y >= 0 && (x as usize) < b.width && (y as usize) < b.height { b.rgba[(y as usize * b.width + x as usize) * 4 + 3] } else { 0 };
                    px[3] = (u16::from(px[3]) * u16::from(a) / 255) as u8;
                }
            }
            let fill = f32::from(rec.fill_opacity()) / 255.0;
            let svg = rec.smart_object().and_then(|o| self.file.linked_data(&o.uuid).ok().flatten()).filter(|d| {
                let head = String::from_utf8_lossy(&d[..d.len().min(600)]).to_lowercase();
                head.contains("<svg") || head.contains("<!doctype svg")
            });
            self.out.push(ReadLayer {
                group: false,
                id,
                n: self.out.len() + 1,
                parent,
                name,
                svg: svg.map(std::borrow::Cow::into_owned),
                visible: rec.is_visible(),
                opacity: (f32::from(rec.opacity) * fill).round() as u8,
                blend: format!("{:?}", rec.blend_mode),
                left: x0,
                top: y0,
                width: lw,
                height: lh,
                rgba,
            });
            if !clipped {
                base = Some(self.out.len() - 1);
            }
        }
        Ok(())
    }
}

/// Reads a PSD/PSB. Answers one buffer: u32 (little-endian) length of the JSON, the JSON, then the pixels it lists in
/// order — every layer bottom to top as straight RGBA8 of its own box, then the merged picture, then the ICC profile.
pub fn read_psd(bytes: &[u8]) -> Result<Vec<u8>, String> {
    let file = craft_psd::file::PsdFile::from_bytes(bytes).map_err(|e| format!("not a Photoshop file Oskar can read: {e}"))?;
    let (w, h) = (file.header.width, file.header.height);
    let mut r = Reader { file: &file, w: w as i32, h: h as i32, out: Vec::new(), skipped: Vec::new() };
    r.walk(&file.layer_tree(), 0)?;
    let rgb = matches!(file.header.color_mode, craft_psd::header::ColorMode::Rgb);
    let icc = if rgb { file.icc_profile().unwrap_or(&[]) } else { &[] };
    // without a real merged picture (Maximize Compatibility off) the caller composites the layers itself
    let merged = if r.out.is_empty() || file.has_real_merged_data() != Some(false) { file.composite_rgba8().ok().map(|i| i.data) } else { None };
    let layers: Vec<serde_json::Value> = r
        .out
        .iter()
        .map(|l| serde_json::json!({"group": l.group, "id": l.id, "n": l.n, "parent": l.parent, "name": l.name, "svg": l.svg.as_ref().map(|s| String::from_utf8_lossy(s)), "visible": l.visible, "opacity": l.opacity, "blend": l.blend, "left": l.left, "top": l.top, "width": l.width, "height": l.height}))
        .collect();
    let meta = serde_json::json!({
        "width": w, "height": h, "depth": file.header.depth, "colorMode": format!("{:?}", file.header.color_mode),
        "layers": layers, "skipped": r.skipped, "merged": merged.as_ref().map_or(0, Vec::len), "icc": icc.len(),
    })
    .to_string();
    let mut out = Vec::with_capacity(4 + meta.len() + r.out.iter().map(|l| l.rgba.len()).sum::<usize>() + merged.as_ref().map_or(0, Vec::len) + icc.len());
    out.extend_from_slice(&(meta.len() as u32).to_le_bytes());
    out.extend_from_slice(meta.as_bytes());
    for l in &r.out {
        out.extend_from_slice(&l.rgba);
    }
    if let Some(m) = merged {
        out.extend_from_slice(&m);
    }
    out.extend_from_slice(icc);
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(psd: &[u8]) -> (serde_json::Value, Vec<u8>) {
        let out = read_psd(psd).unwrap();
        let n = u32::from_le_bytes(out[..4].try_into().unwrap()) as usize;
        (serde_json::from_slice(&out[4..4 + n]).unwrap(), out[4 + n..].to_vec())
    }

    #[test]
    fn what_is_packed_is_read() {
        let svg = r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2 1"><path d="M0 0h2v1H0z"/></svg>"#;
        let spec = serde_json::json!({"width": 4, "height": 2, "layers": [
            {"id": 7, "name": "Grund"},
            {"kind": "group", "id": 8, "name": "Garten", "opacity": 200},
            {"id": 9, "name": "Biene", "visible": false, "opacity": 128, "width": 2, "height": 1, "left": 1, "top": 1, "blendMode": "multiply"},
            {"id": 11, "name": "Logo", "width": 2, "height": 1, "svg": svg},
            {"kind": "end"}]})
        .to_string();
        let (ground, bee, logo) = ([10u8, 20, 30, 255].repeat(8), vec![200, 100, 0, 255, 0, 0, 0, 0], vec![0, 0, 0, 255, 0, 0, 0, 255]);
        let flat = [1u8, 2, 3, 255].repeat(8);
        let psd = pack_psd_from_buffers(&spec, vec![ground.clone(), bee.clone(), logo, flat]).unwrap();
        let (meta, px) = read(&psd);
        let l = &meta["layers"];
        assert_eq!(l.as_array().unwrap().iter().map(|l| l["name"].as_str().unwrap()).collect::<Vec<_>>(), ["Grund", "Garten", "Biene", "Logo"]);
        assert_eq!(l[1]["id"].as_u64(), Some(8));
        assert_eq!((l[0]["id"].as_u64(), l[2]["id"].as_u64(), l[1]["group"].as_bool(), l[2]["parent"].as_u64()), (Some(7), Some(9), Some(true), l[1]["n"].as_u64()));
        assert_eq!((l[1]["opacity"].as_u64(), l[2]["visible"].as_bool(), l[2]["opacity"].as_u64(), l[2]["blend"].as_str()), (Some(200), Some(false), Some(128), Some("Multiply")));
        assert_eq!((l[2]["left"].as_i64(), l[2]["top"].as_i64()), (Some(1), Some(1)));
        assert_eq!(l[3]["svg"].as_str(), Some(svg));
        assert_eq!(&px[..32], &ground[..]);
        assert_eq!(&px[32..36], &bee[..4]);
        assert_eq!(&px[px.len() - 32..px.len() - 28], &[1, 2, 3, 255]);
        // the module's way in gives the same file
        let concat = [ground, bee, vec![0, 0, 0, 255, 0, 0, 0, 255], [1u8, 2, 3, 255].repeat(8)].concat();
        assert_eq!(pack_psd_concat(&spec, &concat).unwrap(), psd);
    }
}
