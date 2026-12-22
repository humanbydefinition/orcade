#version 300 es
precision highp float;
precision highp int;

/*
   AGB-001 shader
   A glorious recreation of the original Game Boy Advance
   Author: endrift
   License: MPL 2.0

   This Source Code Form is subject to the terms of the Mozilla Public
   License, v. 2.0. If a copy of the MPL was not distributed with this
   file, You can obtain one at http://mozilla.org/MPL/2.0/.

   Adapted from libretro/slang-shaders (handheld/shaders/mgba/agb001.slang) to GLSL ES 3.00.
*/

uniform vec4 OriginalSize;
uniform sampler2D Source;

in vec2 vTexCoord;
layout(location = 0) out vec4 FragColor;

void main() {
  vec4 color = texture(Source, vTexCoord);
  vec3 arrayX[4];
  arrayX[0] = vec3(1.0, 0.2, 0.2);
  arrayX[1] = vec3(0.2, 1.0, 0.2);
  arrayX[2] = vec3(0.2, 0.2, 1.0);
  arrayX[3] = vec3(0.4, 0.4, 0.4);
  vec3 arrayY[4];
  arrayY[0] = vec3(1.0, 1.0, 1.0);
  arrayY[1] = vec3(1.0, 1.0, 1.0);
  arrayY[2] = vec3(1.0, 1.0, 1.0);
  arrayY[3] = vec3(0.8, 0.8, 0.8);
  color.rgb = pow(color.rgb * vec3(0.8, 0.8, 0.8), vec3(1.8, 1.8, 1.8)) + vec3(0.16, 0.16, 0.16);
  color.rgb *= arrayX[int(mod(vTexCoord.s * OriginalSize.x * 4.0, 4.0))];
  color.rgb *= arrayY[int(mod(vTexCoord.t * OriginalSize.y * 4.0, 4.0))];
  color.a = 0.5;
  FragColor = color;
}
