const BUTTON_RADIUS_RATIO = 0.7
const GRAB_DISTANCE_TURNS = 0.08
const RADIANS_PER_TURN = Math.PI * 2

function formatTime(seconds: number) {
  const minutes = Math.floor(seconds / 60)
  const remainder = String(Math.floor(seconds % 60)).padStart(2, '0')
  return `${minutes}:${remainder}`
}

function shortestTurn(from: number, to: number) {
  const turns = to - from
  return turns - Math.round(turns)
}

export function createPlayer(root: HTMLElement, audio: HTMLAudioElement, start: () => void) {
  const button = root.querySelector('button')!
  const slider = root.querySelector('input')!
  const planet = root.querySelector('i')!
  let dragProgress: number | undefined
  let dragPointer: number | undefined
  let previousAngle = 0
  let displayedBeat = ''

  function updateSlider() {
    if (!audio.duration) return
    const songProgress = Math.max(0, Math.min(1, dragProgress ?? audio.currentTime / audio.duration))
    root.style.setProperty('--song-progress', songProgress.toFixed(4))
    root.dataset.time = slider.ariaValueText = formatTime(songProgress * audio.duration)
    root.toggleAttribute('data-dragging', dragProgress !== undefined)
    slider.valueAsNumber = songProgress * audio.duration
  }
  audio.addEventListener('timeupdate', updateSlider)
  audio.addEventListener('loadedmetadata', () => {
    slider.max = `${audio.duration}`
  })
  for (const type of ['play', 'playing', 'waiting', 'pause'])
    audio.addEventListener(type, () => {
      root.dataset.state = audio.paused ? 'paused' : audio.readyState > 2 ? 'playing' : 'loading'
      button.ariaLabel = `${audio.paused ? 'Play' : 'Pause'} music`
    })
  button.addEventListener('click', () => (audio.paused ? start() : audio.pause()))

  slider.addEventListener('input', () => {
    audio.currentTime = slider.valueAsNumber
  })
  slider.addEventListener('keydown', (event) => event.key === 'Escape' || event.stopPropagation())

  function ringCoordinates(event: PointerEvent) {
    const { left, top, width } = root.getBoundingClientRect()
    const radius = width / 2
    const x = (event.clientX - left) / radius - 1
    const y = (event.clientY - top) / radius - 1
    return { angle: (Math.atan2(x, -y) / RADIANS_PER_TURN + 1) % 1, radiusRatio: Math.hypot(x, y) }
  }
  root.addEventListener('pointerdown', (event) => {
    event.stopPropagation()
    const { angle, radiusRatio } = ringCoordinates(event)
    const songProgress = audio.currentTime / audio.duration
    if (event.button || radiusRatio < BUTTON_RADIUS_RATIO || !audio.duration || dragProgress !== undefined) return
    root.setPointerCapture(event.pointerId)
    dragPointer = event.pointerId
    dragProgress = Math.abs(shortestTurn(songProgress, angle)) < GRAB_DISTANCE_TURNS ? songProgress : angle
    previousAngle = angle
    updateSlider()
  })
  // otherwise chrome turns a tap on the ring into a press on play
  root.addEventListener('touchstart', (event) => dragProgress !== undefined && event.preventDefault())
  root.addEventListener('pointermove', (event) => {
    if (dragProgress === undefined || event.pointerId !== dragPointer) return
    const { angle } = ringCoordinates(event)
    dragProgress += shortestTurn(previousAngle, angle)
    previousAngle = angle
    updateSlider()
  })
  for (const end of ['pointerup', 'pointercancel'] as const)
    root.addEventListener(end, (event) => {
      if (dragProgress === undefined || event.pointerId !== dragPointer) return
      if (end === 'pointerup') audio.currentTime = dragProgress * audio.duration
      dragProgress = undefined
      updateSlider()
    })

  return {
    pulse(strength: number) {
      const beat = strength.toFixed(2)
      if (beat === displayedBeat) return
      displayedBeat = beat
      planet.style.setProperty('--beat', displayedBeat)
    },
  }
}
