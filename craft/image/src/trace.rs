//! A picture traced into an SVG (craft-trace, PhotoCraft's and VectorCraft's Image Trace): a logo or a drawing becomes
//! shapes with its own outlines and colours, nothing redrawn by a model.
use craft_trace::{Raster, TraceParams, preset, trace_within};
use std::fmt::Write as _;

/// Traces `w × h` straight RGBA8 with craft-trace's preset `name` ("flat logo", "auto color", "16 colors", …) into an
/// SVG of the same size. Clear places stay clear.
pub fn svg(rgba: &[u8], w: u32, h: u32, name: &str) -> Result<String, String> {
    if rgba.len() != w as usize * h as usize * 4 || w == 0 || h == 0 {
        return Err("invalid RGBA dimensions for a trace".into());
    }
    let params = TraceParams { ignore_background: false, ignore_white: false, ..preset(name).ok_or_else(|| format!("no trace preset \"{name}\""))? };
    let out = trace_within(&Raster { width: w, height: h, rgba: rgba.to_vec() }, &params, 200_000).map_err(|e| format!("trace: {e}"))?;
    if out.paths.is_empty() {
        return Err("nothing to trace in this layer".into());
    }
    let mut s = format!("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 {w} {h}\" width=\"{w}\" height=\"{h}\">\n");
    for p in &out.paths {
        let [r, g, b] = p.color;
        let d = p.path.to_bezpath().to_svg();
        let _ = match p.stroke {
            Some(width) => writeln!(s, "<path d=\"{d}\" fill=\"none\" stroke=\"#{r:02x}{g:02x}{b:02x}\" stroke-width=\"{width:.2}\"/>"),
            None => writeln!(s, "<path d=\"{d}\" fill=\"#{r:02x}{g:02x}{b:02x}\"/>"),
        };
    }
    s.push_str("</svg>\n");
    Ok(s)
}
