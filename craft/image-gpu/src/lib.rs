//! Oskar's live Camera Raw: a photo, or one layer of a layered picture, developed at its full size on the GPU with
//! every move of a slider, by PhotoCraft's own passes (`photocraft_gpu::CameraRawDevelop`), and drawn on the stage's
//! canvas at any zoom. Runs in a worker (`web/worker.js`) on the canvas handed to it.
//!
//! Two stages PhotoCraft leaves to the CPU run here too: Calibration (patches/01) and Highlights and Shadows on a
//! photo above 1600 pixels.
#![cfg(target_arch = "wasm32")]
use craft_develop::camera_raw::{self as cr, CameraRaw, DevelopInputs};
use photocraft_gpu::CameraRawDevelop;
use serde_json::json;
use wasm_bindgen::prelude::*;
use wgpu::util::DeviceExt;

const DEVELOPED: wgpu::TextureFormat = wgpu::TextureFormat::Rgba32Float;
const BINS: u64 = (4 * 256 + 5) * 4;

fn err(e: impl std::fmt::Display) -> JsError {
    JsError::new(&e.to_string())
}

fn settings(text: &str) -> Result<CameraRaw, JsError> {
    let s: CameraRaw = serde_json::from_str(text).map_err(|e| err(format!("settings: {e}")))?;
    s.validate().map_err(err)?;
    Ok(s)
}

fn calibrated(p: &CameraRaw) -> bool {
    p.shadow_tint != 0.0 || p.calibration_hue.iter().chain(&p.calibration_sat).any(|v| *v != 0.0)
}

struct Photo {
    w: u32,
    h: u32,
    px: Vec<[f32; 4]>,
    /// As opened: the Before, and the photo while every slider is at rest.
    source: wgpu::TextureView,
    developed: wgpu::Texture,
    developed_view: wgpu::TextureView,
    below: Option<wgpu::TextureView>,
    above: Option<wgpu::TextureView>,
    key: u64,
    at_rest: bool,
}

#[wasm_bindgen]
pub struct Stage {
    device: wgpu::Device,
    queue: wgpu::Queue,
    surface: wgpu::Surface<'static>,
    config: wgpu::SurfaceConfiguration,
    develop: CameraRawDevelop,
    view: wgpu::RenderPipeline,
    view_params: wgpu::Buffer,
    stats: wgpu::ComputePipeline,
    nothing: wgpu::TextureView,
    photo: Option<Photo>,
    keys: u64,
    adapter: String,
}

