#version 300 es
precision highp float;
precision highp int;

/*
   Author: Gigaherz
   License: Public domain
   Adapted from libretro/slang-shaders (handheld/shaders/lcd3x.slang) to GLSL ES 3.00.
*/

uniform vec4 OriginalSize;
uniform float brighten_scanlines;
uniform float brighten_lcd;
uniform sampler2D Source;

in vec2 vTexCoord;
layout(location = 0) out vec4 FragColor;

const vec3 offsets = vec3(3.141592654) * vec3(1.0 / 2.0, 1.0 / 2.0 - 2.0 / 3.0, 1.0 / 2.0 - 4.0 / 3.0);

void main() {
  vec3 res = texture(Source, vTexCoord).xyz;

  vec2 omega = vec2(3.141592654) * vec2(2.0) * OriginalSize.xy;
  vec2 angle = vTexCoord * omega;

  float yfactor = (brighten_scanlines + sin(angle.y)) / (brighten_scanlines + 1.0);
  vec3 xfactors = (brighten_lcd + sin(angle.x + offsets)) / (brighten_lcd + 1.0);

  vec3 color = yfactor * xfactors * res;

  FragColor = vec4(color.x, color.y, color.z, 1.0);
}
