#version 300 es
precision highp float;
precision highp int;

/*
   Authentic GBC (single pass) — fragment stage
   Author: fishku
   License: CC0
   Adapted from libretro/slang-shaders (handheld/shaders/authentic_gbc, misc/shaders/coverage/coverage.inc) to GLSL ES 3.00.
*/

uniform vec4 OriginalSize;
uniform sampler2D Source;

in vec4 lcd_subpx_rect1;
in vec4 lcd_subpx_rect2;
in vec2 subpx_offset_in_px;
in vec2 tx_coord;
in vec2 tx_to_px;
in vec2 tx_orig_offs;
in float eff_blur_in_px;

layout(location = 0) out vec4 FragColor;

// Computes intersection area between pixels and geometric shapes for analytical anti-aliasing.
// If the pixel square that is passed in has unit area, the result can be directly converted to a color.

float intersect_blurred_rect_area(vec4 px_square, vec4 rect, float blur) {
  vec4 range = (rect.zw - rect.xy).xyxy;
  vec4 linear = clamp(px_square - rect.xyxy, vec4(0.0), range);

  // Early out: If blur is very small, return perfectly sharp rectangle intersection area.
  if (blur < 1.0e-6) {
    return (linear.z - linear.x) * (linear.w - linear.y);
  }

  vec4 center = (0.5 * (rect.xy + rect.zw)).xyxy;
  vec4 dist_to_center = abs(px_square - center);
  vec4 blur_vec = vec4(blur);

  vec4 x_n = max(0.5 * (max(range, blur_vec) + blur_vec) - dist_to_center, vec4(0.0)) / blur_vec;
  // Quartic polynomial fit to function:
  // x / 2 + exp(-x ^ 2 / 2) / sqrt(2 * pi) + x / 2 * erf(x / sqrt(2));
  // Subject to y(0) = 0, y'(0) = 0, y(1) = 1/2, y'(1) = 1
  vec3 c = vec3(-0.3635, 0.727, 0.1365);
  vec4 poly = ((c.xxxx * x_n + c.yyyy) * x_n + c.zzzz) * x_n * x_n * min(range, blur_vec);
  // Exploit point symmetry around center.
  vec4 transition = mix(poly, range - poly, step(center, px_square));

  // Determine if we are in the linear or transitional part.
  vec4 res = mix(linear, transition, step(0.5 * (range - blur_vec), dist_to_center));
  return (res.z - res.x) * (res.w - res.y);
}

float subpx_coverage(vec4 px_square, vec2 subpx_orig) {
  // To render the "notch" present in the original subpixels, compose two rectangles.
  return intersect_blurred_rect_area(px_square, subpx_orig.xyxy + lcd_subpx_rect1, eff_blur_in_px) +
         intersect_blurred_rect_area(px_square, subpx_orig.xyxy + lcd_subpx_rect2, eff_blur_in_px);
}

vec3 pixel_color(vec2 tx_orig) {
  return vec3(
      subpx_coverage(vec4(-subpx_offset_in_px - 0.5, -subpx_offset_in_px + 0.5),
                     tx_orig + vec2(tx_orig_offs.x - tx_to_px.x / 3.0, tx_orig_offs.y)),
      subpx_coverage(vec4(vec2(-0.5), vec2(0.5)), tx_orig + tx_orig_offs),
      subpx_coverage(vec4(subpx_offset_in_px - 0.5, subpx_offset_in_px + 0.5),
                     tx_orig + vec2(tx_orig_offs.x + tx_to_px.x / 3.0, tx_orig_offs.y)));
}

void main() {
  // Figure out four nearest texels in source texture and sample them.
  vec2 tx_coord_i;
  vec2 tx_coord_f = modf(tx_coord, tx_coord_i);
  vec2 tx_coord_off = step(vec2(0.5), tx_coord_f) * 2.0 - 1.0;
  vec2 tx_coord_offs[4] = vec2[](
      vec2(0.0), vec2(tx_coord_off.x, 0.0), vec2(0.0, tx_coord_off.y), tx_coord_off);

  vec3 samples[4] = vec3[](
      texture(Source, (tx_coord_i + tx_coord_offs[0] + 0.5) * OriginalSize.zw).rgb,
      texture(Source, (tx_coord_i + tx_coord_offs[1] + 0.5) * OriginalSize.zw).rgb,
      texture(Source, (tx_coord_i + tx_coord_offs[2] + 0.5) * OriginalSize.zw).rgb,
      texture(Source, (tx_coord_i + tx_coord_offs[3] + 0.5) * OriginalSize.zw).rgb);

  // Single pass version: Apply linearization.
  samples[0] = pow(samples[0], vec3(2.2));
  samples[1] = pow(samples[1], vec3(2.2));
  samples[2] = pow(samples[2], vec3(2.2));
  samples[3] = pow(samples[3], vec3(2.2));

  // The four nearest texels define a set of vector graphics which are rasterized.
  // The coordinate origin is shifted to px_coord = tx_coord * tx_to_px.
  vec3 res = pixel_color((tx_coord_offs[0] - tx_coord_f) * tx_to_px) * samples[0] +
             pixel_color((tx_coord_offs[1] - tx_coord_f) * tx_to_px) * samples[1] +
             pixel_color((tx_coord_offs[2] - tx_coord_f) * tx_to_px) * samples[2] +
             pixel_color((tx_coord_offs[3] - tx_coord_f) * tx_to_px) * samples[3];

  FragColor = vec4(pow(res, vec3(1.0 / 2.2)), 1.0);
}
