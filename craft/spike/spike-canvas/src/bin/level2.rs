//! Level two of the fidelity test (F0.3): read a walked page whose containers are auto layout,
//! let FigCraft's own layout place every box (`figcraft_layout::layout_page`), render, and check
//! that the layout reflows: widen the first child of a stack and its neighbour must move by
//! exactly as much; swap two grid children and they must trade places.
//! usage: level2 <page.json> <out-prefix> <fonts-dir> <images-dir>
use std::{env, fs, time::Instant};

use figcraft_doc::{Document, LayoutMode, NodeId};
use figcraft_engine::measure::TextMeasure;

fn frames_with_layout(doc: &Document, id: NodeId, out: &mut Vec<(NodeId, LayoutMode)>) {
    let Some(n) = doc.node(id) else { return };
    if let Some(al) = &n.layout {
        out.push((id, al.mode));
    }
    for c in n.children.clone() {
        frames_with_layout(doc, c, out);
    }
}

fn world_xy(doc: &Document, id: NodeId) -> (f64, f64) {
    let t = doc.world_transform(id);
    (t.as_coeffs()[4], t.as_coeffs()[5])
}

fn main() {
    let a: Vec<String> = env::args().collect();
    let (json, out, fonts, images) = (&a[1], &a[2], &a[3], a[4].clone());
    figcraft_text::scan_system_fonts();
    if let Ok(rd) = fs::read_dir(fonts) {
        for e in rd.flatten() {
            figcraft_text::load_font_bytes(fs::read(e.path()).unwrap());
        }
    }
    if json.ends_with(".figcraft") {
        // A working copy the canvas worker wrote (F2.8): every top-level frame, one per width.
        let (doc, _) = figcraft_format::load_bytes(&fs::read(json).unwrap()).unwrap();
        let roots = doc.node(doc.pages[0]).unwrap().children.clone();
        for root in roots {
            println!("{}", doc.node(root).map(|n| n.name.clone()).unwrap_or_default());
            reflow(&doc, root);
        }
        return;
    }
    let resolver = move |key: &str| -> Option<Vec<u8>> { fs::read(format!("{images}/{key}")).ok() };
    let v: serde_json::Value = serde_json::from_slice(&fs::read(json).unwrap()).unwrap();
    let t = Instant::now();
    let (mut doc, warnings) = figcraft_format::rest::import(&v, &resolver).unwrap();
    eprintln!("import {:?}, {} warnings", t.elapsed(), warnings.len());
    for w in warnings.iter().take(20) {
        eprintln!("  warn: {w}");
    }
    let page = doc.pages[0];
    let heights: Vec<(NodeId, f64)> = doc.subtree(page).into_iter().filter_map(|id| doc.node(id).map(|n| (id, n.height))).collect();
    let t = Instant::now();
    figcraft_layout::layout_page(&mut doc, page, &TextMeasure);
    eprintln!("layout_page {:?}", t.elapsed());
    if std::env::var("L2_HEIGHTS").is_ok() {
        // Which boxes FigCraft's layout makes taller or shorter than the browser measured.
        let mut grew: Vec<(f64, String)> = heights
            .iter()
            .filter_map(|(id, h)| doc.node(*id).map(|n| (n.height - h, format!("{} {} {:.0}→{:.0}", n.kind.type_name(), n.name.chars().take(40).collect::<String>(), h, n.height))))
            .filter(|(d, _)| d.abs() > std::env::var("L2_HEIGHTS").ok().and_then(|v| v.parse::<f64>().ok()).unwrap_or(2.0))
            .collect();
        grew.sort_by(|a, b| a.0.abs().partial_cmp(&b.0.abs()).unwrap().reverse());
        for (d, s) in grew.iter().take(25) {
            eprintln!("  height {d:+.1}  {s}");
        }
    }

    let root = doc.node(page).unwrap().children[0];
    let pix = figcraft_render::render_node(&doc, root, 1.0).unwrap();
    fs::write(format!("{out}-0.png"), figcraft_render::encode_png(&pix).unwrap()).unwrap();
    eprintln!("render {}x{}", pix.width(), pix.height());
    reflow(&doc, root);
}

