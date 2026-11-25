import { BufferAttribute, BufferGeometry, type ShaderMaterial } from 'three'

/** Shared seed positions. Each impact rotates the pattern independently. */
export const impactParticleGeometry = (() => {
  const positions = new Float32Array(22 * 3)
  for (let index = 0; index < 22; index++) {
    const angle = index * 2.399963
    const speed = .35 + (index % 5) * .155
    positions.set([Math.cos(angle) * speed, Math.sin(angle) * speed, index < 12 ? 0 : 1], index * 3)
  }
  return new BufferGeometry().setAttribute('position', new BufferAttribute(positions, 3))
})()

export const impactParticleVertex = /* glsl */ `
  uniform float uAge;
  uniform float uRadius;
  uniform float uPixelsPerUnit;
  uniform float uSpin;
  uniform float uGround;
  varying float vSmoke;
  varying float vVariation;

  void main() {
    vSmoke = position.z;
    vVariation = fract(abs(position.x * 17.1 + position.y * 13.3));
    float spread = 1.0 - pow(1.0 - uAge, 4.0);
    float drift = mix(spread, 0.16 + spread * 0.68 + uAge * 0.11, vSmoke);
    float c = cos(uSpin), s = sin(uSpin);
    vec2 radial = mat2(c, -s, s, c) * position.xy;
    float sparkHeight = (0.3 + vVariation * 0.7) * spread - uAge * uAge * 0.48;
    float smokeHeight = (0.25 + vVariation * 0.73) * (uAge + 0.09);
    float rise = mix(sparkHeight * mix(0.6, 1.0, uGround), smokeHeight, vSmoke);
    vec3 offset = vec3(radial.x * drift, rise, radial.y * drift) * uRadius;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(offset, 1.0);
    float size = mix(0.18 - 0.11 * uAge, 0.30 + uAge * 0.53, vSmoke);
    gl_PointSize = clamp(uRadius * uPixelsPerUnit * size * (0.82 + vVariation * 0.5), 2.0, 46.0);
  }
`

export const impactParticleFragment = /* glsl */ `
  uniform float uAge;
  varying float vSmoke;
  varying float vVariation;

  void main() {
    vec2 point = gl_PointCoord * 2.0 - 1.0;
    float distanceFromCenter = length(point);
    if (vSmoke < 0.5) {
      float falloff = 1.0 - smoothstep(0.18, 1.0, distanceFromCenter);
      vec3 ember = mix(vec3(1.0, 0.19, 0.025), vec3(1.0, 0.87, 0.36), falloff);
      float alpha = falloff * pow(1.0 - uAge, 2.0);
      gl_FragColor = vec4(ember, alpha);
    } else {
      float edge = distanceFromCenter + 0.07 * sin(point.x * 8.0 + vVariation * 3.0) * sin(point.y * 7.0);
      float puff = 1.0 - smoothstep(0.25, 1.0, edge);
      float flame = (1.0 - smoothstep(0.0, 0.34, uAge)) * puff;
      vec3 cloud = mix(vec3(0.12, 0.14, 0.15), vec3(0.45, 0.43, 0.40), vVariation);
      cloud = mix(cloud, vec3(1.0, 0.39 + 0.26 * vVariation, 0.08), flame);
      float alpha = puff * pow(1.0 - uAge, 0.8) * smoothstep(0.0, 0.075, uAge) * 0.72;
      gl_FragColor = vec4(cloud, alpha);
    }
  }
`

export function updateImpactParticles(material: ShaderMaterial, age: number, radius: number, pixelsPerUnit: number) {
  material.uniforms.uAge.value = age
  material.uniforms.uRadius.value = radius
  material.uniforms.uPixelsPerUnit.value = pixelsPerUnit
}
