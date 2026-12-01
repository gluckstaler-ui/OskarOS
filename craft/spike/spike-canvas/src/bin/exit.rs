//! F0.7 / F0.9: one exit by hand, natively. Three steps, each a subcommand:
//!   exit sections <in.figcraft> <out.figcraft>          mark the page frame ready for dev; print its
//!                                                      sections (the body's children) with their boxes
//!   exit edit <in.figcraft> <edits.json> <out.figcraft> apply canvas edits (engine commands), save,
//!                                                      print FigCraft's change list (dev.compare)
//!   exit compare <in.figcraft> <crops-dir>              compare every section against its own crop of a
//!                                                      screenshot (sec-<id>.png), at full size
use std::{env, fs, time::Instant};

use base64::Engine as _;
use serde_json::{Value, json};

fn open(path: &str) -> figcraft_engine::Session {
    figcraft_text::scan_system_fonts();
    if let Ok(dir) = env::var("FONTS") {
        for e in fs::read_dir(dir).into_iter().flatten().flatten() {
            figcraft_text::load_font_bytes(fs::read(e.path()).unwrap());
        }
    }
    let mut s = figcraft_engine::Session::new();
    s.execute("file.open", &json!({"path": path})).unwrap();
    s
}

fn page_frame(s: &figcraft_engine::Session) -> figcraft_doc::NodeId {
    let d = s.doc().unwrap();
    d.node(d.pages[0]).unwrap().children[0]
}

fn sections(s: &figcraft_engine::Session) -> Vec<Value> {
    let d = s.doc().unwrap();
    let top = page_frame(s);
    // The page frame holds the body; its children are the page's sections.
    let body = d.node(top).unwrap().children.iter().copied().find(|c| d.node(*c).is_some_and(|n| n.height > 40.0)).unwrap_or(top);
    d.node(body)
        .unwrap()
        .children
        .iter()
        .filter_map(|id| {
            let n = d.node(*id)?;
            if n.height < 24.0 || !n.visible {
                return None;
            }
            let t = d.world_transform(*id).as_coeffs();
            Some(json!({"id": id.0, "name": n.name, "x": t[4], "y": t[5], "width": n.width, "height": n.height}))
        })
        .collect()
}

fn main() {
    let a: Vec<String> = env::args().collect();
    match a[1].as_str() {
        "sections" => {
            let mut s = open(&a[2]);
            let top = page_frame(&s);
            s.execute("node.set", &json!({"ids": [top.0], "devStatus": "readyForDev"})).unwrap();
            let bytes = figcraft_format::save_bytes(s.doc().unwrap(), None).unwrap();
            fs::write(&a[3], bytes).unwrap();
            println!("{}", json!({"frame": top.0, "sections": sections(&s)}));
        }
        "edit" => {
            let mut s = open(&a[2]);
            let edits: Vec<Value> = serde_json::from_slice(&fs::read(&a[3]).unwrap()).unwrap();
            for e in &edits {
                let r = s.execute(e["cmd"].as_str().unwrap(), &e["params"]);
                eprintln!("{} -> {}", e["cmd"], r.map(|v| v.to_string().chars().take(120).collect::<String>()).unwrap_or_else(|e| format!("ERROR {e}")));
            }
            let bytes = figcraft_format::save_bytes(s.doc().unwrap(), None).unwrap();
            fs::write(&a[4], bytes).unwrap();
            let top = page_frame(&s);
            let t = Instant::now();
            let changes = s.execute("dev.compare", &json!({"id": top.0})).unwrap();
            eprintln!("dev.compare {:?}", t.elapsed());
            println!("{changes}");
        }
        "compare" => {
            let mut s = open(&a[2]);
            let mut out = Vec::new();
            let t = Instant::now();
            for sec in sections(&s) {
                let id = sec["id"].as_u64().unwrap();
                let Ok(png) = fs::read(format!("{}/sec-{id}.png", a[3])) else { continue };
                let data = base64::engine::general_purpose::STANDARD.encode(png);
                match s.execute("inspect.compare", &json!({"id": id, "data": data, "density": 1.0})) {
                    Ok(r) => out.push(json!({"section": id, "name": sec["name"], "changedPercent": r["changedPercent"], "differences": r["differences"]})),
                    Err(e) => out.push(json!({"section": id, "error": e.to_string()})),
                }
            }
            eprintln!("compare {} sections in {:?}", out.len(), t.elapsed());
            println!("{}", Value::Array(out));
        }
        other => panic!("unknown step {other}"),
    }
}
