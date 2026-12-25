import { MathUtils } from 'three'
import { reducedMotion } from './reduced-motion'

const { clamp } = MathUtils
const WHEEL_PIXELS = 1500
const SWIPE_HEIGHT_RATIO = 0.75
const COMMIT_THRESHOLD = 0.02
const REVERSAL_THRESHOLD = 0.01
const PROGRESS_PER_SECOND = 0.66

export function createDive(main: HTMLElement) {
  const nextPage = main.querySelector<HTMLElement>('#next')!
  const homeElements = main.querySelectorAll<HTMLElement>('h1, nav, #down')
  const buttons = main.querySelectorAll<HTMLElement>('[data-go]')
  let progress = 0
  let displayedProgress = 0
  let target = 0
  let direction = -1
  let reverseDistance = 0
  let secondsSinceInput = 1
  let x = 0,
    y = 0
  let swipePixels = 0
  let nextPageActive = false

  function moveBy(delta: number) {
    if (!delta || 'gate' in main.dataset) return
    target = clamp(target + delta, 0, 1)
    secondsSinceInput = 0
    reverseDistance = Math.sign(delta) === direction ? 0 : reverseDistance + Math.abs(delta)
    if (reverseDistance < REVERSAL_THRESHOLD) return
    direction = -direction
    reverseDistance = 0
  }

  function goToPage(destination: number) {
    if ('gate' in main.dataset) return
    direction = destination ? 1 : -1
    reverseDistance = 0
    target = destination ? Math.max(target, COMMIT_THRESHOLD * 2) : Math.min(target, 1 - COMMIT_THRESHOLD * 2)
    secondsSinceInput = 1
  }

  addEventListener(
    'wheel',
    (event) => {
      if (event.ctrlKey) return
      const pixels = event.deltaMode ? event.deltaY * 32 : event.deltaY
      moveBy(clamp(pixels, -140, 140) / WHEEL_PIXELS)
    },
    { passive: true },
  )
  addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse') return
    x = event.clientX
    y = event.clientY
    const zoomedIn = visualViewport!.scale >= 1.01
    swipePixels = event.isPrimary && !zoomedIn ? main.clientHeight * SWIPE_HEIGHT_RATIO : 0
  })
  addEventListener('pointermove', (event) => {
    if (!swipePixels || !event.isPrimary) return
    const deltaX = event.clientX - x
    const upwardDistance = y - event.clientY
    x = event.clientX
    y = event.clientY
    if (Math.abs(upwardDistance) > Math.abs(deltaX)) moveBy(upwardDistance / swipePixels)
  })
  for (const end of ['pointerup', 'pointercancel'] as const) {
    addEventListener(end, (event) => {
      if (event.isPrimary) swipePixels = 0
    })
  }
  addEventListener('keydown', (event) => {
    const destination = ['ArrowDown', 'PageDown', 'End'].includes(event.key)
      ? 1
      : ['ArrowUp', 'PageUp', 'Home', 'Escape'].includes(event.key)
        ? 0
        : undefined
    if (destination === undefined || event.altKey || event.ctrlKey || event.metaKey) return
    event.preventDefault()
    goToPage(destination)
  })
  for (const button of buttons) button.addEventListener('click', () => goToPage(Number(button.dataset.go)))

  function switchPage() {
    nextPageActive = !nextPageActive
    main.toggleAttribute('data-next-active', nextPageActive)
    for (const element of homeElements) element.inert = nextPageActive
    nextPage.inert = !nextPageActive
    if (document.activeElement?.closest('[inert]')) buttons[+nextPageActive]!.focus({ preventScroll: true })
  }

  function advance(dt: number) {
    const fadeOnly = reducedMotion.matches || 'noWebgl' in main.dataset
    secondsSinceInput += dt
    const descending = direction > 0
    const committed = descending ? target > COMMIT_THRESHOLD : target < 1 - COMMIT_THRESHOLD
    if (!swipePixels && (committed || secondsSinceInput > 0.15)) {
      const finishDownward = committed ? descending : !descending
      const destination = finishDownward ? 1 : 0
      const maxStep = dt * PROGRESS_PER_SECOND
      target = fadeOnly ? destination : target + clamp(destination - target, -maxStep, maxStep)
    }
    progress += (target - progress) * (1 - Math.exp(-dt * 7))
    if (Math.abs(target - progress) < 0.0005) progress = target
    if (nextPageActive !== target > 0.6) switchPage()
    main.toggleAttribute('data-fade-only', fadeOnly)
    const flightProgress = fadeOnly ? 0 : progress
    if (flightProgress !== displayedProgress) {
      displayedProgress = flightProgress
      main.style.setProperty('--dive', flightProgress.toFixed(4))
    }
    return flightProgress
  }
  return {
    advance,
    get arrived() {
      return progress === 1
    },
  }
}
