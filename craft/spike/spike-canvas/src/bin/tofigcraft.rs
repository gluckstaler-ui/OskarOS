//! A walked page as a FigCraft working copy: read the Figma file JSON, let FigCraft's layout place
//! the auto layout frames, and write the `.figcraft` (zip with document.json and the pictures).
//! usage: tofigcraft <page.json> <images-dir> <out.figcraft>
use std::{env, fs, time::Instant};

use figcraft_engine::measure::TextMeasure;

fn main() {
    let a: Vec<String> = env::args().collect();
    let (json, images, out) = (&a[1], a[2].clone(), &a[3]);
    figcraft_text::scan_system_fonts();
    let resolver = move |key: &str| -> Option<Vec<u8>> { fs::read(format!("{images}/{key}")).ok() };
    let v: serde_json::Value = serde_json::from_slice(&fs::read(json).unwrap()).unwrap();
    let t = Instant::now();
    let (mut doc, _) = figcraft_format::rest::import(&v, &resolver).unwrap();
    let page = doc.pages[0];
    figcraft_layout::layout_page(&mut doc, page, &TextMeasure);
    let bytes = figcraft_format::save_bytes(&doc, None).unwrap();
    fs::write(out, &bytes).unwrap();
    println!("{} · {:.1} MB · {:?}", out, bytes.len() as f64 / 1e6, t.elapsed());
}
