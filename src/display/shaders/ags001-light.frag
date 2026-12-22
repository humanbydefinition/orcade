#version 300 es
precision highp float;
precision highp int;

/*
   AGS-001 shader (frontlight pass)
   A pristine recreation of the illuminated Game Boy Advance SP
   Author: endrift
   License: MPL 2.0

   This Source Code Form is subject to the terms of the Mozilla Public
   License, v. 2.0. If a copy of the MPL was not distributed with this
   file, You can obtain one at http://mozilla.org/MPL/2.0/.

   Adapted from libretro/slang-shaders (handheld/shaders/mgba/ags001-light.slang) to GLSL ES 3.00.
*/

uniform float reflectionBrightness;
uniform float reflectionDistanceX;
uniform float reflectionDistanceY;
uniform float lightBrightness;
uniform sampler2D Source;

in vec2 vTexCoord;
layout(location = 0) out vec4 FragColor;

const float speed = 2.0;
const float decay = 2.0;
const float coeff = 2.5;

void main() {
  vec2 reflectionDistance = vec2(reflectionDistanceX, reflectionDistanceY);
  float sp = pow(speed, lightBrightness);
  float dc = pow(decay, -lightBrightness);
  float s = (sp - dc) / (sp + dc);
  vec2 radius = (vTexCoord.st - vec2(0.5, 0.5)) * vec2(coeff * s);
  radius = pow(abs(radius), vec2(4.0));
  vec3 bleed = vec3(0.12, 0.14, 0.19);
  bleed += (dot(radius, radius) + vec3(0.02, 0.03, 0.05)) * vec3(0.14, 0.18, 0.2);

  vec4 color = texture(Source, vTexCoord);
  color.rgb += pow(bleed, pow(vec3(lightBrightness), vec3(-0.5)));

  vec4 reflection = texture(Source, vTexCoord - reflectionDistance);
  color.rgb += reflection.rgb * reflectionBrightness;
  color.a = 1.0;
  FragColor = color;
}
