#version 300 es
precision highp float;
precision highp int;

/*
   Author: Themaister
   License: Public domain
   Adapted from libretro/slang-shaders (handheld/shaders/dot.slang) to GLSL ES 3.00.
*/

uniform float gamma;
uniform float shine;
uniform float blend;
uniform sampler2D Source;

in vec2 vTexCoord;
in vec4 c00_10;
in vec4 c20_01;
in vec4 c21_02;
in vec4 c12_22;
in vec2 c11;
in vec2 pixel_no;

layout(location = 0) out vec4 FragColor;

#define TEX(coord) texture(Source, coord).rgb

float dist(vec2 coord, vec2 source) {
  vec2 delta = coord - source;
  return sqrt(dot(delta, delta));
}

float color_bloom(vec3 color) {
  vec3 gray_coeff = vec3(0.30, 0.59, 0.11);
  float bright = dot(color, gray_coeff);
  return mix(1.0 + shine, 1.0 - shine, bright);
}

vec3 lookup(vec2 pixel_pos, float offset_x, float offset_y, vec3 color) {
  vec2 offset = vec2(offset_x, offset_y);
  float delta = dist(fract(pixel_pos), offset + vec2(0.5, 0.5));
  return color * exp(-gamma * delta * color_bloom(color));
}

void main() {
  vec3 mid_color = lookup(pixel_no, 0.0, 0.0, TEX(c11));
  vec3 color = vec3(0.0, 0.0, 0.0);
  color += lookup(pixel_no, -1.0, -1.0, TEX(c00_10.xy));
  color += lookup(pixel_no,  0.0, -1.0, TEX(c00_10.zw));
  color += lookup(pixel_no,  1.0, -1.0, TEX(c20_01.xy));
  color += lookup(pixel_no, -1.0,  0.0, TEX(c20_01.zw));
  color += mid_color;
  color += lookup(pixel_no,  1.0,  0.0, TEX(c21_02.xy));
  color += lookup(pixel_no, -1.0,  1.0, TEX(c21_02.zw));
  color += lookup(pixel_no,  0.0,  1.0, TEX(c12_22.xy));
  color += lookup(pixel_no,  1.0,  1.0, TEX(c12_22.zw));
  vec3 out_color = mix(1.2 * mid_color, color, blend);

  FragColor = vec4(out_color, 1.0);
}
