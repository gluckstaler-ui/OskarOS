//! PSD/PSB packing (via PhotoCraft's `craft-psd`) and alpha matting/defringe + mask refinement
//! helpers for Nano Banana 3 layered & transparent outputs.

use craft_psd::blend::BlendMode;
use craft_psd::builder::{LayerSpec, PixelData, PsdBuilder};
use craft_psd::compression::Compression;
use craft_psd::header::Version;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PsdLayerMeta {
    pub name: String,
    #[serde(default = "default_opacity")]
    pub opacity: u8,
    #[serde(default = "default_visible")]
    pub visible: bool,
    #[serde(default)]
    pub blend_mode: String,
    /// Optional explicit width/height/offset (defaults to full document canvas).
    pub width: Option<u32>,
    pub height: Option<u32>,
    #[serde(default)]
    pub left: i32,
    #[serde(default)]
    pub top: i32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PsdPackSpec {
    pub width: u32,
    pub height: u32,
    #[serde(default = "default_dpi")]
    pub dpi: f64,
    #[serde(default)]
    pub force_psb: bool,
    pub layers: Vec<PsdLayerMeta>,
}

fn default_opacity() -> u8 {
    255
}
fn default_visible() -> bool {
    true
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

fn blend_channel(mode: BlendMode, b: f32, s: f32) -> f32 {
    match mode {
        BlendMode::Multiply => b * s,
        BlendMode::Screen => 1.0 - (1.0 - b) * (1.0 - s),
        BlendMode::Overlay => {
            if b < 0.5 {
                2.0 * b * s
            } else {
                1.0 - 2.0 * (1.0 - b) * (1.0 - s)
            }
        }
        BlendMode::SoftLight => (1.0 - 2.0 * s) * b * b + 2.0 * s * b,
        BlendMode::HardLight => {
            if s < 0.5 {
                2.0 * b * s
            } else {
                1.0 - 2.0 * (1.0 - b) * (1.0 - s)
            }
        }
        BlendMode::Darken => b.min(s),
        BlendMode::Lighten => b.max(s),
        BlendMode::Difference => (b - s).abs(),
        BlendMode::Exclusion => b + s - 2.0 * b * s,
        _ => s,
    }
}

/// Composite visible layers bottom-to-top onto a straight RGBA8 canvas so Photoshop / Finder
/// QuickLook / Lightroom always get a faithful merged composite (`ImageData`).
fn composite_merged(w: usize, h: usize, layers: &[(&PsdLayerMeta, &[u8])]) -> Vec<u8> {
    let mut dst = vec![0.0f32; w * h * 4]; // premultiplied RGB + alpha
    for (meta, rgba) in layers {
        if !meta.visible || meta.opacity == 0 {
            continue;
        }
        let lw = meta.width.unwrap_or(w as u32) as usize;
        let lh = meta.height.unwrap_or(h as u32) as usize;
        let op = f32::from(meta.opacity) / 255.0;
        let mode = parse_blend_mode(&meta.blend_mode);
        for ly in 0..lh {
            let dy = meta.top + ly as i32;
            if dy < 0 || dy >= h as i32 {
                continue;
            }
            let dy = dy as usize;
            for lx in 0..lw {
                let dx = meta.left + lx as i32;
                if dx < 0 || dx >= w as i32 {
                    continue;
                }
                let dx = dx as usize;
                let si = (ly * lw + lx) * 4;
                let sa = (f32::from(rgba[si + 3]) / 255.0) * op;
                if sa <= 0.0 {
                    continue;
                }
                let sr = f32::from(rgba[si]) / 255.0;
                let sg = f32::from(rgba[si + 1]) / 255.0;
                let sb = f32::from(rgba[si + 2]) / 255.0;

                let di = (dy * w + dx) * 4;
                let da = dst[di + 3];
                let out_a = sa + da * (1.0 - sa);
                if out_a <= 0.0 {
                    continue;
                }
                if da <= 0.0 || matches!(mode, BlendMode::Normal) {
                    dst[di] = sr * sa + dst[di] * (1.0 - sa);
                    dst[di + 1] = sg * sa + dst[di + 1] * (1.0 - sa);
                    dst[di + 2] = sb * sa + dst[di + 2] * (1.0 - sa);
                    dst[di + 3] = out_a;
                } else {
                    let dr = (dst[di] / da).clamp(0.0, 1.0);
                    let dg = (dst[di + 1] / da).clamp(0.0, 1.0);
                    let db = (dst[di + 2] / da).clamp(0.0, 1.0);
                    let br = blend_channel(mode, dr, sr);
                    let bg = blend_channel(mode, dg, sg);
                    let bb = blend_channel(mode, db, sb);
                    dst[di] = (1.0 - da) * sr * sa + (1.0 - sa) * dst[di] + sa * da * br;
                    dst[di + 1] = (1.0 - da) * sg * sa + (1.0 - sa) * dst[di + 1] + sa * da * bg;
                    dst[di + 2] = (1.0 - da) * sb * sa + (1.0 - sa) * dst[di + 2] + sa * da * bb;
                    dst[di + 3] = out_a;
                }
            }
        }
    }
    let mut out = vec![0u8; w * h * 4];
    for (p, o) in dst.chunks_exact(4).zip(out.chunks_exact_mut(4)) {
        let a = p[3].clamp(0.0, 1.0);
        if a > 1e-6 {
            o[0] = ((p[0] / a).clamp(0.0, 1.0) * 255.0).round() as u8;
            o[1] = ((p[1] / a).clamp(0.0, 1.0) * 255.0).round() as u8;
            o[2] = ((p[2] / a).clamp(0.0, 1.0) * 255.0).round() as u8;
            o[3] = (a * 255.0).round() as u8;
        }
    }
    out
}

/// Packs one or more straight RGBA8 layers (ordered bottom-to-top) into a Photoshop PSD/PSB binary
/// using PhotoCraft's `craft-psd` crate.
pub fn pack_psd_from_buffers(spec_json: &str, layer_buffers: Vec<Vec<u8>>) -> Result<Vec<u8>, String> {
    let spec: PsdPackSpec = serde_json::from_str(spec_json).map_err(|e| format!("psd spec: {e}"))?;
    if spec.width == 0 || spec.height == 0 {
        return Err("PSD width and height must be positive".into());
    }
    if spec.layers.is_empty() {
        return Err("PSD requires at least one layer".into());
    }
    if spec.layers.len() != layer_buffers.len() {
        return Err(format!("layer count mismatch: {} metadata entries vs {} buffers", spec.layers.len(), layer_buffers.len()));
    }
    for (i, (meta, buf)) in spec.layers.iter().zip(layer_buffers.iter()).enumerate() {
        let lw = meta.width.unwrap_or(spec.width) as usize;
        let lh = meta.height.unwrap_or(spec.height) as usize;
        let expected = lw.checked_mul(lh).and_then(|n| n.checked_mul(4)).ok_or("layer dimension overflow")?;
        if buf.len() != expected {
            return Err(format!("layer {i} ({}): expected {expected} RGBA bytes ({lw}x{lh}), got {}", meta.name, buf.len()));
        }
    }

    let refs: Vec<(&PsdLayerMeta, &[u8])> = spec.layers.iter().zip(layer_buffers.iter()).map(|(m, b)| (m, b.as_slice())).collect();
    let merged = composite_merged(spec.width as usize, spec.height as usize, &refs);

    let needs_psb = spec.force_psb || spec.width > 30_000 || spec.height > 30_000;
    let version = if needs_psb { Version::Psb } else { Version::Psd };

    let mut builder = PsdBuilder::new(spec.width, spec.height)
        .version(version)
        .compression(Compression::Rle)
        .resolution(if spec.dpi > 0.0 { spec.dpi } else { 72.0 });

    for (meta, buf) in spec.layers.into_iter().zip(layer_buffers.into_iter()) {
        let lw = meta.width.unwrap_or(spec.width);
        let lh = meta.height.unwrap_or(spec.height);
        let mut layer = LayerSpec::new(meta.name, meta.left, meta.top, lw, lh, PixelData::Rgba8(buf));
        layer.opacity = meta.opacity;
        layer.visible = meta.visible;
        layer.blend_mode = parse_blend_mode(&meta.blend_mode);
        builder.push_layer(layer);
    }

    builder.composite(PixelData::Rgba8(merged));
    let psd = builder.build().map_err(|e| format!("psd build: {e}"))?;
    psd.to_bytes().map_err(|e| format!("psd encode: {e}"))
}

/// Convenience wrapper for wasm_bindgen: single concatenated buffer of full-canvas RGBA8 layers.
pub fn pack_psd_concat(spec_json: &str, concat_rgba: &[u8]) -> Result<Vec<u8>, String> {
    let spec: PsdPackSpec = serde_json::from_str(spec_json).map_err(|e| format!("psd spec: {e}"))?;
    let mut offset = 0usize;
    let mut bufs = Vec::with_capacity(spec.layers.len());
    for meta in &spec.layers {
        let lw = meta.width.unwrap_or(spec.width) as usize;
        let lh = meta.height.unwrap_or(spec.height) as usize;
        let len = lw.checked_mul(lh).and_then(|n| n.checked_mul(4)).ok_or("layer dimension overflow")?;
        if offset + len > concat_rgba.len() {
            return Err(format!("concat_rgba truncated at layer '{}' (need {}, have {})", meta.name, offset + len, concat_rgba.len()));
        }
        bufs.push(concat_rgba[offset..offset + len].to_vec());
        offset += len;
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
    name: String,
    group: String,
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
    /// Nodes bottom to top. A group's eye and opacity act on what is in it, as Photoshop shows it.
    fn walk(&mut self, nodes: &[craft_psd::tree::LayerNode], group: &str, visible: bool, opacity: f32) -> Result<(), String> {
        let mut base: Option<usize> = None; // the layer a clipped one is clipped to
        for node in nodes {
            let Some(layer) = self.file.layer(node.index()) else { continue };
            let rec = layer.record;
            let on = visible && rec.is_visible();
            let op = opacity * f32::from(rec.opacity) / 255.0;
            if node.is_group() {
                let name = layer.name();
                let path = if group.is_empty() { name } else { format!("{group} / {name}") };
                self.walk(node.children(), &path, on, op)?;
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
            self.out.push(ReadLayer {
                name,
                group: group.to_string(),
                visible: on,
                opacity: (op * fill * 255.0).round() as u8,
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
    r.walk(&file.layer_tree(), "", true, 1.0)?;
    let rgb = matches!(file.header.color_mode, craft_psd::header::ColorMode::Rgb);
    let icc = if rgb { file.icc_profile().unwrap_or(&[]) } else { &[] };
    // without a real merged picture (Maximize Compatibility off) the caller composites the layers itself
    let merged = if r.out.is_empty() || file.has_real_merged_data() != Some(false) { file.composite_rgba8().ok().map(|i| i.data) } else { None };
    let layers: Vec<serde_json::Value> = r
        .out
        .iter()
        .map(|l| serde_json::json!({"name": l.name, "group": l.group, "visible": l.visible, "opacity": l.opacity, "blend": l.blend, "left": l.left, "top": l.top, "width": l.width, "height": l.height}))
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

    #[test]
    fn what_is_packed_is_read() {
        let spec = r#"{"width":4,"height":2,"layers":[{"name":"Grund"},{"name":"Biene","visible":false,"opacity":128,"width":2,"height":1,"left":1,"top":1}]}"#;
        let ground = [10u8, 20, 30, 255].repeat(8);
        let bee = vec![200, 100, 0, 255, 0, 0, 0, 0];
        let psd = pack_psd_from_buffers(spec, vec![ground.clone(), bee.clone()]).unwrap();
        let out = read_psd(&psd).unwrap();
        let n = u32::from_le_bytes(out[..4].try_into().unwrap()) as usize;
        let meta: serde_json::Value = serde_json::from_slice(&out[4..4 + n]).unwrap();
        assert_eq!((meta["width"].as_u64(), meta["height"].as_u64()), (Some(4), Some(2)));
        let l = &meta["layers"];
        assert_eq!((l[0]["name"].as_str(), l[1]["name"].as_str()), (Some("Grund"), Some("Biene")));
        assert_eq!((l[1]["visible"].as_bool(), l[1]["opacity"].as_u64(), l[1]["left"].as_i64(), l[1]["top"].as_i64()), (Some(false), Some(128), Some(1), Some(1)));
        assert_eq!(&out[4 + n..4 + n + 32], &ground[..]);
        let w = l[1]["width"].as_u64().unwrap() as usize * l[1]["height"].as_u64().unwrap() as usize * 4;
        assert_eq!(&out[4 + n + 32..4 + n + 36], &bee[..4]);
        assert_eq!(meta["merged"].as_u64(), Some(32));
        assert_eq!(&out[4 + n + 32 + w..4 + n + 36 + w], &[10, 20, 30, 255]); // the bee is off in the merged picture
    }
}
