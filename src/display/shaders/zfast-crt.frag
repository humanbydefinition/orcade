#version 300 es
precision highp float;
precision highp int;

/*
   zfast_crt_standard — fragment stage
   Copyright (C) 2017 Greg Hogan (SoltanGris42)

   This program is free software; you can redistribute it and/or modify it
   under the terms of the GNU General Public License as published by the Free
   Software Foundation; either version 2 of the License, or (at your option)
   any later version.

   Modified by Orcade on 2026-12-13.
   Adapted from libretro/slang-shaders (crt/shaders/zfast_crt/zfast_crt_finemask.slang, crt/shaders/zfast_crt/zfast_crt_impl.inc) to GLSL ES 3.00.
*/

#define FINEMASK

uniform vec4 SourceSize;
uniform vec4 OutputSize;
uniform float BLURSCALEX;
uniform float LOWLUMSCAN;
uniform float HILUMSCAN;
uniform float BRIGHTBOOST;
uniform float MASK_DARK;
uniform sampler2D Source;

in vec2 vTexCoord;
in float maskFade;
in vec2 invDims;

layout(location = 0) out vec4 FragColor;

void main() {
  // Weighted-linear sharpening inspired by Inigo Quilez's texture filtering.
  vec2 p = vTexCoord * SourceSize.xy;
  vec2 i = floor(p) + 0.50;
  vec2 f = p - i;
  p = (i + 4.0 * f * f * f) * invDims;
  p.x = mix(p.x, vTexCoord.x, BLURSCALEX);
  float Y = f.y * f.y;
  float YY = Y * Y;

#if defined(FINEMASK)
  float whichmask = fract(floor(vTexCoord.x * OutputSize.x) * -0.4999);
  float mask = 1.0 + float(whichmask < 0.5) * -MASK_DARK;
#else
  float whichmask = fract(floor(vTexCoord.x * OutputSize.x) * -0.3333);
  float mask = 1.0 + float(whichmask <= 0.33333) * -MASK_DARK;
#endif
  vec3 colour = texture(Source, p).rgb;

  float scanLineWeight = BRIGHTBOOST - LOWLUMSCAN * (Y - 2.05 * YY);
  float scanLineWeightB = 1.0 - HILUMSCAN * (YY - 2.8 * YY * Y);

  FragColor = vec4(
      colour.rgb * mix(scanLineWeight * mask, scanLineWeightB, dot(colour.rgb, vec3(maskFade))),
      1.0);
}
