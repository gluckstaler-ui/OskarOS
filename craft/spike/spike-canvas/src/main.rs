use std::{env, fs, time::Instant};

use figcraft_doc::{Document, NodeId, NodeKind};

fn texts(doc: &Document, id: NodeId, out: &mut Vec<String>) {
    let Some(n) = doc.node(id) else { return };
    if matches!(n.kind, NodeKind::Text(_)) {
        let lines = figcraft_text::layout_node(n).map(|(l, _)| l.lines.len()).unwrap_or(0);
        let (w, h) = figcraft_text::auto_size(n).unwrap_or((0.0, 0.0));
        out.push(format!("{}\t{lines}\t{w:.2}\t{h:.2}", n.name.split(' ').next().unwrap_or("")));
    }
    for c in n.children.clone() {
        texts(doc, c, out);
    }
}

fn main() {
    let a: Vec<String> = env::args().collect();
    let (json, out) = (&a[1], &a[2]);
    figcraft_text::scan_system_fonts();
    if let Some(d) = a.get(3) {
        for e in fs::read_dir(d).unwrap().flatten() {
            let fam = figcraft_text::load_font_bytes(fs::read(e.path()).unwrap());
            eprintln!("font {:?} -> {:?}", e.file_name(), fam);
        }
    }
    let images_dir = a.get(4).cloned();
    let resolver = move |key: &str| -> Option<Vec<u8>> { images_dir.as_ref().and_then(|d| fs::read(format!("{d}/{key}")).ok()) };
    let v: serde_json::Value = serde_json::from_slice(&fs::read(json).unwrap()).unwrap();
    let t = Instant::now();
    let (doc, warnings) = figcraft_format::rest::import(&v, &resolver).unwrap();
    eprintln!("import {:?}, {} warnings", t.elapsed(), warnings.len());
    for w in warnings.iter().take(40) {
        eprintln!("  warn: {w}");
    }
    let page = doc.pages[0];
    let kids = doc.node(page).unwrap().children.clone();
    for (i, id) in kids.iter().enumerate() {
        let t = Instant::now();
        let pix = figcraft_render::render_node(&doc, *id, 1.0).unwrap();
        let png = figcraft_render::encode_png(&pix).unwrap();
        fs::write(format!("{out}-{i}.png"), png).unwrap();
        eprintln!("render frame {i}: {:?} {}x{}", t.elapsed(), pix.width(), pix.height());
        let mut rows = Vec::new();
        texts(&doc, *id, &mut rows);
        fs::write(format!("{out}-{i}-texts.tsv"), rows.join("\n")).unwrap();
    }
}
