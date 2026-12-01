fn main() {
    let p = figcraft_geom::rounded_rect(10.0, 10.0, [3.0; 4], 0.6);
    let b = photocraft_compose::Buffer::transparent(photocraft_geom::Rect::from_xywh(0, 0, 2, 2));
    let s = figcraft_engine::Session::new();
    let _ = &s;
    println!("engine + photocraft linked: {} path elements, {} px", p.elements().len(), b.px.len());
}
