#version 300 es
precision highp float;

/*
   Author: Themaister
   License: Public domain
   Adapted from libretro/slang-shaders (handheld/shaders/dot.slang) to GLSL ES 3.00.
*/

uniform mat4 MVP;
uniform vec4 OriginalSize;
uniform float soft;

layout(location = 0) in vec4 Position;
layout(location = 1) in vec2 TexCoord;

out vec2 vTexCoord;
out vec4 c00_10;
out vec4 c20_01;
out vec4 c21_02;
out vec4 c12_22;
out vec2 c11;
out vec2 pixel_no;

void main() {
  gl_Position = MVP * Position;
  vTexCoord = TexCoord;

  pixel_no = vTexCoord * OriginalSize.xy;
  vec2 d = OriginalSize.zw;

  c00_10 = vec4((pixel_no + vec2(-1.0, -1.0) * soft) * d,
                (pixel_no + vec2( 0.0, -1.0) * soft) * d);
  c20_01 = vec4((pixel_no + vec2( 1.0, -1.0) * soft) * d,
                (pixel_no + vec2(-1.0,  0.0) * soft) * d);
  c21_02 = vec4((pixel_no + vec2( 1.0,  0.0) * soft) * d,
                (pixel_no + vec2(-1.0,  1.0) * soft) * d);
  c12_22 = vec4((pixel_no + vec2( 0.0,  1.0) * soft) * d,
                (pixel_no + vec2( 1.0,  1.0) * soft) * d);
  c11 = pixel_no * d;
}