#[wasm_bindgen]
impl Stage {
    /// The GPU, the canvas and the passes.
    pub async fn create(canvas: web_sys::OffscreenCanvas) -> Result<Stage, JsError> {
        let (cw, ch) = (canvas.width().max(1), canvas.height().max(1));
        let instance = wgpu::Instance::new(wgpu::InstanceDescriptor::new_without_display_handle());
        let surface = instance.create_surface(wgpu::SurfaceTarget::OffscreenCanvas(canvas)).map_err(err)?;
        let adapter = instance
            .request_adapter(&wgpu::RequestAdapterOptions { power_preference: wgpu::PowerPreference::HighPerformance, compatible_surface: Some(&surface), ..Default::default() })
            .await
            .map_err(|e| err(format!("no WebGPU in this browser: {e}")))?;
        if !CameraRawDevelop::supported(&adapter) {
            return Err(err("this GPU can't render 32-bit float textures"));
        }
        let (device, queue) = adapter
            .request_device(&wgpu::DeviceDescriptor { label: Some("oskar camera raw"), required_limits: adapter.limits(), ..Default::default() })
            .await
            .map_err(err)?;
        let caps = surface.get_capabilities(&adapter);
        let format = caps.formats.iter().copied().find(|f| !f.is_srgb()).or(caps.formats.first().copied()).ok_or_else(|| err("no canvas format"))?;
        let alpha = if caps.alpha_modes.contains(&wgpu::CompositeAlphaMode::PreMultiplied) { wgpu::CompositeAlphaMode::PreMultiplied } else { wgpu::CompositeAlphaMode::Auto };
        let config = wgpu::SurfaceConfiguration {
            usage: wgpu::TextureUsages::RENDER_ATTACHMENT,
            format,
            color_space: Default::default(),
            width: cw,
            height: ch,
            present_mode: wgpu::PresentMode::AutoVsync,
            desired_maximum_frame_latency: 1,
            alpha_mode: alpha,
            view_formats: vec![],
        };
        surface.configure(&device, &config);
        let develop = CameraRawDevelop::new(&device).map_err(|e| err(e.0))?;
        let shader = device.create_shader_module(wgpu::include_wgsl!("view.wgsl"));
        let view = device.create_render_pipeline(&wgpu::RenderPipelineDescriptor {
            label: Some("stage"),
            layout: Some(&pipeline_layout(&device, wgpu::ShaderStages::FRAGMENT, 4, None)),
            vertex: wgpu::VertexState { module: &shader, entry_point: Some("vs"), buffers: &[], compilation_options: Default::default() },
            primitive: Default::default(),
            depth_stencil: None,
            multisample: Default::default(),
            fragment: Some(wgpu::FragmentState {
                module: &shader,
                entry_point: Some("fs"),
                targets: &[Some(wgpu::ColorTargetState { format, blend: None, write_mask: wgpu::ColorWrites::ALL })],
                compilation_options: Default::default(),
            }),
            multiview_mask: None,
            cache: None,
        });
        let shader = device.create_shader_module(wgpu::include_wgsl!("stats.wgsl"));
        let stats = device.create_compute_pipeline(&wgpu::ComputePipelineDescriptor {
            label: Some("stats"),
            layout: Some(&pipeline_layout(&device, wgpu::ShaderStages::COMPUTE, 2, Some(3))),
            module: &shader,
            entry_point: Some("main"),
            compilation_options: Default::default(),
            cache: None,
        });
        let view_params = device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("view"),
            size: 32,
            usage: wgpu::BufferUsages::UNIFORM | wgpu::BufferUsages::COPY_DST,
            mapped_at_creation: false,
        });
        let nothing = bytes_texture(&device, &queue, &[0, 0, 0, 0], 1, 1);
        let info = adapter.get_info();
        Ok(Stage { device, queue, surface, config, develop, view, view_params, stats, nothing, photo: None, keys: 0, adapter: format!("{} {}", info.name, info.driver).trim().to_string() })
    }

    /// The largest side of a photo this GPU takes.
    pub fn max_side(&self) -> u32 {
        self.device.limits().max_texture_dimension_2d
    }

    pub fn adapter(&self) -> String {
        self.adapter.clone()
    }

    /// Takes the photo (or the layer to develop), RGBA, 8 bits a channel, at its full size.
    pub fn open(&mut self, rgba: &[u8], w: u32, h: u32) -> Result<(), JsError> {
        let max = self.max_side();
        if w == 0 || h == 0 || rgba.len() as u64 != u64::from(w) * u64::from(h) * 4 {
            return Err(err(format!("expected {w} × {h} RGBA pixels, got {} bytes", rgba.len())));
        }
        if w > max || h > max {
            return Err(err(format!("{w} × {h} is larger than this GPU's {max} pixels a side")));
        }
        self.keys += 1;
        let developed = self.device.create_texture(&wgpu::TextureDescriptor {
            label: Some("developed"),
            size: extent(w, h),
            mip_level_count: 1,
            sample_count: 1,
            dimension: wgpu::TextureDimension::D2,
            format: DEVELOPED,
            usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST | wgpu::TextureUsages::COPY_SRC,
            view_formats: &[],
        });
        self.photo = Some(Photo {
            w,
            h,
            px: rgba.chunks_exact(4).map(|q| [q[0], q[1], q[2], q[3]].map(|v| f32::from(v) / 255.0)).collect(),
            source: bytes_texture(&self.device, &self.queue, rgba, w, h),
            developed_view: developed.create_view(&Default::default()),
            developed,
            below: None,
            above: None,
            key: self.keys,
            at_rest: true,
        });
        Ok(())
    }

    /// What lies under and over the layer, each flattened to the picture's size (an empty array: nothing).
    pub fn around(&mut self, below: &[u8], above: &[u8]) -> Result<(), JsError> {
        let (device, queue) = (&self.device, &self.queue);
        let p = self.photo.as_mut().ok_or_else(|| err("no photo is open"))?;
        let size = p.w as usize * p.h as usize * 4;
        for (px, to) in [(below, &mut p.below), (above, &mut p.above)] {
            *to = match px.len() {
                0 => None,
                n if n == size => Some(bytes_texture(device, queue, px, p.w, p.h)),
                n => return Err(err(format!("the other layers have {n} bytes, the picture {size}"))),
            };
        }
        Ok(())
    }

    /// Develops the open photo with the settings, every pixel of it.
    pub fn develop(&mut self, settings_json: &str) -> Result<(), JsError> {
        let mut p = settings(settings_json)?;
        let photo = self.photo.as_mut().ok_or_else(|| err("no photo is open"))?;
        photo.at_rest = p.is_identity();
        if photo.at_rest {
            return Ok(());
        }
        let (w, h) = (photo.w as usize, photo.h as usize);
        let inputs = DevelopInputs { seed: 1, pixel_scale: 1.0, encoding_gamma: 0.0 };
        // Calibration: our patch to PhotoCraft's shader (patches/01); its own stages leave it to the CPU.
        self.develop.calibration = calibrated(&p).then(|| (p.calibration_hue, p.calibration_sat, p.shadow_tint.clamp(-100.0, 100.0) / 100.0));
        (p.calibration_hue, p.calibration_sat, p.shadow_tint) = ([0.0; 3], [0.0; 3], 0.0);
        // Highlights and Shadows run on every pixel of the photo (the CPU develop filters a smaller copy of a large one
        // and carries the change over); `per_pixel` leaves them out for a large photo, so they are set here.
        let (shadows, highlights) = (p.shadows, p.highlights);
        (p.shadows, p.highlights) = (0.0, 0.0);
        let mut stages = cr::per_pixel(&p, &inputs, w, h, false, Some((0.0, 1.0))).ok_or_else(|| err("these settings don't develop on the GPU"))?;
        if w.min(h) > 2 {
            stages.local_tone = cr::LocalTone::new(shadows, highlights);
        }
        stages.clamp = true;
        // Whites and Blacks adapt to the photo's black and white points: the GPU measures them, at every move.
        if p.whites != 0.0 || p.blacks != 0.0 {
            stages.measure_whites_blacks = Some([p.whites.clamp(-100.0, 100.0), p.blacks.clamp(-100.0, 100.0)]);
            stages.whites_blacks = None;
        }
        let mut encoder = self.device.create_command_encoder(&Default::default());
        let target = self.develop.encode(&self.device, &self.queue, &mut encoder, &photo.px, Some(photo.key), [photo.w, photo.h], &stages).map_err(|e| err(e.0))?;
        encoder.copy_texture_to_texture(target.as_image_copy(), photo.developed.as_image_copy(), extent(photo.w, photo.h));
        self.queue.submit([encoder.finish()]);
        Ok(())
    }

    /// Draws the stage: a `cw × ch` canvas whose top left corner shows the photo's point (`x`, `y`), at `step` photo
    /// pixels per canvas pixel. `flags`: 1 before, 2 and 4 the clipped shadows and highlights, 8 the layer alone.
    #[allow(clippy::too_many_arguments)]
    pub fn show(&mut self, cw: u32, ch: u32, x: f32, y: f32, step: f32, opacity: f32, flags: u32) -> Result<(), JsError> {
        let photo = self.photo.as_ref().ok_or_else(|| err("no photo is open"))?;
        let max = self.device.limits().max_texture_dimension_2d;
        let (cw, ch) = (cw.clamp(1, max), ch.clamp(1, max));
        if (self.config.width, self.config.height) != (cw, ch) {
            (self.config.width, self.config.height) = (cw, ch);
            self.surface.configure(&self.device, &self.config);
        }
        let frame = match self.surface.get_current_texture() {
            wgpu::CurrentSurfaceTexture::Success(t) | wgpu::CurrentSurfaceTexture::Suboptimal(t) => t,
            _ => {
                self.surface.configure(&self.device, &self.config);
                return Ok(());
            }
        };
        let alone = flags & 8 != 0;
        let mut on = flags & 6;
        if photo.at_rest || flags & 1 != 0 {
            on |= 1;
        }
        if !alone && photo.below.is_some() {
            on |= 8;
        }
        if !alone && photo.above.is_some() {
            on |= 16;
        }
        let mut params = Vec::with_capacity(32);
        for f in [photo.w as f32, photo.h as f32, x, y, step, opacity] {
            params.extend(f.to_le_bytes());
        }
        params.extend(on.to_le_bytes());
        params.extend(0u32.to_le_bytes());
        self.queue.write_buffer(&self.view_params, 0, &params);
        let textures = [&photo.developed_view, &photo.source, photo.below.as_ref().unwrap_or(&self.nothing), photo.above.as_ref().unwrap_or(&self.nothing)];
        let mut entries = vec![wgpu::BindGroupEntry { binding: 0, resource: self.view_params.as_entire_binding() }];
        entries.extend(textures.iter().enumerate().map(|(i, t)| wgpu::BindGroupEntry { binding: 1 + i as u32, resource: wgpu::BindingResource::TextureView(t) }));
        let group = self.device.create_bind_group(&wgpu::BindGroupDescriptor { label: None, layout: &self.view.get_bind_group_layout(0), entries: &entries });
        let to = frame.texture.create_view(&Default::default());
        let mut encoder = self.device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_render_pass(&wgpu::RenderPassDescriptor {
                label: Some("stage"),
                color_attachments: &[Some(wgpu::RenderPassColorAttachment {
                    view: &to,
                    depth_slice: None,
                    resolve_target: None,
                    ops: wgpu::Operations { load: wgpu::LoadOp::Clear(wgpu::Color::TRANSPARENT), store: wgpu::StoreOp::Store },
                })],
                ..Default::default()
            });
            pass.set_pipeline(&self.view);
            pass.set_bind_group(0, &group, &[]);
            pass.draw(0..3, 0..1);
        }
        self.queue.submit([encoder.finish()]);
        self.queue.present(frame);
        Ok(())
    }

    /// The histogram and clipping of the photo as it is developed now, over every pixel: a promise of JSON.
    pub fn stats(&self) -> Result<js_sys::Promise, JsError> {
        let photo = self.photo.as_ref().ok_or_else(|| err("no photo is open"))?;
        let which = self.device.create_buffer_init(&wgpu::util::BufferInitDescriptor {
            label: None,
            contents: bytemuck::cast_slice(&[u32::from(photo.at_rest), 0, 0, 0]),
            usage: wgpu::BufferUsages::UNIFORM,
        });
        let bins = self.device.create_buffer(&wgpu::BufferDescriptor {
            label: Some("bins"),
            size: BINS,
            usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_SRC,
            mapped_at_creation: false,
        });
        let group = self.device.create_bind_group(&wgpu::BindGroupDescriptor {
            label: None,
            layout: &self.stats.get_bind_group_layout(0),
            entries: &[
                wgpu::BindGroupEntry { binding: 0, resource: which.as_entire_binding() },
                wgpu::BindGroupEntry { binding: 1, resource: wgpu::BindingResource::TextureView(&photo.developed_view) },
                wgpu::BindGroupEntry { binding: 2, resource: wgpu::BindingResource::TextureView(&photo.source) },
                wgpu::BindGroupEntry { binding: 3, resource: bins.as_entire_binding() },
            ],
        });
        let out = self.readable(BINS);
        let mut encoder = self.device.create_command_encoder(&Default::default());
        {
            let mut pass = encoder.begin_compute_pass(&Default::default());
            pass.set_pipeline(&self.stats);
            pass.set_bind_group(0, &group, &[]);
            pass.dispatch_workgroups(photo.w.div_ceil(16), photo.h.div_ceil(16), 1);
        }
        encoder.copy_buffer_to_buffer(&bins, 0, &out, 0, BINS);
        self.queue.submit([encoder.finish()]);
        Ok(read(out, |bytes| {
            let n: Vec<u32> = bytes.chunks_exact(4).map(|b| u32::from_le_bytes([b[0], b[1], b[2], b[3]])).collect();
            let pixels = n[1024];
            let share = |k: u32| if pixels == 0 { 0.0 } else { f64::from(k) / f64::from(pixels) };
            JsValue::from_str(
                &json!({
                    "pixels": pixels,
                    "red": &n[0..256], "green": &n[256..512], "blue": &n[512..768], "luminance": &n[768..1024],
                    "clip": {"shadows": {"any": share(n[1025]), "all": share(n[1026])}, "highlights": {"any": share(n[1027]), "all": share(n[1028])}},
                })
                .to_string(),
            )
        }))
    }

    /// Camera Raw's Auto: the settings with Exposure, Contrast, Highlights, Shadows, Whites and Blacks measured from
    /// the photo, every other setting as given.
    pub fn auto(&self, settings_json: &str) -> Result<String, JsError> {
        let mut p = settings(settings_json)?;
        let photo = self.photo.as_ref().ok_or_else(|| err("no photo is open"))?;
        cr::auto_tone(&photo.px, &mut p);
        serde_json::to_string(&p).map_err(err)
    }

    /// The developed photo's pixels, RGBA, 8 bits a channel: a promise of bytes (the check against a save).
    pub fn pixels(&self) -> Result<js_sys::Promise, JsError> {
        let photo = self.photo.as_ref().ok_or_else(|| err("no photo is open"))?;
        let (w, h) = (photo.w, photo.h);
        let row = (w * 16).div_ceil(wgpu::COPY_BYTES_PER_ROW_ALIGNMENT) * wgpu::COPY_BYTES_PER_ROW_ALIGNMENT;
        let out = self.readable(u64::from(row) * u64::from(h));
        let mut encoder = self.device.create_command_encoder(&Default::default());
        encoder.copy_texture_to_buffer(
            photo.developed.as_image_copy(),
            wgpu::TexelCopyBufferInfo { buffer: &out, layout: wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(row), rows_per_image: Some(h) } },
            extent(w, h),
        );
        self.queue.submit([encoder.finish()]);
        Ok(read(out, move |bytes| {
            let mut px = Vec::with_capacity(w as usize * h as usize * 4);
            for y in 0..h as usize {
                let line = &bytes[y * row as usize..y * row as usize + w as usize * 16];
                px.extend(line.chunks_exact(4).map(|b| (f32::from_le_bytes([b[0], b[1], b[2], b[3]]).clamp(0.0, 1.0) * 255.0).round() as u8));
            }
            js_sys::Uint8Array::from(px.as_slice()).into()
        }))
    }

    /// A promise kept when the GPU has finished everything handed to it.
    pub fn done(&self) -> js_sys::Promise {
        let queue = self.queue.clone();
        js_sys::Promise::new(&mut |resolve, _| {
            queue.on_submitted_work_done(move || {
                let _ = resolve.call0(&JsValue::NULL);
            });
        })
    }

    fn readable(&self, size: u64) -> wgpu::Buffer {
        self.device.create_buffer(&wgpu::BufferDescriptor { label: Some("read"), size, usage: wgpu::BufferUsages::COPY_DST | wgpu::BufferUsages::MAP_READ, mapped_at_creation: false })
    }
}