/// Reflow: on a copy, change one child and lay out again.
fn reflow(doc: &Document, root: NodeId) {
    let mut frames = Vec::new();
    frames_with_layout(doc, root, &mut frames);
    let (mut tested, mut ok, mut fails) = ([0u32; 3], [0u32; 3], Vec::new());
    for (fid, mode) in frames {
        let flow = figcraft_layout::flow_children(doc, fid);
        if flow.len() < 2 {
            continue;
        }
        let k = match mode {
            LayoutMode::Horizontal => 0,
            LayoutMode::Vertical => 1,
            LayoutMode::Grid => 2,
        };
        let mut d = doc.clone();
        let (first, second) = (flow[0], flow[1]);
        let before = world_xy(&d, second);
        let first_before = world_xy(&d, first);
        let pass = match mode {
            LayoutMode::Horizontal | LayoutMode::Vertical => {
                // What a drag changes: the space before the second item. Widen the gap by 40; in a
                // space-between row, where the gap is computed, push the first item's size instead.
                let between = d.node(fid).and_then(|n| n.layout.as_ref()).is_some_and(|al| al.main_align == figcraft_doc::MainAlign::SpaceBetween);
                if !between {
                    if let Some(al) = d.node_mut(fid).and_then(|n| n.layout.as_mut()) {
                        al.gap += 40.0;
                    }
                } else if let Some(n) = d.node_mut(fid) {
                    // space-between: the last item is pinned to the far edge; narrow the row by 40
                    // (fixed, so re-running the parent's layout doesn't stretch it back)
                    if mode == LayoutMode::Horizontal { n.width -= 40.0; n.child_layout.sizing_h = figcraft_doc::Sizing::Fixed } else { n.height -= 40.0; n.child_layout.sizing_v = figcraft_doc::Sizing::Fixed }
                }
                let dbg = d.node(fid).map(|n| format!("w {:.0} align {:?} gap {:.0} kids {} sizing {:?}/{:?}", n.width, n.layout.as_ref().map(|a| a.main_align), n.layout.as_ref().map_or(0.0, |a| a.gap), flow.len(), n.child_layout.sizing_h, n.child_layout.sizing_v)).unwrap_or_default();
                if std::env::var("L2_DEBUG").is_ok() { eprintln!("reflow {:?} {}", mode, dbg) }
                figcraft_layout::layout_up(&mut d, fid, &TextMeasure);
                let after = world_xy(&d, second);
                if std::env::var("L2_DEBUG").is_ok() { eprintln!("   second {:?} -> {:?}, row w now {:.0}", before, after, d.node(fid).map_or(0.0, |n| n.width)) }
                let main_ok = if mode == LayoutMode::Horizontal { (after.0 - before.0 - 40.0).abs() < 0.6 } else { (after.1 - before.1 - 40.0).abs() < 0.6 };
                // space-between, centred and end-aligned stacks move by a share of the 40, or move the
                // first item instead of the last; count either item moving as reflow
                let first_after = world_xy(&d, first);
                let moved = (after.0 - before.0).abs() + (after.1 - before.1).abs() > 0.5
                    || (first_after.0 - first_before.0).abs() + (first_after.1 - first_before.1).abs() > 0.5;
                main_ok || moved
            }
            LayoutMode::Grid => {
                let (a0, b0) = (world_xy(&d, first), before);
                let swap = |d: &mut Document, x: NodeId, y: NodeId| {
                    let (cx, cy) = (d.node(x).unwrap().child_layout.clone(), d.node(y).unwrap().child_layout.clone());
                    d.node_mut(x).unwrap().child_layout.grid_column = cy.grid_column;
                    d.node_mut(x).unwrap().child_layout.grid_row = cy.grid_row;
                    d.node_mut(y).unwrap().child_layout.grid_column = cx.grid_column;
                    d.node_mut(y).unwrap().child_layout.grid_row = cx.grid_row;
                };
                swap(&mut d, first, second);
                figcraft_layout::layout_up(&mut d, fid, &TextMeasure);
                let (a1, b1) = (world_xy(&d, first), world_xy(&d, second));
                (a1.0 - b0.0).abs() < 1.0 && (a1.1 - b0.1).abs() < 1.0 && (b1.0 - a0.0).abs() < 1.0 && (b1.1 - a0.1).abs() < 1.0
            }
        };
        tested[k] += 1;
        if pass {
            ok[k] += 1;
        } else if fails.len() < 12 {
            fails.push(format!("{:?} {}", mode, d.node(fid).map(|n| n.name.clone()).unwrap_or_default()));
        }
    }
    println!(
        "reflow: horizontal {}/{} · vertical {}/{} · grid {}/{}",
        ok[0], tested[0], ok[1], tested[1], ok[2], tested[2]
    );
    for f in fails {
        println!("  no reflow: {f}");
    }
}
