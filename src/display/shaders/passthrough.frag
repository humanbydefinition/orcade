#version 300 es
precision highp float;
precision highp int;

// Shared passthrough fragment shader for Orcade display filters (MIT).

in vec2 vTexCoord;
layout(location = 0) out vec4 FragColor;
uniform sampler2D Source;

void main() {
  FragColor = vec4(texture(Source, vTexCoord).rgb, 1.0);
}
