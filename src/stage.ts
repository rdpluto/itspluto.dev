import {
  ACESFilmicToneMapping,
  BufferAttribute,
  BufferGeometry,
  Group,
  type IUniform,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  type MeshStandardMaterial,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  Scene,
  TorusGeometry,
  Vector3,
  WebGLRenderer,
} from 'three'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import statueUrl from './assets/bust.glb'
import wordmarkUrl from './assets/pluto.glb'
import { createChrome } from './chrome'
import { reducedMotion } from './reduced-motion'
import { uploadInSlices } from './upload'

const { lerp } = MathUtils
const RING_RADIUS = 0.135
const RING_TILT = Math.PI / 2 + 0.4
const WORDMARK_DEPTH = 0.168
const WORDMARK_HEIGHT_EM = 0.92
const NECK_TO_AXIS = new Vector3(0.018, 0, 0.012)
const IDLE_SPEED = 0.42
const MAX_PIXELS = 3840 * 2160
const FIELD_OF_VIEW = 20
export const VIEW_SLOPE = Math.tan(MathUtils.degToRad(FIELD_OF_VIEW / 2))

export function createStage(
  canvas: HTMLCanvasElement,
  planetUniforms: Record<string, IUniform>,
  planetTextureLoaded: Promise<void>,
) {
  const main = canvas.parentElement!
  const nav = main.querySelector('nav')!
  const scene = new Scene()
  const camera = new PerspectiveCamera(FIELD_OF_VIEW, 1, 0.05, 6)
  const statue = new Group()
  const wordmark = new Group()
  const steel = createChrome({ metalness: 0.918, roughness: 0.239 }, planetUniforms, true)
  const chrome = createChrome({ metalness: 1, roughness: 0.07, color: 0xf6f3ff, transparent: true }, planetUniforms)
  const view = { height: 0.24, centre: 0.12, tilt: 0, pan: 0, pace: 1 }
  const pointer = { x: 0, y: 0 }
  let renderer: WebGLRenderer | undefined
  let ready = false

  const spin = {
    speed: reducedMotion.matches ? 0 : IDLE_SPEED,
    phase: 0,
    boost(amount: number) {
      spin.speed = Math.min(16, spin.speed + amount)
    },
  }

  const cameraDistance = () => view.height / 2 / VIEW_SLOPE

  const ringMount = new Group()
  const ring = new Group()
  const frontLayer = new Group()
  const starField = stars()
  const semicircle = new TorusGeometry(RING_RADIUS, 0.00022, 6, 120, Math.PI)
  const ringMaterial = { color: 0xcfc6ee, toneMapped: false }
  const frontArc = new Mesh(semicircle, new MeshBasicMaterial({ ...ringMaterial, transparent: true }))
  const backArc = new Mesh(semicircle, new MeshBasicMaterial(ringMaterial))
  // stops the statue's shoulder cutting into the passing planet, even with the arc out of view
  frontArc.onBeforeRender = (renderer) => renderer.clearDepth()
  frontArc.frustumCulled = false
  backArc.rotation.z = Math.PI
  frontLayer.add(frontArc)
  frontLayer.renderOrder = 1
  ring.add(backArc, frontLayer)
  ringMount.add(ring)
  scene.add(statue, wordmark, ringMount, starField)

  function fitToCanvas() {
    const { clientWidth: w, clientHeight: h } = canvas
    if (!renderer || !w || !h) return
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2, Math.sqrt(MAX_PIXELS / (w * h))))
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    const landscapeBlend = MathUtils.smoothstep(w / h, 0.5, 1.25)
    view.height = lerp(0.293, 0.238, landscapeBlend)
    view.centre = lerp(0.106, 0.122, landscapeBlend)
    ringMount.rotation.z = lerp(0.35, 0.2, landscapeBlend)
    ringMount.scale.setScalar(lerp(0.7, 1, landscapeBlend))
    view.pace = lerp(1.4, 1, landscapeBlend)
    ringMount.position.y = lerp(0.125, 0.155, landscapeBlend)
    const unitsPerPixel = (view.height * (1 - WORDMARK_DEPTH / cameraDistance())) / h
    const wordmarkBottom = nav.offsetTop - 6
    const wordmarkSize = Math.min(w * 0.16 + Math.min(w, h) * 0.17, wordmarkBottom * 0.48) * unitsPerPixel
    wordmark.scale.setScalar(wordmarkSize)
    const wordmarkY = view.centre + (h / 2 - wordmarkBottom) * unitsPerPixel + (wordmarkSize * WORDMARK_HEIGHT_EM) / 2
    wordmark.position.set(0, wordmarkY, WORDMARK_DEPTH)
    render()
  }

  function animate(dt: number) {
    const idleSpeed = reducedMotion.matches ? 0 : IDLE_SPEED
    const lookEase = 1 - Math.exp(-dt * 3.5)
    spin.speed += (idleSpeed - spin.speed) * (1 - Math.exp(-dt * 1.5))
    if (!idleSpeed && spin.speed < 0.002) spin.speed = 0
    spin.phase += spin.speed * dt
    const lingerAtFront = 0.52 * Math.sin(spin.phase)
    statue.rotation.y = spin.phase - lingerAtFront + 0.2
    view.pan += (pointer.x * 0.13 - view.pan) * lookEase
    view.tilt += (pointer.y * 0.07 - view.tilt) * lookEase
    const lean = Math.min(1, spin.speed / 14)
    ring.rotation.x = RING_TILT + lean * 0.3
    wordmark.rotation.set(-0.03, lean * 0.42, 0)
  }

  function render() {
    if (!ready) return
    const distance = cameraDistance()
    const horizontalDistance = distance * Math.cos(view.tilt)
    camera.position.set(
      horizontalDistance * Math.sin(view.pan),
      view.centre + distance * Math.sin(view.tilt),
      horizontalDistance * Math.cos(view.pan),
    )
    camera.lookAt(0, view.centre, 0)
    renderer!.render(scene, camera)
  }

  async function load() {
    const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
    const models = Promise.all([loader.loadAsync(statueUrl), loader.loadAsync(wordmarkUrl), planetTextureLoaded])
    renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: 'high-performance' })
    renderer.toneMapping = ACESFilmicToneMapping
    renderer.toneMappingExposure = 0.62
    const [statueModel, wordmarkModel] = await models
    statueModel.scene.traverse((mesh) => {
      if (!(mesh instanceof Mesh)) return
      const { map, normalMap, normalScale } = mesh.material as MeshStandardMaterial
      if (!map || !normalMap) {
        mesh.material = new MeshBasicMaterial({ color: 0x050409 })
        return
      }
      map.anisotropy = normalMap.anisotropy = 4
      mesh.material = Object.assign(steel, { map, normalMap })
      steel.normalScale.copy(normalScale)
    })
    statueModel.scene.position.copy(NECK_TO_AXIS)
    wordmarkModel.scene.traverse((mesh) => {
      if (mesh instanceof Mesh) mesh.material = chrome
    })
    wordmarkModel.scene.renderOrder = 3
    statue.add(statueModel.scene)
    wordmark.add(wordmarkModel.scene)
    fitToCanvas()
    await renderer.compileAsync(scene, camera)
    ready = true
    render()
    canvas.dataset.ready = ''
  }
  new ResizeObserver(fitToCanvas).observe(canvas)
  const loaded = load()
  loaded.catch((error) => {
    console.warn('pluto could not load', error)
    main.dataset.noWebgl = ''
  })

  addEventListener('pointermove', (event) => {
    if (event.pointerType !== 'mouse' || reducedMotion.matches) return
    pointer.x = (event.clientX / innerWidth) * 2 - 1
    pointer.y = (event.clientY / innerHeight) * 2 - 1
  })
  return {
    scene,
    view,
    ring,
    spin,
    animate,
    render,
    cameraDistance,
    loaded,
    uploadInSlices: (picture: ImageBitmap) => uploadInSlices(renderer!, picture),
    setGlow(brightness: number) {
      chrome.horizonBrightness.value = 0.45 * brightness
      frontArc.material.color.set(ringMaterial.color).multiplyScalar(brightness)
      backArc.material.color.copy(frontArc.material.color)
    },
    showOnlyPlanet(planetOnly: boolean) {
      for (const object of [statue, wordmark, starField, frontArc, backArc]) object.visible = !planetOnly
    },
    placeOnRing(rider: Group, angle: number) {
      rider.position.set(Math.cos(angle) * RING_RADIUS, Math.sin(angle) * RING_RADIUS, 0)
      rider.renderOrder = Math.sin(angle) > 0 ? 2 : 0
    },
  }
}

function stars() {
  let seed = 7
  function random() {
    seed = (seed * 16807) % 2147483647
    return seed / 2147483647
  }
  const positions = new Float32Array(900 * 3)
  for (let i = 0; i < positions.length; i += 3) {
    positions.set([(random() - 0.5) * 3.4, 0.1 + (random() - 0.5) * 2, -0.5 - random() * 2.4], i)
  }
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(positions, 3))
  const material = new PointsMaterial({
    size: 0.0042,
    color: 0xd9d4f5,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  })
  return new Points(geometry, material)
}
