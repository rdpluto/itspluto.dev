import {
  AdditiveBlending,
  BackSide,
  CanvasTexture,
  Euler,
  Group,
  ImageBitmapLoader,
  ImageLoader,
  Matrix3,
  Matrix4,
  Mesh,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Texture,
  Vector2,
  Vector3,
} from 'three'
import art from './assets/planet.webp'
import closeUp from './assets/planet-close.webp'
import closeUpSmall from './assets/planet-close-small.webp'
import { SURFACE_SHADER } from './surface'

type ColorStop = readonly [number, string]

const HALO_SCALE = 7.5
const PULSE_RING_COUNT = 4
const AXIAL_TILT = new Quaternion().setFromEuler(new Euler(0.15, -1.6, 0.35))

const PULSE_RING_STOPS: readonly ColorStop[] = [
  [0, '#3a22ff00'],
  [0.7, '#4a4dff48'],
  [0.9, '#8fa4ffff'],
  [0.95, '#5a68ff80'],
  [1, '#3a22ff00'],
]

const PLANET_VERTEX_SHADER = `
varying vec3 vNormal, vView;
varying vec2 vUv;
void main() {
  vec4 viewPos = modelViewMatrix * vec4(position, 1.);
  vUv = uv;
  vNormal = normalize(normalMatrix * normal);
  vView = normalize(-viewPos.xyz);
  gl_Position = projectionMatrix * viewPos;
}`

const ATMOSPHERE_FRAGMENT_SHADER = `
uniform float planetBrightness;
varying vec3 vNormal, vView;
void main() {
  float rim = pow(clamp(-dot(vNormal, vView) * 2.05, 0., 1.), 3.2);
  gl_FragColor = vec4(vec3(.34, .5, 1.) * rim * .75 * planetBrightness, 1.);
}`

const HALO_VERTEX_SHADER = `
varying vec2 vUv;
void main() {
  vUv = uv;
  vec4 viewPos = modelViewMatrix * vec4(0., 0., 0., 1.);
  viewPos.xy += position.xy * length(modelMatrix[0].xyz);
  gl_Position = projectionMatrix * viewPos;
}`

// a painted gradient breaks into coloured rings in safari, which does not dither
const HALO_FRAGMENT_SHADER = `
#include <common>
#include <dithering_pars_fragment>
uniform float haloOpacity;
varying vec2 vUv;
void main() {
  const float PLANET_EDGE = 2. / ${HALO_SCALE.toFixed(1)};
  float reach = (length(vUv - .5) * 2. - PLANET_EDGE) / (1. - PLANET_EDGE);
  vec4 glow = mix(vec4(.435, .525, 1., .753), vec4(.31, .302, 1., .627), clamp(reach / .1, 0., 1.));
  glow = mix(glow, vec4(.29, .122, .878, .29), clamp((reach - .1) / .2, 0., 1.));
  glow = mix(glow, vec4(.227, .059, .69, .078), clamp((reach - .3) / .32, 0., 1.));
  glow.a *= clamp((1. - reach) / .38, 0., 1.);
  gl_FragColor = vec4(glow.rgb, 1.);
  #include <colorspace_fragment>
  gl_FragColor.rgb *= min(1., glow.a * haloOpacity);
  #include <dithering_fragment>
}`

