import { type IUniform, MeshStandardMaterial, type MeshStandardMaterialParameters } from 'three'

const HORIZON_SHADER = `
vec3 frontSoftboxes(vec3 n, float y) {
  float mask = (1. - smoothstep(.3, .75, abs(y))) * step(0., n.z);
  vec3 left = vec3(3.4, 3.3, 3.8) * (1. - smoothstep(-.012, .084, abs(n.x + .72))) * mask;
  vec3 right = vec3(1.1, .9, 2.) * (1. - smoothstep(-.014, .066, abs(n.x - .8))) * mask;
  return left + right;
}

vec3 horizon(vec3 n) {
  float y = n.y + .035 * sin(n.x * 3.);
  vec3 sky = mix(vec3(.05, .04, .10), vec3(.42, .36, .72), smoothstep(.0, .26, y));
  sky = mix(sky, vec3(2.6, 2.55, 2.9), smoothstep(.24, .60, y)) * (1. - .75 * smoothstep(.78, .98, y));
  vec3 ground = mix(vec3(.002), vec3(.30, .24, .55), smoothstep(.10, .42, -y));
  ground = mix(ground, vec3(1.9, 1.75, 2.5), smoothstep(.44, .72, -y)) * (1. - .8 * smoothstep(.82, .98, -y));
  return mix(ground, sky, smoothstep(-.02, .02, y)) + frontSoftboxes(n, y);
}`

const PLANET_LIGHT_SHADER = `
vec3 samplePlanet(vec3 dir, float lod) {
  dir = worldToPlanet * dir;
  vec2 uv = vec2(atan(dir.z, -dir.x) / PI2, 1. - acos(clamp(dir.y, -1., 1.)) / PI);
  return textureLod(planetMap, uv, lod).rgb;
}

vec3 reflectedDisc(vec3 fromPlanet, vec3 reflDir, float proj, float miss, float softness, float ahead) {
  vec3 disc = vec3(0.);
  if (ahead > 0. && miss < 1. + softness) {
    vec3 hit = normalize(fromPlanet + reflDir * (-proj - planetRadius * sqrt(max(1. - miss * miss, 0.))));
    disc = samplePlanet(hit, 3. + softness * 4.) * (1. - smoothstep(1. - softness, 1. + softness, miss));
  }
  return disc;
}

float wrapWash(vec3 worldNormal, vec3 fromPlanetDir) {
  return pow(max(.5 - .5 * dot(worldNormal, fromPlanetDir), 0.), 2.5) * .3;
}

vec3 frontFillLight(vec3 worldPos, vec3 reflDir) {
  vec3 fill = vec3(0.);
  if (planetPosition.z < 0.) {
    vec3 fromMirror = worldPos - vec3(planetPosition.xy, -planetPosition.z);
    float proj = dot(fromMirror, reflDir);
    float miss = sqrt(max(dot(fromMirror, fromMirror) - proj * proj, 0.)) / planetRadius;
    float behindStatue = smoothstep(0., .08, -planetPosition.z);
    float ahead = smoothstep(-planetRadius, planetRadius * 2., -proj);
    float weight = behindStatue * ahead * exp(-miss * .45);
    if (weight > 0.) fill = samplePlanet(normalize(fromMirror), 8.5) * weight * 1.3;
  }
  return fill;
}

vec3 planetReflection(vec3 worldPos, vec3 worldNormal, float roughness) {
  vec3 reflDir = reflect(normalize(worldPos - cameraPosition), worldNormal);
  vec3 fromPlanet = worldPos - planetPosition;
  float distSq = dot(fromPlanet, fromPlanet);
  float invDist = inversesqrt(distSq);
  float proj = dot(fromPlanet, reflDir);
  float miss = sqrt(max(distSq - proj * proj, 0.)) / planetRadius;
  float softness = clamp(roughness * (distSq * invDist) / planetRadius * .55, .1, .85);
  float ahead = smoothstep(0., planetRadius, -proj);
  vec3 disc = reflectedDisc(fromPlanet, reflDir, proj, miss, softness, ahead);
  vec3 fromPlanetDir = fromPlanet * invDist;
  vec3 tint = samplePlanet(fromPlanetDir, 7.);
  vec3 glow = tint * exp(-max(miss - .6, 0.) * .6) * 1.6;
  float wash = wrapWash(worldNormal, fromPlanetDir);
  vec3 fill = frontFillLight(worldPos, reflDir);
  return ahead * (disc + glow) + tint * wash + fill;
}`

export function createChrome(
  params: MeshStandardMaterialParameters,
  planetUniforms: Record<string, IUniform>,
  fadeBase = false,
) {
  const material = new MeshStandardMaterial({ ...params, dithering: true })
  if (fadeBase) material.defines!.FADE_BASE = ''
  const horizonBrightness = { value: 0 }

  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, planetUniforms, { horizonBrightness })
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldPos;')
      .replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvWorldPos = (modelMatrix * vec4(transformed, 1.)).xyz;',
      )
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vWorldPos;
uniform sampler2D planetMap;
uniform vec3 planetPosition;
uniform mat3 worldToPlanet;
uniform float planetRadius, planetBrightness, reflectionGain, horizonBrightness;
${PLANET_LIGHT_SHADER}
#ifndef FADE_BASE
${HORIZON_SHADER}
#endif`,
      )
      .replace(
        '#include <lights_fragment_maps>',
        `#include <lights_fragment_maps>
#ifndef FADE_BASE
radiance += horizon(inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix)) * horizonBrightness;
#endif`,
      )
      .replace(
        '#include <opaque_fragment>',
        `outgoingLight += material.specularColorBlended * planetBrightness * reflectionGain
  * planetReflection(vWorldPos, inverseTransformDirection(normal, viewMatrix), roughnessFactor);
#ifdef FADE_BASE
outgoingLight *= smoothstep(.045, .125, vWorldPos.y);
#endif
#include <opaque_fragment>`,
      )
  }

  return Object.assign(material, { horizonBrightness })
}
