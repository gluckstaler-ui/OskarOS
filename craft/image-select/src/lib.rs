//! What lies under the pointer, as a real outline: PhotoCraft's classical selection tools (`photocraft_algo::segment`,
//! `matting`) over RGBA bytes. Masks come back as one byte per pixel of their box.
use photocraft_algo::segment::grabcut::{BG, FG, PR_BG, PR_FG, grabcut};
use photocraft_algo::segment::{Region, Sampler, clean_mask, fill_holes_by_model, finish_region, quick, scale_for};
use photocraft_geom::Rect;

/// The picture: straight RGBA, 8 bit.
pub struct Photo {
    pub rgba: Vec<u8>,
    pub w: usize,
    pub h: usize,
}

impl Sampler for Photo {
    fn rgba(&self, r: Rect) -> Vec<[f32; 4]> {
        let mut out = Vec::with_capacity(r.width() as usize * r.height() as usize);
        for y in r.y0..r.y1 {
            for x in r.x0..r.x1 {
                out.push(if x < 0 || y < 0 || x as usize >= self.w || y as usize >= self.h {
                    [0.0; 4]
                } else {
                    let o = (y as usize * self.w + x as usize) * 4;
                    [0, 1, 2, 3].map(|c| f32::from(self.rgba[o + c]) / 255.0)
                });
            }
        }
        out
    }
}

/// Inside a closed line (non-zero winding: a crude line that crosses itself still holds its middle).
fn inside(line: &[(f32, f32)], x: f32, y: f32) -> bool {
    let mut wind = 0;
    for i in 0..line.len() {
        let ((ax, ay), (bx, by)) = (line[i], line[(i + 1) % line.len()]);
        if (ay <= y) != (by <= y) {
            let t = (y - ay) / (by - ay);
            if ax + t * (bx - ax) > x {
                wind += if by > ay { 1 } else { -1 };
            }
        }
    }
    wind != 0
}

