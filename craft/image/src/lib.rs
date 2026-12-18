//! `craft-image`: what Oskar's TypeScript sees of PhotoCraft's Camera Raw filter
//! (`craft_develop::camera_raw`, at PhotoCraft's craft-libs pin). RGBA bytes and settings JSON in,
//! RGBA bytes and JSON out. The settings are craft-develop's own JSON (`RawDevelopSettings`, camelCase),
//! checked with its `validate()` on every call, so an upstream change shows as a changed answer, not as
//! a broken translation.
//!
//! Two ways in: the WebAssembly exports below (the browser's preview worker and Node), and the plain
//! Rust functions in [`core`] (the native binary `craft-image`, which saves on the MacBook).
use wasm_bindgen::prelude::*;

pub mod psd;

pub mod core {
    use craft_develop::camera_raw::{self as cr, CameraRaw, DevelopInputs};
    use serde_json::json;

    /// Parses and checks settings from JSON; fields left out take craft-develop's defaults.
    pub fn settings(json: &str) -> Result<CameraRaw, String> {
        let s: CameraRaw = serde_json::from_str(json).map_err(|e| format!("settings: {e}"))?;
        s.validate()?;
        Ok(s)
    }

    pub fn frame(rgba: &[u8], w: u32, h: u32) -> Result<(usize, usize), String> {
        let (w, h) = (w as usize, h as usize);
        if w == 0 || h == 0 || rgba.len() != w * h * 4 {
            return Err(format!("expected {w} × {h} RGBA pixels ({} bytes), got {} bytes", w * h * 4, rgba.len()));
        }
        Ok((w, h))
    }

    pub fn inputs(pixel_scale: f32, seed: u32) -> DevelopInputs {
        let pixel_scale = if pixel_scale.is_finite() && pixel_scale > 0.0 { pixel_scale.min(1.0) } else { 1.0 };
        DevelopInputs { seed, pixel_scale, encoding_gamma: 0.0 }
    }

    pub fn to_float(rgba: &[u8]) -> Vec<[f32; 4]> {
        rgba.chunks_exact(4).map(|q| [q[0], q[1], q[2], q[3]].map(|v| f32::from(v) / 255.0)).collect()
    }

    pub fn to_bytes(px: &[[f32; 4]], out: &mut [u8]) {
        for (q, o) in px.iter().zip(out.chunks_exact_mut(4)) {
            for c in 0..4 {
                o[c] = (q[c].clamp(0.0, 1.0) * 255.0).round() as u8;
            }
        }
    }

    pub fn version() -> String {
        json!({"crate": env!("CARGO_PKG_VERSION"), "craftLibs": env!("CRAFT_LIBS_REV")}).to_string()
    }

    /// The whole develop, as craft-develop runs it.
    pub fn develop(rgba: &[u8], w: u32, h: u32, settings_json: &str, pixel_scale: f32, seed: u32) -> Result<Vec<u8>, String> {
        let (w, h) = frame(rgba, w, h)?;
        let p = settings(settings_json)?;
        let mut out = rgba.to_vec();
        if p.is_identity() {
            return Ok(out);
        }
        let mut px = to_float(rgba);
        cr::develop(&mut px, w, h, &p, &inputs(pixel_scale, seed), false);
        to_bytes(&px, &mut out);
        Ok(out)
    }

    /// The settings of develop's stages 1 to 3b (white balance and exposure, Calibration, Dehaze, Highlights and
    /// Shadows, Contrast, Texture, Clarity, Whites and Blacks), every other field at its default. Each of these
    /// stages reads only its own fields, as do the stages after it, so `develop(light)` then `develop(finish)` is
    /// `develop(all)`: the preview keeps the first and reruns only the second while a later control moves.
    pub fn light_part(p: &CameraRaw) -> CameraRaw {
        let mut a = CameraRaw::default();
        a.temperature = p.temperature;
        a.tint = p.tint;
        a.exposure = p.exposure;
        a.calibration_hue = p.calibration_hue;
        a.calibration_sat = p.calibration_sat;
        a.shadow_tint = p.shadow_tint;
        a.dehaze = p.dehaze;
        a.highlights = p.highlights;
        a.shadows = p.shadows;
        a.contrast = p.contrast;
        a.texture = p.texture;
        a.clarity = p.clarity;
        a.whites = p.whites;
        a.blacks = p.blacks;
        a
    }

