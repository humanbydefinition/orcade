#version 300 es
precision highp float;

// Shared passthrough vertex shader for Orcade display filters (MIT).

uniform mat4 MVP;

layout(location = 0) in vec4 Position;
layout(location = 1) in vec2 TexCoord;
out vec2 vTexCoord;

void main() {
  gl_Position = MVP * Position;
  vTexCoord = TexCoord;
}