/// How far a point is from a closed line.
fn away(line: &[(f32, f32)], x: f32, y: f32) -> f32 {
    let mut best = f32::MAX;
    for i in 0..line.len() {
        let ((ax, ay), (bx, by)) = (line[i], line[(i + 1) % line.len()]);
        let (dx, dy) = (bx - ax, by - ay);
        let t = (((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy).max(1e-6)).clamp(0.0, 1.0);
        best = best.min((x - ax - t * dx).hypot(y - ay - t * dy));
    }
    best
}

/// The belt around a crude line where the colours decide, of the box's shorter side.
const SURE: f32 = 0.035;

impl Photo {
    fn canvas(&self) -> Rect {
        Rect::new(0, 0, self.w as i32, self.h as i32)
    }

    /// The thing in a box (pixels of the picture). `line`: about where it is in the box, when somebody knows.
    pub fn object(&self, b: [f32; 4], line: &[(f32, f32)], work_px: usize) -> Option<Region> {
        let canvas = self.canvas();
        let rect = Rect::new(b[0].floor() as i32, b[1].floor() as i32, b[2].ceil() as i32, b[3].ceil() as i32).intersect(&canvas);
        if rect.width() < 4 || rect.height() < 4 {
            return None;
        }
        if line.len() < 3 {
            return photocraft_algo::segment::grabcut::object_select(self, canvas, rect, work_px);
        }
        let margin = ((rect.width().max(rect.height()) as f32 * 0.12).ceil() as i32).max(8);
        let window = rect.inflate(margin).intersect(&canvas);
        let step = scale_for(window, work_px);
        let img = self.rgb_scaled(window, step);
        let (lw, lh) = (img.w, img.h);
        let mut trimap = vec![BG; lw * lh];
        // the line is crude: well inside it the thing is certain, far outside it certainly not, between them the colours decide
        let sure = rect.width().min(rect.height()) as f32 * SURE;
        for y in 0..lh {
            for x in 0..lw {
                let (cx, cy) = (window.x0 + (x * step + step / 2) as i32, window.y0 + (y * step + step / 2) as i32);
                if rect.contains(cx, cy) {
                    let (px, py) = (cx as f32, cy as f32);
                    let d = away(line, px, py);
                    trimap[y * lw + x] = match (inside(line, px, py), d > sure) {
                        (true, true) => FG,
                        (true, false) => PR_FG,
                        (false, far) => if far && d > sure * 2.5 { BG } else { PR_BG },
                    };
                }
            }
        }
        let (fg, bg) = grabcut(&img, &mut trimap, 5)?;
        let low: Vec<bool> = trimap.iter().map(|t| *t == PR_FG || *t == FG).collect();
        let low = clean_mask(&low, lw, lh, 0.04, 0.0);
        let low = fill_holes_by_model(&low, &img, &fg, &bg, 0.0, 0.05);
        finish_region(self, window, step, &low, lw, lh, Some((&fg, &bg)))
    }

    /// What was probably behind a thing (its box and one byte per pixel of it): PhotoCraft's Content-Aware Fill on a
    /// smaller copy, about `work` pixels for the hole. Only to look at while the model paints the real one.
    /// `not`: boxes (x0, y0, x1, y1, …) nothing is copied from, or a falcon would stand there twice.
    /// Back: the box it covers and RGBA for it, `step` picture pixels to a pixel, clear where nothing was taken out.
    pub fn behind(&self, at: Rect, mask: &[u8], work: usize, not: &[f32]) -> Option<(Rect, usize, usize, Vec<u8>)> {
        let canvas = self.canvas();
        let (mw, mh) = (at.width() as i32, at.height() as i32);
        if mw < 2 || mh < 2 || mask.len() != (mw * mh) as usize {
            return None;
        }
        let grow = ((mw.max(mh) as f32 * 0.018).ceil() as i32).max(3);
        let hole = at.inflate(grow * 2).intersect(&canvas);
        let step = (((hole.width() as f64 * hole.height() as f64) / work as f64).sqrt().ceil() as i32).max(1);
        // three times the hole around its middle is enough to copy from
        let around = (hole.width().max(hole.height()) as i32 / 2).max(40 * step);
        let window = hole.inflate(around).intersect(&canvas);
        let (w, h) = ((window.width() as i32 / step).max(1) as usize, (window.height() as i32 / step).max(1) as usize);
        let mut img = vec![0f32; w * h * 3];
        let mut gone = vec![false; w * h];
        for y in 0..h {
            for x in 0..w {
                let (px, py) = (window.x0 + x as i32 * step, window.y0 + y as i32 * step);
                let (mut sum, mut n, mut m) = ([0u32; 3], 0u32, 0u8);
                let stride = (step / 3).max(1) as usize;
                for j in (0..step).step_by(stride) {
                    for i in (0..step).step_by(stride) {
                        let (qx, qy) = (px + i, py + j);
                        if qx >= canvas.x1 || qy >= canvas.y1 {
                            continue;
                        }
                        let o = (qy as usize * self.w + qx as usize) * 4;
                        for c in 0..3 {
                            sum[c] += u32::from(self.rgba[o + c]);
                        }
                        n += 1;
                        if at.contains(qx, qy) {
                            m = m.max(mask[((qy - at.y0) * mw + qx - at.x0) as usize]);
                        }
                    }
                }
                for c in 0..3 {
                    img[(y * w + x) * 3 + c] = sum[c] as f32 / (n.max(1) as f32 * 255.0);
                }
                gone[y * w + x] = m > 24;
            }
        }
        let hidden = photocraft_algo::content_aware::grow_mask(&gone, w, h, (grow / step).max(1));
        let mut source: Vec<bool> = hidden.iter().map(|v| !v).collect();
        let all = source.clone();
        for b in not.chunks_exact(4) {
            let on = |v: f32, o: i32, n: usize| (((v as i32 - o) / step).max(0) as usize).min(n);
            let (x0, x1) = (on(b[0], window.x0, w), on(b[2], window.x0, w));
            for y in on(b[1], window.y0, h)..on(b[3], window.y0, h) {
                source[y * w + x0..y * w + x1].fill(false);
            }
        }
        if source.iter().filter(|v| **v).count() * 4 < all.iter().filter(|v| **v).count() {
            source = all;
        }
        if !source.iter().any(|v| *v) {
            return None;
        }
        let done = photocraft_algo::content_aware::fill(w, h, 3, &img, &hidden, &source, &photocraft_algo::content_aware::FillOptions::default());
        // only the hole's own box goes back
        let (x0, y0) = (((hole.x0 - window.x0) / step) as usize, ((hole.y0 - window.y0) / step) as usize);
        let (bw, bh) = (((hole.width() as i32 / step).max(1) as usize).min(w - x0), ((hole.height() as i32 / step).max(1) as usize).min(h - y0));
        let mut out = vec![0u8; bw * bh * 4];
        for y in 0..bh {
            for x in 0..bw {
                let k = (y + y0) * w + x + x0;
                for c in 0..3 {
                    out[(y * bw + x) * 4 + c] = (done[k * 3 + c].clamp(0.0, 1.0) * 255.0).round() as u8;
                }
                out[(y * bw + x) * 4 + 3] = if hidden[k] { 255 } else { 0 };
            }
        }
        let r = Rect::new(window.x0 + x0 as i32 * step, window.y0 + y0 as i32 * step, window.x0 + (x0 + bw) as i32 * step, window.y0 + (y0 + bh) as i32 * step);
        Some((r, bw, bh, out))
    }

    /// Photoshop's Quick Selection: what a brush stroke means.
    pub fn brush(&self, points: &[(f32, f32)], size: f32) -> Option<Region> {
        quick::quick_select(self, self.canvas(), points, size)
    }
}

// ── the browser's worker (web/worker.js) ──

use wasm_bindgen::prelude::*;

/// A selection: its box in the picture and one byte of coverage per pixel of it.
#[wasm_bindgen]
pub struct Found {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    mask: Vec<u8>,
}

#[wasm_bindgen]
impl Found {
    pub fn mask(&self) -> Vec<u8> {
        self.mask.clone()
    }
}

impl From<Region> for Found {
    fn from(r: Region) -> Self {
        Found { x: r.bbox.x0, y: r.bbox.y0, w: r.bbox.width() as u32, h: r.bbox.height() as u32, mask: r.mask }
    }
}

/// What was probably behind a thing: where it lies in the picture, and its RGBA pixels (fewer than the picture's).
#[wasm_bindgen]
pub struct Behind {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
    pub pw: u32,
    pub ph: u32,
    rgba: Vec<u8>,
}

#[wasm_bindgen]
impl Behind {
    pub fn rgba(&self) -> Vec<u8> {
        self.rgba.clone()
    }
}

#[wasm_bindgen]
pub struct Picture(Photo);

fn pairs(v: &[f32]) -> Vec<(f32, f32)> {
    v.chunks_exact(2).map(|p| (p[0], p[1])).collect()
}

#[wasm_bindgen]
impl Picture {
    #[wasm_bindgen(constructor)]
    pub fn new(rgba: Vec<u8>, w: usize, h: usize) -> Result<Picture, JsError> {
        if w == 0 || h == 0 || rgba.len() != w * h * 4 {
            return Err(JsError::new("expected RGBA pixels"));
        }
        Ok(Picture(Photo { rgba, w, h }))
    }
    /// The thing in a box [x0, y0, x1, y1], about where `line` (x, y, x, y, …) is.
    pub fn object(&self, b: &[f32], line: &[f32], work_px: usize) -> Option<Found> {
        self.0.object([b[0], b[1], b[2], b[3]], &pairs(line), work_px).map(Found::from)
    }
    /// What a stroke of the selection brush (x, y, x, y, …; its diameter) means.
    pub fn brush(&self, points: &[f32], size: f32) -> Option<Found> {
        self.0.brush(&pairs(points), size).map(Found::from)
    }
    /// What was probably behind a selection (its box and mask).
    pub fn behind(&self, x: i32, y: i32, w: i32, h: i32, mask: &[u8], work: usize, not: &[f32]) -> Option<Behind> {
        self.0.behind(Rect::new(x, y, x + w, y + h), mask, work, not).map(|(r, pw, ph, rgba)| Behind { x: r.x0, y: r.y0, w: r.width() as u32, h: r.height() as u32, pw: pw as u32, ph: ph as u32, rgba })
    }
}
