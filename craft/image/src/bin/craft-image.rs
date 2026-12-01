//! The Camera Raw develop as a native program, for saves on the MacBook (all cores; the WebAssembly
//! module runs on one). Same code as the module: `craft_image::core`.
//!   craft-image version
//!   craft-image develop <in.rgba> <w> <h> <settings.json> <out.rgba> [seed]   (prints the version when done)
fn main() {
    let a: Vec<String> = std::env::args().collect();
    let run = || -> Result<(), String> {
        match a.get(1).map(String::as_str) {
            Some("version") => {
                println!("{}", craft_image::core::version());
                Ok(())
            }
            Some("develop") if a.len() >= 7 => {
                let rgba = std::fs::read(&a[2]).map_err(|e| format!("{}: {e}", a[2]))?;
                let w: u32 = a[3].parse().map_err(|_| "width".to_string())?;
                let h: u32 = a[4].parse().map_err(|_| "height".to_string())?;
                let settings = std::fs::read_to_string(&a[5]).map_err(|e| format!("{}: {e}", a[5]))?;
                let seed: u32 = a.get(7).and_then(|s| s.parse().ok()).unwrap_or(1);
                let out = craft_image::core::develop(&rgba, w, h, &settings, 1.0, seed)?;
                std::fs::write(&a[6], out).map_err(|e| format!("{}: {e}", a[6]))?;
                // What rendered it, for the lineage record.
                println!("{}", craft_image::core::version());
                Ok(())
            }
            _ => Err("usage: craft-image version | develop <in.rgba> <w> <h> <settings.json> <out.rgba> [seed]".into()),
        }
    };
    if let Err(e) = run() {
        eprintln!("craft-image: {e}");
        std::process::exit(1);
    }
}
