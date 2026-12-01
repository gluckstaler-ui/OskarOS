use figcraft_color::{Color, Oklch};
use figcraft_doc::BoolOp;
use figcraft_geom::{rounded_rect, svg_path};
use figcraft_pathops::boolean;
use std::time::Instant;
fn main() {
    println!("ROUND   {}", rounded_rect(160.0, 160.0, [48.0; 4], 0.0).to_svg());
    println!("SQUIRCLE {}", rounded_rect(160.0, 160.0, [48.0; 4], 0.6).to_svg());
    let a = svg_path("M10 10H130V130H10Z").unwrap();
    let b = svg_path("M150 70A50 50 0 1 0 50 70A50 50 0 1 0 150 70Z").unwrap();
    let t = Instant::now();
    for (name, op) in [("UNION", BoolOp::Union), ("SUBTRACT", BoolOp::Subtract), ("INTERSECT", BoolOp::Intersect), ("EXCLUDE", BoolOp::Exclude)] {
        println!("{name} {}", boolean(&[a.clone(), b.clone()], op).map(|p| p.to_svg()).unwrap_or_else(|e| format!("error {e:?}")));
    }
    println!("4 booleans: {:.2} ms", t.elapsed().as_secs_f64() * 1e3);
    let c = Color::from_hex("B03A2E").unwrap();
    let o = Oklch::from_color(c);
    println!("#B03A2E -> oklch({:.3} {:.3} {:.1})  parse oklch(62.8% 0.2577 29.23) -> #{}  to_css of that: {}", o.l, o.c, o.h, Color::parse_css("oklch(62.8% 0.2577 29.23)").unwrap().to_hex(), Color::parse_css("oklch(62.8% 0.2577 29.23)").unwrap().to_css());
}