/// Maps a buffer when the GPU is done with it and hands its bytes on.
fn read(buffer: wgpu::Buffer, make: impl FnOnce(&[u8]) -> JsValue + 'static) -> js_sys::Promise {
    let mut make = Some(make);
    js_sys::Promise::new(&mut |resolve, reject| {
        let (held, Some(make)) = (buffer.clone(), make.take()) else { return };
        buffer.slice(..).map_async(wgpu::MapMode::Read, move |mapped| {
            let made = mapped.map_err(|e| e.to_string()).and_then(|()| held.slice(..).get_mapped_range().map(|bytes| make(&bytes)).map_err(|e| e.to_string()));
            let _ = match made {
                Ok(v) => resolve.call1(&JsValue::NULL, &v),
                Err(e) => reject.call1(&JsValue::NULL, &JsValue::from_str(&e)),
            };
            held.unmap();
        });
    })
}

fn extent(w: u32, h: u32) -> wgpu::Extent3d {
    wgpu::Extent3d { width: w, height: h, depth_or_array_layers: 1 }
}

fn bytes_texture(device: &wgpu::Device, queue: &wgpu::Queue, rgba: &[u8], w: u32, h: u32) -> wgpu::TextureView {
    let texture = device.create_texture(&wgpu::TextureDescriptor {
        label: None,
        size: extent(w, h),
        mip_level_count: 1,
        sample_count: 1,
        dimension: wgpu::TextureDimension::D2,
        format: wgpu::TextureFormat::Rgba8Unorm,
        usage: wgpu::TextureUsages::TEXTURE_BINDING | wgpu::TextureUsages::COPY_DST,
        view_formats: &[],
    });
    queue.write_texture(
        texture.as_image_copy(),
        rgba,
        wgpu::TexelCopyBufferLayout { offset: 0, bytes_per_row: Some(w * 4), rows_per_image: Some(h) },
        extent(w, h),
    );
    texture.create_view(&Default::default())
}

