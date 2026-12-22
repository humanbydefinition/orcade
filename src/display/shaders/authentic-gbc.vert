#version 300 es
precision highp float;

/*
   Authentic GBC (single pass) — vertex stage
   Author: fishku
   License: CC0
   Adapted from libretro/slang-shaders (handheld/shaders/authentic_gbc) to GLSL ES 3.00.
*/

uniform mat4 MVP;
uniform vec4 OriginalSize;
uniform vec4 OutputSize;
uniform uint Rotation;
uniform float AUTH_GBC_BRIG;
uniform float AUTH_GBC_BLUR;
uniform float AUTH_GBC_SUBPX;
uniform float AUTH_GBC_SUBPX_ORIENTATION;

layout(location = 0) in vec4 Position;
layout(location = 1) in vec2 TexCoord;

out vec4 lcd_subpx_rect1;
out vec4 lcd_subpx_rect2;
out vec2 subpx_offset_in_px;
out vec2 tx_coord;
out vec2 tx_to_px;
out vec2 tx_orig_offs;
out float eff_blur_in_px;

void calculate_lcd_params(
    vec2 source_size, vec2 output_size, uint rotation, float use_subpx,
    uint subpx_orientation, float brightness_boost, vec2 tex_coord,
    inout vec4 lcd_subpx_rect1_out, inout vec4 lcd_subpx_rect2_out,
    inout vec2 subpx_offset_in_px_out, inout vec2 tx_coord_out,
    inout vec2 tx_to_px_out, inout vec2 tx_orig_offs_out) {
  vec4 rot_corr = vec4(1.0, 0.0, -1.0, 0.0);
  subpx_offset_in_px_out = use_subpx / 3.0 *
                           vec2(rot_corr[(rotation + subpx_orientation) % 4u],
                                rot_corr[(rotation + subpx_orientation + 3u) % 4u]);

  tx_coord_out = tex_coord * source_size;
  tx_to_px_out = output_size / source_size;

  // As determined by counting pixels on a photo.
  vec2 subpx_ratio = vec2(0.296, 0.910);
  vec2 notch_ratio = vec2(0.115, 0.166);

  // Scale the subpixel and notch sizes with the brightness parameter.
  // The maximally bright numbers are chosen manually.
  vec2 lcd_subpx_size_in_px = tx_to_px_out * mix(subpx_ratio, vec2(0.75, 0.93), brightness_boost);
  vec2 notch_size_in_px = tx_to_px_out * mix(notch_ratio, vec2(0.29, 0.17), brightness_boost);
  lcd_subpx_rect1_out = vec4(vec2(0.0), lcd_subpx_size_in_px - vec2(0.0, notch_size_in_px.y));
  lcd_subpx_rect2_out =
      vec4(notch_size_in_px.x, lcd_subpx_size_in_px.y - notch_size_in_px.y, lcd_subpx_size_in_px);

  tx_orig_offs_out = (tx_to_px_out - lcd_subpx_size_in_px) * 0.5;
}

void main() {
  gl_Position = MVP * Position;

  calculate_lcd_params(OriginalSize.xy, OutputSize.xy, Rotation,
                       AUTH_GBC_SUBPX, uint(AUTH_GBC_SUBPX_ORIENTATION),
                       AUTH_GBC_BRIG, TexCoord, lcd_subpx_rect1, lcd_subpx_rect2,
                       subpx_offset_in_px, tx_coord, tx_to_px, tx_orig_offs);

  // Blur strength is isotropic, so use the dimension that is most limiting.
  eff_blur_in_px = AUTH_GBC_BLUR * min(tx_to_px.x, tx_to_px.y) * 0.5;
}
