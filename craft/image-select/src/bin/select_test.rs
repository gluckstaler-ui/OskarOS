//! select-test <rgba file> <w> <h> <spec file> <out dir>: spec lines "name x0 y0 x1 y1 [x,y x,y …]" → name.bin (box, mask)
use craft_image_select::Photo;
use std::{fs, time::Instant};
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let p = Photo { rgba: fs::read(&a[1]).unwrap(), w: a[2].parse().unwrap(), h: a[3].parse().unwrap() };
    let work: usize = a.get(6).and_then(|v| v.parse().ok()).unwrap_or(60_000);
    for l in fs::read_to_string(&a[4]).unwrap().lines() {
        let f: Vec<&str> = l.split_whitespace().collect();
        let b = [1, 2, 3, 4].map(|i| f[i].parse::<f32>().unwrap());
        let line: Vec<(f32, f32)> = f[5..].iter().map(|q| { let (x, y) = q.split_once(',').unwrap(); (x.parse().unwrap(), y.parse().unwrap()) }).collect();
        for (tag, ln) in [("box", &line[..0]), ("line", &line[..])] {
            let t = Instant::now();
            let r = p.object(b, ln, work);
            println!("{} {tag}: {:.0} ms {:?}", f[0], t.elapsed().as_secs_f32() * 1000.0, r.as_ref().map(|r| r.bbox));
            if let Some(r) = r {
                let mut out = Vec::new();
                for v in [r.bbox.x0, r.bbox.y0, r.bbox.x1, r.bbox.y1] { out.extend_from_slice(&v.to_le_bytes()); }
                out.extend_from_slice(&r.mask);
                fs::write(format!("{}/{}-{tag}.bin", a[5], f[0]), out).unwrap();
            }
        }
    }
}
