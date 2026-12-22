#version 300 es
precision highp float;
precision highp int;

/*
   zfast_lcd_standard - A very simple LCD shader meant to be used at 1080p
   on the Raspberry Pi 3.

   Copyright (C) 2017 Greg Hogan (SoltanGris42)
   This program is free software; you can redistribute it and/or modify it
   under the terms of the GNU General Public License as published by the Free
   Software Foundation; either version 2 of the License, or (at your option)
   any later version.

   Modified by Orcade on 2026-12-13.
   Adapted from libretro/slang-shaders (handheld/shaders/zfast_lcd.slang) to GLSL ES 3.00.
*/

uniform vec4 SourceSize;
uniform vec4 OriginalSize;
uniform float BORDERMULT;
uniform float GBAGAMMA;
uniform sampler2D Source;

in vec2 vTexCoord;
layout(location = 0) out vec4 FragColor;

void main() {
  vec2 texcoordInPixels = vTexCoord.xy * OriginalSize.xy;
  vec2 centerCoord = floor(texcoordInPixels.xy) + vec2(0.5, 0.5);
  vec2 sourceCoordInPixels = vTexCoord.xy * SourceSize.xy;
  vec2 sourceCenterCoord = floor(sourceCoordInPixels.xy) + vec2(0.5, 0.5);
  vec2 distFromCenter = abs(centerCoord - texcoordInPixels);

  float Y = max(distFromCenter.x, distFromCenter.y);

  Y = Y * Y;
  float YY = Y * Y;
  float YYY = YY * Y;

  float LineWeight = YY - 2.7 * YYY;
  LineWeight = 1.0 - BORDERMULT * LineWeight;

  vec3 colour = texture(Source, SourceSize.zw * sourceCenterCoord).rgb * LineWeight;

  if (GBAGAMMA > 0.5) {
    colour.rgb *= 0.6 + 0.4 * colour.rgb;
  }

  FragColor = vec4(colour.rgb, 1.0);
}
