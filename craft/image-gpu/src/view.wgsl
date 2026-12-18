// The stage: the photo (or one layer of it, between the layers below and above) at any zoom.
// A canvas pixel smaller than a photo pixel shows that pixel; a larger one averages every photo pixel it covers,
// so Fit looks as the photo does printed small, never as a small copy enlarged.
struct View {
  image: vec2<f32>,   // photo size in pixels
  origin: vec2<f32>,  // the photo's point at the canvas's top left corner
  step: f32,          // photo pixels per canvas pixel
  opacity: f32,       // the layer's
  flags: u32,
  pad: u32,
};
const BEFORE = 1u; const CLIP_LOW = 2u; const CLIP_HIGH = 4u; const BELOW = 8u; const ABOVE = 16u;

@group(0) @binding(0) var<uniform> v: View;
@group(0) @binding(1) var developed: texture_2d<f32>;
@group(0) @binding(2) var source: texture_2d<f32>;
@group(0) @binding(3) var below: texture_2d<f32>;
@group(0) @binding(4) var above: texture_2d<f32>;

@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4<f32> {
  let p = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
  return vec4<f32>(p * 2.0 - 1.0, 0.0, 1.0);
}

fn on(flag: u32) -> bool { return (v.flags & flag) != 0u; }
fn pre(c: vec4<f32>) -> vec4<f32> { return vec4<f32>(c.rgb * c.a, c.a); }

// One photo pixel, premultiplied.
fn texel(p: vec2<i32>) -> vec4<f32> {
  var c: vec4<f32>;
  if (on(BEFORE)) { c = textureLoad(source, p, 0); } else { c = textureLoad(developed, p, 0); }
  // as the saved file has it: 8 bits a channel
  c = floor(clamp(c, vec4<f32>(0.0), vec4<f32>(1.0)) * 255.0 + 0.5) / 255.0;
  if (c.a > 0.0) {
    if (on(CLIP_HIGH) && max(c.r, max(c.g, c.b)) >= 1.0) { c = vec4<f32>(1.0, 0.0, 0.0, c.a); }
    else if (on(CLIP_LOW) && min(c.r, min(c.g, c.b)) <= 0.0) { c = vec4<f32>(0.0, 0.35, 1.0, c.a); }
  }
  c.a *= v.opacity;
  var o = pre(c);
  if (on(BELOW)) { o = o + pre(textureLoad(below, p, 0)) * (1.0 - o.a); }
  if (on(ABOVE)) { let t = pre(textureLoad(above, p, 0)); o = t + o * (1.0 - t.a); }
  return o;
}

@fragment fn fs(@builtin(position) at: vec4<f32>) -> @location(0) vec4<f32> {
  let c = at.xy * v.step + v.origin;
  let half_step = max(v.step, 1e-6) * 0.5;
  if (c.x + half_step <= 0.0 || c.y + half_step <= 0.0 || c.x - half_step >= v.image.x || c.y - half_step >= v.image.y) { return vec4<f32>(0.0); }
  let last = vec2<i32>(v.image) - 1;
  var sum = vec4<f32>(0.0);
  if (v.step <= 1.0) {
    if (c.x < 0.0 || c.y < 0.0 || c.x >= v.image.x || c.y >= v.image.y) { return vec4<f32>(0.0); }
    sum = texel(clamp(vec2<i32>(floor(c)), vec2<i32>(0), last));
  } else {
    let lo = max(c - half_step, vec2<f32>(0.0));
    let hi = min(c + half_step, v.image);
    let a = vec2<i32>(floor(lo));
    let b = min(vec2<i32>(ceil(hi)) - 1, last);
    var weight = 0.0;
    for (var y = a.y; y <= b.y; y++) {
      let wy = min(f32(y) + 1.0, hi.y) - max(f32(y), lo.y);
      for (var x = a.x; x <= b.x; x++) {
        let w = wy * (min(f32(x) + 1.0, hi.x) - max(f32(x), lo.x));
        if (w > 0.0) { sum += texel(vec2<i32>(x, y)) * w; weight += w; }
      }
    }
    sum /= max(weight, 1e-6);
  }
  // see-through places: Photoshop's checkerboard, in canvas pixels
  let cell = (u32(at.x) / 16u + u32(at.y) / 16u) % 2u;
  let board = select(1.0, 0.8, cell == 1u);
  return vec4<f32>(sum.rgb + vec3<f32>(board) * (1.0 - sum.a), 1.0);
}