    /// The settings of the stages after 3b (Presence, Curve, Color Mixer, Color Grading, Detail, Effects): `p` with
    /// the fields of [`light_part`] at their defaults.
    pub fn finish_part(p: &CameraRaw) -> CameraRaw {
        let d = CameraRaw::default();
        let mut b = p.clone();
        b.temperature = d.temperature;
        b.tint = d.tint;
        b.exposure = d.exposure;
        b.calibration_hue = d.calibration_hue;
        b.calibration_sat = d.calibration_sat;
        b.shadow_tint = d.shadow_tint;
        b.dehaze = d.dehaze;
        b.highlights = d.highlights;
        b.shadows = d.shadows;
        b.contrast = d.contrast;
        b.texture = d.texture;
        b.clarity = d.clarity;
        b.whites = d.whites;
        b.blacks = d.blacks;
        b
    }

    /// A photo held for previews: the source, and the source after the last settings' stages 1 to 3b.
    pub struct Held {
        src: Vec<[f32; 4]>,
        w: usize,
        h: usize,
        inputs: DevelopInputs,
        light_key: Option<String>,
        light: Vec<[f32; 4]>,
    }

    impl Held {
        pub fn new(rgba: &[u8], w: u32, h: u32, pixel_scale: f32, seed: u32) -> Result<Held, String> {
            let (w, h) = frame(rgba, w, h)?;
            Ok(Held { src: to_float(rgba), w, h, inputs: inputs(pixel_scale, seed), light_key: None, light: Vec::new() })
        }

        pub fn size(&self) -> (usize, usize) {
            (self.w, self.h)
        }

        /// Whether `settings_json` changes stages 1 to 3b from the last develop (so a develop costs their time too).
        pub fn light_changes(&self, settings_json: &str) -> Result<bool, String> {
            let key = serde_json::to_string(&light_part(&settings(settings_json)?)).map_err(|e| e.to_string())?;
            Ok(self.light_key.as_deref() != Some(key.as_str()))
        }

        /// The held photo developed with the settings, as RGBA bytes.
        pub fn develop(&mut self, settings_json: &str) -> Result<Vec<u8>, String> {
            let p = settings(settings_json)?;
            let (a, b) = (light_part(&p), finish_part(&p));
            let key = serde_json::to_string(&a).map_err(|e| e.to_string())?;
            if self.light_key.as_deref() != Some(key.as_str()) {
                self.light = self.src.clone();
                if !a.is_identity() {
                    cr::develop(&mut self.light, self.w, self.h, &a, &self.inputs, true);
                }
                self.light_key = Some(key);
            }
            let mut px = self.light.clone();
            if !b.is_identity() {
                cr::develop(&mut px, self.w, self.h, &b, &self.inputs, false);
            }
            let mut out = vec![0u8; px.len() * 4];
            to_bytes(&px, &mut out);
            Ok(out)
        }
    }

    pub fn auto_tone(rgba: &[u8], w: u32, h: u32, settings_json: &str) -> Result<String, String> {
        frame(rgba, w, h)?;
        let mut p = settings(settings_json)?;
        cr::auto_tone(&to_float(rgba), &mut p);
        serde_json::to_string(&p).map_err(|e| e.to_string())
    }

    pub fn stats(rgba: &[u8], w: u32, h: u32) -> Result<String, String> {
        frame(rgba, w, h)?;
        let mut bins = [[0u32; 256]; 4];
        let (mut n, mut low_any, mut low_all, mut high_any, mut high_all) = (0u64, 0u64, 0u64, 0u64, 0u64);
        for q in rgba.chunks_exact(4) {
            if q[3] == 0 {
                continue;
            }
            n += 1;
            for c in 0..3 {
                bins[c][q[c] as usize] += 1;
            }
            let l = 0.2126 * f32::from(q[0]) + 0.7152 * f32::from(q[1]) + 0.0722 * f32::from(q[2]);
            bins[3][(l.round() as usize).min(255)] += 1;
            let lows = q[..3].iter().filter(|v| **v == 0).count();
            let highs = q[..3].iter().filter(|v| **v == 255).count();
            low_any += u64::from(lows > 0);
            low_all += u64::from(lows == 3);
            high_any += u64::from(highs > 0);
            high_all += u64::from(highs == 3);
        }
        let share = |k: u64| if n == 0 { 0.0 } else { k as f64 / n as f64 };
        Ok(json!({
            "pixels": n,
            "red": bins[0].to_vec(), "green": bins[1].to_vec(), "blue": bins[2].to_vec(), "luminance": bins[3].to_vec(),
            "clip": {"shadows": {"any": share(low_any), "all": share(low_all)}, "highlights": {"any": share(high_any), "all": share(high_all)}},
        })
        .to_string())
    }
}

fn err(e: String) -> JsError {
    JsError::new(&e)
}

/// The module's own version and the PhotoCraft craft-libs commit it renders with.
#[wasm_bindgen]
pub fn version() -> String {
    core::version()
}

/// Every setting at its default (the filter leaves a photo as it is).
#[wasm_bindgen]
pub fn defaults() -> String {
    serde_json::to_string(&craft_develop::camera_raw::CameraRaw::default()).unwrap_or_default()
}