export function createPlanet(radius: number) {
  const uniforms = {
    planetMap: { value: new Texture() },
    planetPosition: { value: new Vector3() },
    worldToPlanet: { value: new Matrix3() },
    planetRadius: { value: radius },
    planetBrightness: { value: 1 },
    haloOpacity: { value: 1 },
    reflectionGain: { value: 5.5 },
    closeUpMap: { value: new Texture() },
    closeUpOpacity: { value: 0 },
    closeness: { value: 0 },
    burst: { value: 0 },
    time: { value: 0 },
    resolution: { value: new Vector2(1, 1) },
  }

  const textureLoaded = new ImageLoader().loadAsync(art).then(async (image) => {
    // decodes in the background, where a plain texture would freeze the first draw
    const bitmap = await createImageBitmap(image, { imageOrientation: 'flipY' })
    uniforms.planetMap.value = Object.assign(new Texture(bitmap), {
      colorSpace: SRGBColorSpace,
      flipY: false,
      wrapS: RepeatWrapping,
      anisotropy: 8,
      needsUpdate: true,
    })
  })

  const body = new Group()
  const globe = new Mesh(
    new SphereGeometry(radius, 96, 64),
    new ShaderMaterial({
      uniforms,
      // solid, but three draws opaque things first and would break the drawing order
      transparent: true,
      vertexShader: PLANET_VERTEX_SHADER,
      fragmentShader: SURFACE_SHADER,
    }),
  )

  const atmosphere = new Mesh(
    new SphereGeometry(radius * 1.14, 64, 48),
    new ShaderMaterial({
      uniforms,
      side: BackSide,
      transparent: true,
      depthWrite: false,
      blending: AdditiveBlending,
      vertexShader: PLANET_VERTEX_SHADER,
      fragmentShader: ATMOSPHERE_FRAGMENT_SHADER,
    }),
  )

  const halo = new Mesh(
    new PlaneGeometry(),
    new ShaderMaterial({
      uniforms,
      transparent: true,
      depthWrite: false,
      dithering: true,
      blending: AdditiveBlending,
      vertexShader: HALO_VERTEX_SHADER,
      fragmentShader: HALO_FRAGMENT_SHADER,
    }),
  )
  halo.scale.setScalar(radius * HALO_SCALE)
  halo.renderOrder = atmosphere.renderOrder = 1
  body.add(globe, atmosphere, halo)

  const pulseRingTexture = new CanvasTexture(paintRadialGradient(512, 512 * 0.4, PULSE_RING_STOPS))
  const pulseRings = Array.from({ length: PULSE_RING_COUNT }, () => {
    const ring = new Sprite(
      new SpriteMaterial({
        map: pulseRingTexture,
        blending: AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    )
    ring.visible = false
    ring.renderOrder = 1
    body.add(ring)
    return Object.assign(ring, { age: 1 })
  })

  let closeUpReady = false
  let pulseIntensity = 0
  let nextRingIndex = 0
  let swellScale = 1
  let haloFade = 1

  const rotationMatrix = new Matrix4()
  const worldScale = new Vector3()

  return {
    body,
    uniforms,
    textureLoaded,
    async loadCloseUp(upload: (picture: ImageBitmap) => Promise<Texture>) {
      const useLargeCloseUp = matchMedia('(min-width: 900px) and (min-height: 600px)').matches
      closeUpReady = false
      uniforms.closeUpOpacity.value = 0
      uniforms.closeUpMap.value = new Texture()
      const bitmap = await new ImageBitmapLoader().loadAsync(useLargeCloseUp ? closeUp : closeUpSmall)
      uniforms.closeUpMap.value = await upload(bitmap)
      closeUpReady = true
    },
    pulse() {
      pulseIntensity = 1
      pulseRings[nextRingIndex++ % pulseRings.length]!.age = 0
    },
    swell(scale: number, closeness: number, burst: number, width: number, height: number) {
      swellScale = scale
      haloFade = 1 - closeness
      uniforms.closeness.value = closeness
      uniforms.burst.value = burst
      uniforms.resolution.value.set(width, height)
      atmosphere.visible = halo.visible = closeness < 1
    },
    get pulsing() {
      return pulseIntensity > 0.01
    },
    update(dt: number, yaw: number, beatPower: number) {
      pulseIntensity *= Math.exp(-dt * 3.4)
      const power = beatPower + pulseIntensity * 1.2
      uniforms.time.value += dt
      if (closeUpReady) uniforms.closeUpOpacity.value = Math.min(1, uniforms.closeUpOpacity.value + dt * 2)
      body.scale.setScalar((1 + pulseIntensity * 0.13) * swellScale)

      for (const ring of pulseRings) {
        if (ring.age === 1) continue
        ring.age = Math.min(1, ring.age + dt)
        ring.visible = ring.age < 1
        ring.scale.setScalar(radius * (2.1 + 5.4 * (1 - (1 - ring.age) ** 3)))
        ring.material.opacity = (1 - ring.age) ** 1.6
      }

      globe.quaternion.copy(AXIAL_TILT)
      globe.rotateY(yaw)
      body.updateWorldMatrix(true, true)

      uniforms.planetPosition.value.setFromMatrixPosition(globe.matrixWorld)
      uniforms.worldToPlanet.value.setFromMatrix4(rotationMatrix.extractRotation(globe.matrixWorld).transpose())
      uniforms.planetBrightness.value = power
      uniforms.planetRadius.value = radius * body.getWorldScale(worldScale).x
      uniforms.haloOpacity.value = 0.62 * power * haloFade * swellScale ** -0.4
    },
  }
}

function paintRadialGradient(size: number, innerRadius: number, stops: readonly ColorStop[]) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')!
  const center = size / 2
  const gradient = ctx.createRadialGradient(center, center, innerRadius, center, center, center)
  for (const [offset, color] of stops) gradient.addColorStop(offset, color)
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, size, size)
  return canvas
}
