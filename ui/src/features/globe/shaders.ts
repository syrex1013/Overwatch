export const atmosphereVert = /* glsl */ `
varying vec3 vNormal;
varying vec3 vView;
void main(){
  vNormal = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position,1.0);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

export const atmosphereFrag = /* glsl */ `
varying vec3 vNormal;
varying vec3 vView;
uniform vec3 uColor;
uniform float uPower;
uniform float uIntensity;
void main(){
  float f = pow(clamp(0.68 + dot(vNormal, vView), 0.0, 1.0), uPower);
  gl_FragColor = vec4(uColor, f * uIntensity * 0.55);
}`;

export const earthVert = /* glsl */ `
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vView;
void main(){
  vUv = uv;
  vNormal = normalize(normalMatrix * normal);
  vec4 mv = modelViewMatrix * vec4(position,1.0);
  vView = normalize(-mv.xyz);
  gl_Position = projectionMatrix * mv;
}`;

/** Dark, cyan-tinted tone-mapped earth with rim light. */
export const earthFrag = /* glsl */ `
uniform sampler2D uMap;
uniform float uHasMap;
varying vec2 vUv;
varying vec3 vNormal;
varying vec3 vView;
void main(){
  vec3 tex = uHasMap > 0.5 ? texture2D(uMap, vUv).rgb : vec3(0.06,0.11,0.16);
  float l = dot(tex, vec3(0.299,0.587,0.114));
  vec3 ocean = mix(vec3(0.03,0.06,0.10), vec3(0.14,0.28,0.38), smoothstep(0.02, 0.28, l));
  vec3 base = max(ocean, tex * 1.45);
  float rim = pow(1.0 - clamp(dot(vNormal, vView),0.0,1.0), 2.8);
  vec3 col = base + vec3(0.13,0.83,0.93) * rim * 0.45;
  gl_FragColor = vec4(col, 1.0);
}`;