/// The settings as craft-develop reads them: parsed, checked, written back with every field.
#[wasm_bindgen]
pub fn normalize(settings_json: &str) -> Result<String, JsError> {
    let s = core::settings(settings_json).map_err(err)?;
    serde_json::to_string(&s).map_err(|e| err(e.to_string()))
}

/// Whether the settings leave a photo as it is.
#[wasm_bindgen]
pub fn is_identity(settings_json: &str) -> Result<bool, JsError> {
    Ok(core::settings(settings_json).map_err(err)?.is_identity())
}

/// Develops a `w × h` RGBA photo (8 bits a channel, sRGB) with the settings. `pixel_scale` is the
/// proxy's size over the original's (1 for the original), so radii in pixels match the saved file;
/// `seed` seeds the grain. Alpha is kept.
#[wasm_bindgen]
pub fn develop(rgba: &[u8], w: u32, h: u32, settings_json: &str, pixel_scale: f32, seed: u32) -> Result<Vec<u8>, JsError> {
    core::develop(rgba, w, h, settings_json, pixel_scale, seed).map_err(err)
}

/// Camera Raw's Auto: the settings with Exposure, Contrast, Highlights, Shadows, Whites and Blacks
/// measured from the photo; every other setting as given.
#[wasm_bindgen]
pub fn auto_tone(rgba: &[u8], w: u32, h: u32, settings_json: &str) -> Result<String, JsError> {
    core::auto_tone(rgba, w, h, settings_json).map_err(err)
}

/// The histogram (256 bins each for red, green, blue and BT.709 luminance) and clipping: the share
/// of opaque pixels with a channel at 0 or 255 (`any`) or all three (`all`).
#[wasm_bindgen]
pub fn stats(rgba: &[u8], w: u32, h: u32) -> Result<String, JsError> {
    core::stats(rgba, w, h).map_err(err)
}

/// A photo held for the preview: develops keep the result of stages 1 to 3b, so a change to a later
/// section reruns only the later stages, with the same result as one whole develop.
#[wasm_bindgen]
pub struct Preview(core::Held);

#[wasm_bindgen]
impl Preview {
    #[wasm_bindgen(constructor)]
    pub fn new(rgba: &[u8], w: u32, h: u32, pixel_scale: f32, seed: u32) -> Result<Preview, JsError> {
        core::Held::new(rgba, w, h, pixel_scale, seed).map(Preview).map_err(err)
    }

    #[wasm_bindgen(getter)]
    pub fn width(&self) -> u32 {
        self.0.size().0 as u32
    }

    #[wasm_bindgen(getter)]
    pub fn height(&self) -> u32 {
        self.0.size().1 as u32
    }

    /// Whether these settings change stages 1 to 3b from the last develop.
    pub fn light_changes(&self, settings_json: &str) -> Result<bool, JsError> {
        self.0.light_changes(settings_json).map_err(err)
    }

    pub fn develop(&mut self, settings_json: &str) -> Result<Vec<u8>, JsError> {
        self.0.develop(settings_json).map_err(err)
    }
}

/// Packs concatenated RGBA8 layer buffers into a Photoshop PSD/PSB binary via PhotoCraft's `craft-psd`.
#[wasm_bindgen]
pub fn pack_psd(spec_json: &str, concat_rgba: &[u8]) -> Result<Vec<u8>, JsError> {
    psd::pack_psd_concat(spec_json, concat_rgba).map_err(err)
}

/// Reads a Photoshop file: its layers, merged picture and colour profile in one buffer (`psd::read_psd`).
#[wasm_bindgen]
pub fn read_psd(bytes: &[u8]) -> Result<Vec<u8>, JsError> {
    psd::read_psd(bytes).map_err(err)
}

/// Alpha edge color decontamination for transparent cutouts & decomposed foreground layers.
#[wasm_bindgen]
pub fn decontaminate(rgba: &[u8], w: u32, h: u32, radius: u32, amount: f32) -> Result<Vec<u8>, JsError> {
    psd::decontaminate(rgba, w, h, radius, amount).map_err(err)
}

/// Un-premultiplies white or black matte fringes from semi-transparent alpha edges.
#[wasm_bindgen]
pub fn remove_matte(rgba: &[u8], w: u32, h: u32, white: bool) -> Result<Vec<u8>, JsError> {
    psd::remove_matte(rgba, w, h, white).map_err(err)
}

/// Morphological expand/contract + Gaussian feather on an RGBA mask buffer.
#[wasm_bindgen]
pub fn refine_mask(mask_rgba: &[u8], w: u32, h: u32, expand_px: i32, feather_px: f32) -> Result<Vec<u8>, JsError> {
    psd::refine_mask(mask_rgba, w, h, expand_px, feather_px).map_err(err)
}
