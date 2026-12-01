use std::{env, fs, time::Instant};

use serde_json::{Value, json};

fn main() {
    let a: Vec<String> = env::args().collect();
    let (json_path, work, fonts, images, capture) = (&a[1], &a[2], &a[3], &a[4], &a[5]);
    figcraft_text::scan_system_fonts();
    for e in fs::read_dir(fonts).unwrap().flatten() {
        figcraft_text::load_font_bytes(fs::read(e.path()).unwrap());
    }
    let images_dir = images.clone();
    let resolver = move |key: &str| -> Option<Vec<u8>> { fs::read(format!("{images_dir}/{key}")).ok() };
    let v: Value = serde_json::from_slice(&fs::read(json_path).unwrap()).unwrap();
    let (doc, _) = figcraft_format::rest::import(&v, &resolver).unwrap();
    let bytes = figcraft_format::save_bytes(&doc, None).unwrap();
    let file = format!("{work}.figcraft");
    fs::write(&file, &bytes).unwrap();
    println!("working copy {} KB", bytes.len() / 1024);

    let mut s = figcraft_engine::Session::new();
    let t = Instant::now();
    s.execute("file.open", &json!({"path": file})).unwrap();
    println!("file.open {:?}", t.elapsed());
    let frame = {
        let d = s.doc().unwrap();
        d.node(d.pages[0]).unwrap().children[0]
    };
    let fid = serde_json::to_value(frame).unwrap();

    let t = Instant::now();
    match s.execute("inspect.compare", &json!({"id": fid, "path": capture})) {
        Ok(r) => {
            let diffs = r["differences"].as_array().cloned().unwrap_or_default();
            let count = |k: &str| diffs.iter().filter(|d| d["kind"] == k).count();
            let texts = diffs.iter().filter(|d| d["type"] == "TEXT" || d["type"] == "text").count();
            println!("inspect.compare {:?}: changedPercent {} total {} listed {} | position {} color {} content {} | text layers {}", t.elapsed(), r["changedPercent"], r["total"], diffs.len(), count("position"), count("color"), count("content"), texts);
            for d in diffs.iter().take(10) {
                println!("   {} | {} | {} | {}% | offset {} | exp {} act {}", d["name"].as_str().unwrap_or("").chars().take(34).collect::<String>(), d["type"], d["kind"], d["percent"], d["offset"], d["expected"], d["actual"]);
            }
            fs::write(format!("{work}-compare.json"), serde_json::to_string_pretty(&r).unwrap()).unwrap();
        }
        Err(e) => println!("inspect.compare failed: {e}"),
    }

    let t = Instant::now();
    match s.execute("inspect.designContext", &json!({"ids": [fid], "maxNodes": 20000})) {
        Ok(r) => {
            let text = serde_json::to_string(&r).unwrap();
            println!("inspect.designContext {:?}: {} KB of JSON, layers {}, variables {}, fonts {}, assets {}, missing {}, truncated {}", t.elapsed(), text.len() / 1024, r["target"]["layers"], r["variables"].as_array().map(|a| a.len()).unwrap_or(0), r["fonts"], r["assets"].as_array().map(|a| a.len()).unwrap_or(0), r["missing"], r.get("truncated").is_some());
            fs::write(format!("{work}-context.json"), text).unwrap();
        }
        Err(e) => println!("inspect.designContext failed: {e}"),
    }
    match s.execute("dev.compare", &json!({"id": fid})) {
        Ok(r) => println!("dev.compare: changed {} snapshot {} modified {}", r["changed"], r["snapshot"], r["modified"]),
        Err(e) => println!("dev.compare failed: {e}"),
    }
}
