//! The Camera Raw develop + PhotoCraft PSD/Matting CLI as a native program, for saves on the MacBook
//! (all cores; the WebAssembly module runs on one). Same code as the module: `craft_image::core` & `craft_image::psd`.
//!   craft-image version
//!   craft-image develop <in.rgba> <w> <h> <settings.json> <out.rgba> [seed]
//!   craft-image pack-psd <spec.json> <out.psd> <layer0.rgba> [layer1.rgba ...]
//!   craft-image read-psd <in.psd> <out.bin>
//!   craft-image trace <in.rgba> <w> <h> <preset> <out.svg>
//!   craft-image defringe <in.rgba> <w> <h> <mode:decontaminate|white|black> <radius> <amount> <out.rgba>
//!   craft-image refine-mask <in.rgba> <w> <h> <expand_px> <feather_px> <out.rgba>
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
                println!("{}", craft_image::core::version());
                Ok(())
            }
            Some("pack-psd") if a.len() >= 5 => {
                let spec = std::fs::read_to_string(&a[2]).map_err(|e| format!("{}: {e}", a[2]))?;
                let out_path = &a[3];
                let mut bufs = Vec::with_capacity(a.len() - 4);
                for p in &a[4..] {
                    bufs.push(std::fs::read(p).map_err(|e| format!("{p}: {e}"))?);
                }
                let bytes = craft_image::psd::pack_psd_from_buffers(&spec, bufs)?;
                std::fs::write(out_path, bytes).map_err(|e| format!("{out_path}: {e}"))?;
                println!("{}", craft_image::core::version());
                Ok(())
            }
            Some("read-psd") if a.len() >= 4 => {
                let bytes = std::fs::read(&a[2]).map_err(|e| format!("{}: {e}", a[2]))?;
                std::fs::write(&a[3], craft_image::psd::read_psd(&bytes)?).map_err(|e| format!("{}: {e}", a[3]))?;
                println!("{}", craft_image::core::version());
                Ok(())
            }
            Some("trace") if a.len() >= 7 => {
                let rgba = std::fs::read(&a[2]).map_err(|e| format!("{}: {e}", a[2]))?;
                let w: u32 = a[3].parse().map_err(|_| "width".to_string())?;
                let h: u32 = a[4].parse().map_err(|_| "height".to_string())?;
                std::fs::write(&a[6], craft_image::trace::svg(&rgba, w, h, &a[5])?).map_err(|e| format!("{}: {e}", a[6]))?;
                println!("{}", craft_image::core::version());
                Ok(())
            }
            Some("defringe") if a.len() >= 9 => {
                let rgba = std::fs::read(&a[2]).map_err(|e| format!("{}: {e}", a[2]))?;
                let w: u32 = a[3].parse().map_err(|_| "width".to_string())?;
                let h: u32 = a[4].parse().map_err(|_| "height".to_string())?;
                let mode = a[5].as_str();
                let radius: u32 = a[6].parse().unwrap_or(4);
                let amount: f32 = a[7].parse().unwrap_or(0.85);
                let out = match mode {
                    "white" => craft_image::psd::remove_matte(&rgba, w, h, true)?,
                    "black" => craft_image::psd::remove_matte(&rgba, w, h, false)?,
                    _ => craft_image::psd::decontaminate(&rgba, w, h, radius, amount)?,
                };
                std::fs::write(&a[8], out).map_err(|e| format!("{}: {e}", a[8]))?;
                println!("{}", craft_image::core::version());
                Ok(())
            }
            Some("refine-mask") if a.len() >= 8 => {
                let rgba = std::fs::read(&a[2]).map_err(|e| format!("{}: {e}", a[2]))?;
                let w: u32 = a[3].parse().map_err(|_| "width".to_string())?;
                let h: u32 = a[4].parse().map_err(|_| "height".to_string())?;
                let expand: i32 = a[5].parse().unwrap_or(0);
                let feather: f32 = a[6].parse().unwrap_or(0.0);
                let out = craft_image::psd::refine_mask(&rgba, w, h, expand, feather)?;
                std::fs::write(&a[7], out).map_err(|e| format!("{}: {e}", a[7]))?;
                println!("{}", craft_image::core::version());
                Ok(())
            }
            _ => Err("usage: craft-image version | develop ... | pack-psd <spec.json> <out.psd> <layer0.rgba>... | read-psd <in.psd> <out.bin> | defringe ... | refine-mask ...".into()),
        }
    };
    if let Err(e) = run() {
        eprintln!("craft-image: {e}");
        std::process::exit(1);
    }
}
