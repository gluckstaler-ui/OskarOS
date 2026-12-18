// The histogram and the clipping shares of every pixel of the photo (or layer) as developed, 8 bits a channel.
struct Bins { red: array<atomic<u32>, 256>, green: array<atomic<u32>, 256>, blue: array<atomic<u32>, 256>, luma: array<atomic<u32>, 256>,
  pixels: atomic<u32>, low_any: atomic<u32>, low_all: atomic<u32>, high_any: atomic<u32>, high_all: atomic<u32>, };
struct Which { source: u32, a: u32, b: u32, c: u32 };
@group(0) @binding(0) var<uniform> which: Which;
@group(0) @binding(1) var developed: texture_2d<f32>;
@group(0) @binding(2) var source: texture_2d<f32>;
@group(0) @binding(3) var<storage, read_write> bins: Bins;

@compute @workgroup_size(16, 16) fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let size = textureDimensions(source);
  if (id.x >= size.x || id.y >= size.y) { return; }
  var c: vec4<f32>;
  if (which.source == 1u) { c = textureLoad(source, id.xy, 0); } else { c = textureLoad(developed, id.xy, 0); }
  if (c.a <= 0.0) { return; }
  let q = vec3<u32>(floor(clamp(c.rgb, vec3<f32>(0.0), vec3<f32>(1.0)) * 255.0 + 0.5));
  atomicAdd(&bins.pixels, 1u);
  atomicAdd(&bins.red[q.r], 1u);
  atomicAdd(&bins.green[q.g], 1u);
  atomicAdd(&bins.blue[q.b], 1u);
  atomicAdd(&bins.luma[min(255u, u32(round(dot(vec3<f32>(q), vec3<f32>(0.2126, 0.7152, 0.0722)))))], 1u);
  let low = u32(q.r == 0u) + u32(q.g == 0u) + u32(q.b == 0u);
  let high = u32(q.r == 255u) + u32(q.g == 255u) + u32(q.b == 255u);
  if (low > 0u) { atomicAdd(&bins.low_any, 1u); }
  if (low == 3u) { atomicAdd(&bins.low_all, 1u); }
  if (high > 0u) { atomicAdd(&bins.high_any, 1u); }
  if (high == 3u) { atomicAdd(&bins.high_all, 1u); }
}
