#version 300 es
precision highp float;

/*
   zfast_crt_standard — vertex stage
   Copyright (C) 2017 Greg Hogan (SoltanGris42)

   This program is free software; you can redistribute it and/or modify it
   under the terms of the GNU General Public License as published by the Free
   Software Foundation; either version 2 of the License, or (at your option)
   any later version.

   Modified by Orcade on 2026-12-13.
   Adapted from libretro/slang-shaders (crt/shaders/zfast_crt/zfast_crt_finemask.slang, crt/shaders/zfast_crt/zfast_crt_impl.inc) to GLSL ES 3.00.
*/

uniform mat4 MVP;
uniform vec4 SourceSize;
uniform float MASK_FADE;

layout(location = 0) in vec4 Position;
layout(location = 1) in vec2 TexCoord;

out vec2 vTexCoord;
out float maskFade;
out vec2 invDims;

void main() {
  gl_Position = MVP * Position;
  vTexCoord = TexCoord;
  maskFade = 0.3333 * MASK_FADE;
  invDims = 1.0 / SourceSize.xy;
}
