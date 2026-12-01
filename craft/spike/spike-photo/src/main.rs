use photocraft_compose::{Buffer, adjust};
use photocraft_doc::adjust::CurvePoint;
use photocraft_doc::{Adjustment, Rect};
use std::time::Instant;

fn noise(i: usize) -> f32 {
    let mut x = (i as u64).wrapping_mul(0x9E3779B97F4A7C15);
    x ^= x >> 29;
    x = x.wrapping_mul(0xBF58476D1CE4E5B9);
    ((x >> 40) as f32) / 16777216.0
}
fn photo(w: usize, h: usize, x: usize, y: usize) -> [f32; 3] {
    let u = x as f32 / w as f32;
    let v = y as f32 / h as f32;
    let tex = 0.08 * ((x / 7 + y / 5) % 2) as f32 + 0.06 * noise(y * w + x);
    [(0.2 + 0.6 * u + tex).min(1.0), (0.3 + 0.4 * v + tex).min(1.0), (0.5 - 0.3 * u * v + tex).min(1.0)]
}
fn curves() -> Adjustment {
    let p = |i: f32, o: f32| CurvePoint { input: i, output: o };
    Adjustment::Curves {
        master: vec![p(0.0, 0.0), p(0.25, 0.18), p(0.75, 0.84), p(1.0, 1.0)],
        per_channel: [vec![], vec![p(0.0, 0.0), p(0.5, 0.55), p(1.0, 1.0)], vec![]],
        space: Default::default(),
        black: vec![],
        pencil: false,
    }
}
fn buffer(w: usize, h: usize, y0: usize, full_h: usize) -> Buffer {
    let mut b = Buffer::transparent(Rect::from_xywh(0, y0 as i32, w as u32, h as u32));
    for y in 0..h {
        for x in 0..w {
            let c = photo(w, full_h, x, y0 + y);
            b.px[y * w + x] = [c[0], c[1], c[2], 1.0];
        }
    }
    b
}
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let mode = a.get(1).map(String::as_str).unwrap_or("");
    let w: usize = a.get(2).and_then(|s| s.parse().ok()).unwrap_or(6000);
    let h: usize = a.get(3).and_then(|s| s.parse().ok()).unwrap_or(4000);
    match mode {
        // one f32 buffer for the whole image
        "curves-whole" => {
            let mut b = buffer(w, h, 0, h);
            let t = Instant::now();
            adjust::apply(&curves(), &mut b);
            println!("curves whole {}x{}: {:.0} ms  (buffer {} MB)  px0={:?}", w, h, t.elapsed().as_secs_f64() * 1e3, w * h * 16 / 1_000_000, b.px[w * h / 2 + w / 3]);
        }
        // the same image in 256-row strips: the memory a hub render would need
        "curves-strips" => {
            let mut total = 0.0;
            let mut probe = [0.0f32; 4];
            let mut y = 0;
            while y < h {
                let sh = 256.min(h - y);
                let mut b = buffer(w, sh, y, h);
                let t = Instant::now();
                adjust::apply(&curves(), &mut b);
                total += t.elapsed().as_secs_f64();
                if y <= h / 2 && h / 2 < y + sh { probe = b.px[(h / 2 - y) * w + w / 3]; }
                y += sh;
            }
            println!("curves strips {}x{}: {:.0} ms  (strip {} MB)  px0={:?}", w, h, total * 1e3, w * 256 * 16 / 1_000_000, probe);
        }
        // a stack of five adjustments on a preview proxy
        "stack-proxy" => {
            let mut b = buffer(w, h, 0, h);
            let stack = vec![
                curves(),
                Adjustment::Exposure { exposure: 0.35, offset: 0.0, gamma: 1.0 },
                Adjustment::Vibrance { vibrance: 30.0, saturation: 5.0 },
                Adjustment::BrightnessContrast { brightness: 8.0, contrast: 12.0, legacy: false },
                Adjustment::Invert,
            ];
            let t = Instant::now();
            for s in &stack { adjust::apply(s, &mut b); }
            println!("5 adjustments on {}x{}: {:.1} ms", w, h, t.elapsed().as_secs_f64() * 1e3);
        }
        // content-aware fill on a crop: hole hw x hh in the middle
        "fill" => {
            let hw: usize = a.get(4).and_then(|s| s.parse().ok()).unwrap_or(200);
            let hh: usize = a.get(5).and_then(|s| s.parse().ok()).unwrap_or(120);
            let ch = 3;
            let mut img = vec![0.0f32; w * h * ch];
            let mut hole = vec![false; w * h];
            let source = vec![true; w * h];
            for y in 0..h { for x in 0..w {
                let c = photo(w, h, x, y);
                img[(y * w + x) * ch..(y * w + x) * ch + 3].copy_from_slice(&c);
                if x >= (w - hw) / 2 && x < (w + hw) / 2 && y >= (h - hh) / 2 && y < (h + hh) / 2 { hole[y * w + x] = true; }
            }}
            let t = Instant::now();
            let out = photocraft_algo::content_aware::fill(w, h, ch, &img, &hole, &source, &Default::default());
            let i = ((h / 2) * w + w / 2) * ch;
            println!("content-aware fill, hole {}x{} in {}x{}: {:.0} ms  centre before {:?} after {:?}", hw, hh, w, h, t.elapsed().as_secs_f64() * 1e3, &img[i..i + 3], &out[i..i + 3]);
        }
        "each" => {
            let p = |i: f32, o: f32| CurvePoint { input: i, output: o };
            let list: Vec<(&str, Adjustment)> = vec![
                ("curves", curves()),
                ("exposure", Adjustment::Exposure { exposure: 0.35, offset: 0.0, gamma: 1.0 }),
                ("vibrance", Adjustment::Vibrance { vibrance: 30.0, saturation: 5.0 }),
                ("brightness/contrast", Adjustment::BrightnessContrast { brightness: 8.0, contrast: 12.0, legacy: false }),
                ("invert", Adjustment::Invert),
            ];
            let _ = p;
            for (name, adj) in &list {
                let mut b = buffer(w, h, 0, h);
                let t = Instant::now();
                adjust::apply(adj, &mut b);
                println!("{:22} {}x{}: {:7.1} ms", name, w, h, t.elapsed().as_secs_f64() * 1e3);
            }
            // the whole stack baked into a 33^3 lookup table with the same code
            let t = Instant::now();
            let n = 33usize; let mut lut = Vec::with_capacity(n * n * n);
            for b in 0..n { for g in 0..n { for r in 0..n {
                let mut c = [r as f32 / 32.0, g as f32 / 32.0, b as f32 / 32.0, 1.0];
                for (_, adj) in &list[..4] { c = adjust::adjust_color(adj, c); }
                lut.push(c);
            }}}
            println!("bake 4 adjustments into 33^3 LUT: {:.2} ms ({} entries)", t.elapsed().as_secs_f64() * 1e3, lut.len());
        }
        "lut" => {
            let list = vec![curves(), Adjustment::Exposure { exposure: 0.35, offset: 0.0, gamma: 1.0 }, Adjustment::Vibrance { vibrance: 30.0, saturation: 5.0 }, Adjustment::BrightnessContrast { brightness: 8.0, contrast: 12.0, legacy: false }];
            let n = 33usize;
            let t = Instant::now();
            let mut b = Buffer::transparent(Rect::from_xywh(0, 0, (n * n) as u32, n as u32));
            for bb in 0..n { for g in 0..n { for r in 0..n { b.px[bb * n * n + g * n + r] = [r as f32 / 32.0, g as f32 / 32.0, bb as f32 / 32.0, 1.0]; }}}
            for a in &list { adjust::apply(a, &mut b); }
            let bake = t.elapsed().as_secs_f64() * 1e3;
            // error of the LUT preview against the exact per-pixel result, on the test photo
            let mut exact = buffer(w, h, 0, h);
            let src = buffer(w, h, 0, h);
            for a in &list { adjust::apply(a, &mut exact); }
            let lut = |c: [f32; 4]| -> [f32; 3] {
                let f = [c[0].clamp(0.0, 1.0) * 32.0, c[1].clamp(0.0, 1.0) * 32.0, c[2].clamp(0.0, 1.0) * 32.0];
                let i = [(f[0] as usize).min(31), (f[1] as usize).min(31), (f[2] as usize).min(31)];
                let d = [f[0] - i[0] as f32, f[1] - i[1] as f32, f[2] - i[2] as f32];
                let mut o = [0.0f32; 3];
                for k in 0..8 { let (x, y, z) = (k & 1, (k >> 1) & 1, (k >> 2) & 1);
                    let wgt = (if x == 1 { d[0] } else { 1.0 - d[0] }) * (if y == 1 { d[1] } else { 1.0 - d[1] }) * (if z == 1 { d[2] } else { 1.0 - d[2] });
                    let v = b.px[(i[2] + z) * n * n + (i[1] + y) * n + (i[0] + x)];
                    for c in 0..3 { o[c] += wgt * v[c]; } }
                o };
            let (mut maxe, mut sum) = (0.0f32, 0.0f64);
            for (s, e) in src.px.iter().zip(exact.px.iter()) { let l = lut(*s); for c in 0..3 { let d = (l[c] - e[c]).abs(); maxe = maxe.max(d); sum += d as f64; } }
            println!("bake 4 adjustments into a 33^3 table through apply(): {:.2} ms; preview error vs exact on {}x{}: mean {:.2} / max {:.2} of 255 levels", bake, w, h, sum / (src.px.len() * 3) as f64 * 255.0, maxe * 255.0);
        }
        _ => println!("modes: curves-whole | curves-strips | stack-proxy | fill"),
    }
}