/// Binding 0 a uniform, then `textures` textures that are read pixel by pixel, then a storage buffer at `storage`.
fn pipeline_layout(device: &wgpu::Device, stage: wgpu::ShaderStages, textures: u32, storage: Option<u32>) -> wgpu::PipelineLayout {
    let buffer = |binding: u32, ty: wgpu::BufferBindingType| wgpu::BindGroupLayoutEntry {
        binding,
        visibility: stage,
        ty: wgpu::BindingType::Buffer { ty, has_dynamic_offset: false, min_binding_size: None },
        count: None,
    };
    let mut entries = vec![buffer(0, wgpu::BufferBindingType::Uniform)];
    entries.extend((1..=textures).map(|binding| wgpu::BindGroupLayoutEntry {
        binding,
        visibility: stage,
        ty: wgpu::BindingType::Texture { sample_type: wgpu::TextureSampleType::Float { filterable: false }, view_dimension: wgpu::TextureViewDimension::D2, multisampled: false },
        count: None,
    }));
    entries.extend(storage.map(|binding| buffer(binding, wgpu::BufferBindingType::Storage { read_only: false })));
    let group = device.create_bind_group_layout(&wgpu::BindGroupLayoutDescriptor { label: None, entries: &entries });
    device.create_pipeline_layout(&wgpu::PipelineLayoutDescriptor { label: None, bind_group_layouts: &[Some(&group)], immediate_size: 0 })
}
