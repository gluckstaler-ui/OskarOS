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
}
