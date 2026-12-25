import { MathUtils, Quaternion, Vector3 } from 'three'
import { createDive } from './dive'
import { createPlanet } from './planet'
import { reducedMotion } from './reduced-motion'
import { createSound } from './sound'
import { createStage, VIEW_SLOPE } from './stage'

const { smoothstep } = MathUtils
const PLANET_RADIUS = 0.037
const FULL_TURN = Math.PI * 2
const FRONT = Math.PI / 2
const FACE_LIT = 0.6124
const APPROACH_DEPTH = 0.2
const BURST_PROGRESS = 0.46
const main = document.querySelector('main')!
const canvas = main.querySelector('canvas')!
const planet = createPlanet(PLANET_RADIUS)
const stage = createStage(canvas, planet.uniforms, planet.textureLoaded)
const dive = createDive(main)
const sound = createSound(main.querySelector('#player')!)
const { spin, view, ring } = stage
ring.add(planet.body)
let orbit = FACE_LIT
let yaw = 0
let renderedProgress = 0
let idleFrames = 0
let lastFrameTime = 0

const loadCloseUp = () => void planet.loadCloseUp(stage.uploadInSlices).catch(() => {})
stage.loaded.then(loadCloseUp, () => {}).then(sound.load)
canvas.addEventListener('webglcontextrestored', loadCloseUp)

const enter = main.querySelector<HTMLButtonElement>('#enter')!
let entered = false
let glow = 0
function enterSite() {
  entered = true
  enter.hidden = true
  delete main.dataset.gate
  sound.start()
  if (!reducedMotion.matches) pulse()
}
enter.addEventListener('click', enterSite)

const tabVisible = () => new Promise(requestAnimationFrame)
const stageSettled = stage.loaded.catch(() => {})
const entryTimeout = new Promise((resolve) => setTimeout(resolve, 8000))
Promise.race([stageSettled, entryTimeout]).then(async () => {
  await tabVisible()
  if (await sound.canAutoplay()) return enterSite()
  enter.textContent = `[ ${matchMedia('(pointer: coarse)').matches ? 'tap' : 'click'} to enter ]`
  enter.disabled = false
  enter.focus()
})

requestAnimationFrame(function frame(now) {
  requestAnimationFrame(frame)
  const dt = Math.min(0.1, (now - lastFrameTime) / 1000)
  const progress = dive.advance(dt)
  const spinning = spin.speed > 0
  lastFrameTime = now
  const diveChanged = progress !== renderedProgress
  if ((dive.arrived && !diveChanged) || 'noWebgl' in main.dataset) return sound.moveTo(0, 0)

  const targetGlow = entered ? 1 : 0.025
  const fading = glow !== targetGlow
  if (reducedMotion.matches && !diveChanged && !spinning && !fading && !planet.pulsing && ++idleFrames % 15) return

  if (fading) fadeGlow(targetGlow, dt)
  const sceneTime = dt * view.pace * (1 - smoothstep(progress, 0, 0.12))
  const offCentre = 1 - smoothstep(progress, 0, 0.34)
  stage.animate(sceneTime)
  if (spinning) advanceOrbit(sceneTime, progress)
  const angle = FRONT + orbit * offCentre
  stage.placeOnRing(planet.body, angle)
  centrePlanet(progress)
  if (diveChanged || progress > 0) zoomAndBurst(progress)
  const beat = 1 + sound.beatStrength('kick', 5) * 0.55 + sound.beatStrength('clap', 6) * 0.3
  planet.update(dt, yaw * offCentre, glow * beat)
  positionSound(progress, angle)
  stage.render()
  renderedProgress = progress
})

function fadeGlow(target: number, dt: number) {
  const remaining = target - glow
  glow = Math.abs(remaining) < 0.002 ? target : glow + remaining * (1 - Math.exp(-dt * 2.5))
  stage.setGlow(glow)
}

function advanceOrbit(dt: number, progress: number) {
  const rearBoost = 1 + 0.8 * Math.max(0, -Math.cos(orbit))
  orbit -= dt * (0.12 + spin.speed * 0.3) * rearBoost
  yaw += dt * (1 + spin.speed) * 0.16
  if (progress > 0) return
  if (orbit < -Math.PI) orbit += FULL_TURN
  if (yaw > Math.PI) yaw -= FULL_TURN
}

function positionSound(progress: number, angle: number) {
  const pan = Math.cos(angle) * (1 - smoothstep(progress, 0.08, 0.42))
  const behindStatue = -Math.sin(angle)
  const throughSurface = smoothstep(progress, 0.32, 0.5) - smoothstep(progress, 0.52, 0.8)
  sound.moveTo(pan, Math.max(0, behindStatue, throughSurface))
}

const centreTarget = new Vector3()
const upright = new Quaternion()
function centrePlanet(progress: number) {
  planet.body.quaternion.copy(ring.getWorldQuaternion(upright).invert())
  centreTarget.set(
    Math.sin(view.pan) * APPROACH_DEPTH,
    view.centre + Math.sin(view.tilt) * APPROACH_DEPTH,
    Math.cos(view.pan) * APPROACH_DEPTH,
  )
  planet.body.position.lerp(ring.worldToLocal(centreTarget), smoothstep(progress, 0.08, 0.42))
}

function zoomAndBurst(progress: number) {
  const { width, height } = canvas
  const distance = stage.cameraDistance() - APPROACH_DEPTH
  const cornerAngle = Math.atan(VIEW_SLOPE * Math.hypot(1, width / height))
  const coverRadius = (distance * Math.sin(cornerAngle) * 1.05) / ring.getWorldScale(centreTarget).x
  const zoomProgress = Math.max(0, progress - 0.03) / (BURST_PROGRESS - 0.03)
  const zoom = zoomProgress < 1 ? zoomProgress ** 1.6 : 1 + 0.3 * (1 - Math.exp(((1 - zoomProgress) * 1.6) / 0.3))
  const closeness = smoothstep(progress, 0.16, BURST_PROGRESS)
  const burst = Math.max(0, (progress - BURST_PROGRESS) / (1 - BURST_PROGRESS))
  planet.swell((coverRadius / PLANET_RADIUS) ** zoom, closeness, burst, width, height)
  stage.showOnlyPlanet(progress >= BURST_PROGRESS)
  stage.scene.visible = progress < 1
  main.toggleAttribute('data-bursting', progress >= BURST_PROGRESS)
}

function pulse() {
  if (!entered || renderedProgress > 0.05) return
  planet.pulse()
  spin.boost(4.5)
}
canvas.addEventListener('click', pulse)
addEventListener('keydown', (event) => {
  if (event.key === ' ' && !event.repeat && event.target === document.body) pulse()
})
