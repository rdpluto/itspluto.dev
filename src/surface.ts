const CLOSE_UP_UV_RECT = '.361101141, .288902671, .277797719, .422194658'

export const SURFACE_SHADER = `
uniform sampler2D planetMap, closeUpMap;
uniform float planetBrightness, closeUpOpacity, closeness, burst, time;
uniform vec2 resolution;
varying vec3 vNormal, vView;
varying vec2 vUv;

float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec2 hash2(vec2 p) {
  vec3 q = fract(p.xyx * vec3(.1031, .1030, .0973));
  q += dot(q, q.yzx + 33.33);
  return fract((q.xx + q.yz) * q.zy);
}

float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f *= f * (3. - 2. * f);
  return mix(
    mix(hash(i), hash(i + vec2(1, 0)), f.x),
    mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x),
    f.y
  );
}

float fbm(vec2 p) {
  float sum = 0., amp = .5;
  for (int i = 0; i < 4; i++) {
    sum += amp * noise(p);
    p = mat2(1.6, 1.2, -1.2, 1.6) * p;
    amp *= .5;
  }
  return sum;
}

vec3 sampleSurface(vec2 uv, float lodBias) {
  const vec4 closeUpRect = vec4(${CLOSE_UP_UV_RECT});
  vec2 closeUv = (vec2(uv.x, 1. - uv.y) - closeUpRect.xy) / closeUpRect.zw;
  vec2 feather = smoothstep(0., .08, closeUv) * smoothstep(0., .08, 1. - closeUv);
  float blend = feather.x * feather.y * closeUpOpacity;
  vec3 color = blend < 1. ? texture2D(planetMap, uv).rgb : vec3(0.);
  if (blend > 0.) color = mix(color, texture2D(closeUpMap, closeUv, lodBias).rgb, blend);
  return color;
}

float holeSignedDepth(vec2 p, float holeRadius) {
  vec2 scaled = p / (holeRadius + .12);
  float coarse = (fbm(scaled * 2.6 + time * .12) - .5) * (.12 + holeRadius * .6);
  float fine = (noise(scaled * 8. - time * .3) - .5) * .05 * holeRadius;
  return length(p) - holeRadius + coarse + fine;
}

vec3 sampleDrops(vec2 p, float reach, float baseRadius) {
  const mat2 DROP_GRID_ROTATION = mat2(.83, .557, -.557, .83);
  vec2 cellPos = DROP_GRID_ROTATION * p / reach * 4.8 + 3.1;
  vec2 cell = floor(cellPos), local = fract(cellPos);
  vec3 best = vec3(0, 0, -9);
  float bestRank = -9.;
  for (int y = -1; y < 2; y++) for (int x = -1; x < 2; x++) {
    vec2 neighbor = vec2(x, y);
    vec2 rand = hash2(cell + neighbor + 40.);
    float radius = baseRadius + .42 * pow(fract(rand.x * 7.3 + rand.y * 3.1), 3.);
    if (radius <= .02) continue;
    vec2 offset = local - neighbor - .1 - rand * .8;
    float depth = radius - length(offset);
    float rank = depth > 0. ? 1. + rand.y : depth;
    if (rank > bestRank) { bestRank = rank; best = vec3(offset / radius, depth); }
  }
  best.xy = best.xy * DROP_GRID_ROTATION;
  best.z *= reach / 4.8;
  return best;
}

vec3 mergeLiquid(vec3 lipField, vec3 dropField, float smoothBand) {
  float blend = clamp(.5 + .5 * (dropField.z - lipField.z) / smoothBand, 0., 1.);
  float mergedDepth = mix(lipField.z, dropField.z, blend) + smoothBand * blend * (1. - blend);
  return vec3(mix(lipField.xy, dropField.xy, blend), mergedDepth);
}

vec3 liquidField(vec2 p) {
  float holeRadius = pow(burst, 1.25) * 1.9 * max(1., length(resolution) / min(resolution.x, resolution.y) * .62);
  float dist = length(p);
  float reach = holeRadius + .12;
  if (dist - holeRadius > .12 + holeRadius * .4) return vec3(0, 0, 1);

  float dropBaseRadius = mix(
    -.3,
    .12 - .2 * smoothstep(holeRadius * .3, holeRadius + .06, dist) - .7 * smoothstep(.45, .97, burst),
    smoothstep(.05, .3, burst)
  );

  bool insideNoiseEdge = dist - holeRadius < -.11 - .29 * holeRadius;
  if (insideNoiseEdge) {
    if (dropBaseRadius <= -.40) return vec3(0, 0, -9);
    return sampleDrops(p, reach, dropBaseRadius);
  }

  float depth = holeSignedDepth(p, holeRadius);
  float beadWidth = .03 + .05 * smoothstep(0., .5, holeRadius);
  float smoothBand = .02 * smoothstep(0., .3, holeRadius) + 1e-4;
  vec2 grad = vec2(0);
  if (depth < beadWidth && depth > -.03 - smoothBand) {
    float eps = .003;
    vec2 slope = vec2(
      holeSignedDepth(p + vec2(eps, 0), holeRadius) - depth,
      holeSignedDepth(p + vec2(0, eps), holeRadius) - depth
    ) / eps;
    grad = -slope / max(1., length(slope)) * pow(clamp(1. - depth / beadWidth, 0., 1.), 1.4);
  }

  float largestDrop = (dropBaseRadius + .42) * reach / 4.8;
  if (dropBaseRadius <= -.40 || depth > largestDrop + smoothBand) return vec3(grad, depth);
  vec3 dropField = sampleDrops(p, reach, dropBaseRadius);
  return mergeLiquid(vec3(grad, depth), dropField, smoothBand);
}

vec3 unsharpMask(vec3 base, vec2 uv) {
  return max(base + (base - sampleSurface(uv, 2.5)) * .3 * closeness, 0.);
}

float ridgeRelief(vec3 base, vec2 uv) {
  vec2 sampleStep = mix(vec2(.0016, -.0022), vec2(.00022, -.0003), closeness);
  return max(dot(base - sampleSurface(uv + sampleStep, 0.), vec3(.6)), -.4);
}

vec4 liquidGlass(vec3 baseColor, vec3 field, float edgeSoftness) {
  vec2 tilt = field.xy * min(1., .995 / max(length(field.xy), 1e-4));
  vec3 n = vec3(tilt, sqrt(1. - dot(tilt, tilt)));
  float fresnel = pow(1. - n.z, 2.2);
  float curvature = smoothstep(0., .25, length(tilt));
  vec3 glass = baseColor * (1. - .3 * (1. - n.z));
  vec3 sky = mix(vec3(.30, .22, .74), vec3(.90, .97, 1.), smoothstep(-.7, .8, n.y));
  vec3 iridescence = .22 * cos(6.283 * (n.z * 1.3 + vec3(0, .33, .67)));
  glass = mix(glass, sky + iridescence, fresnel * .85);
  float keySpec = pow(max(dot(n, normalize(vec3(-.42, .62, .66))), 0.), 70.) * 1.1;
  float fillSpec = pow(max(dot(n, normalize(vec3(.5, -.6, .62))), 0.), 24.) * .25;
  glass += keySpec * curvature + fillSpec * curvature;
  float coverage = smoothstep(-edgeSoftness, edgeSoftness, field.z);
  float rimShadow = .2 * exp(min(field.z, 0.) * 190.) * smoothstep(0., .1, burst);
  return vec4(mix(vec3(.16, .10, .42), glass, coverage), max(coverage, rimShadow));
}

void main() {
  const float REFRACTION = .02;
  vec2 uv = vUv;
  vec3 field = vec3(0, 0, 1);
  float minDim = min(resolution.x, resolution.y);
  if (burst > 0.) {
    field = liquidField((gl_FragCoord.xy - resolution * .5) / minDim);
    if (field.z < -.03) discard;
    uv -= field.xy * REFRACTION;
  }
  if (closeness > 0.) {
    uv += (vec2(noise(vUv * 60. + time * .5), noise(vUv * 60. + 9. - time * .4)) - .5) * .0035 * closeness;
  }
  vec3 color = sampleSurface(uv, 0.);
  if (closeness > 0.) color = unsharpMask(color, uv);
  float relief = ridgeRelief(color, uv);
  float rim = 1. - max(dot(vNormal, vView), 0.);
  color = color * (1. + relief * (1.6 - closeness * .7)) * (2.7 - rim * .9)
    + color * color * 2.4
    + vec3(.35, .5, 1.) * pow(rim, 2.6) * 1.1;
  gl_FragColor = vec4(color * planetBrightness * .8, 1.);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  float edgeSoftness = .8 / minDim;
  if (burst > 0. && (field.z < edgeSoftness || dot(field.xy, field.xy) > 0.)) {
    gl_FragColor = liquidGlass(gl_FragColor.rgb, field, edgeSoftness);
  }
}`
