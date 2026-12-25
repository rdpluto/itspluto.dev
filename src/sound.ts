import beat from './assets/beat.json'
import song from './assets/erase-your-social.m4a'
import { createPlayer } from './player'
import { reducedMotion } from './reduced-motion'

const CROSSOVER_HZ = 150
const MAX_PAN = 0.85
const BUTTERWORTH_Q_DB = -3.0103
const SILENCE = 'data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQgAAACAgICAgICAgA=='

function createSpatialAudio(audio: HTMLAudioElement) {
  const context = new AudioContext({ latencyHint: 'playback' })
  const input = new MediaElementAudioSourceNode(context, { mediaElement: audio })
  const panner = new StereoPannerNode(context)
  const gainNode = new GainNode(context)
  const treble = new BiquadFilterNode(context, { type: 'highshelf', frequency: 1800 })
  const headroom = new GainNode(context, { gain: 0.78 })
  const crossover = (type: BiquadFilterType) =>
    new BiquadFilterNode(context, { type, frequency: CROSSOVER_HZ, Q: BUTTERWORTH_Q_DB })
  input.connect(crossover('lowpass')).connect(crossover('lowpass')).connect(headroom)
  input
    .connect(crossover('highpass'))
    .connect(crossover('highpass'))
    .connect(treble)
    .connect(panner)
    .connect(gainNode)
    .connect(headroom)
  headroom.connect(context.destination)

  const glide = (param: AudioParam, value: number) => param.setTargetAtTime(value, context.currentTime, 0.035)
  return {
    context,
    aim(panPosition: number, muffling: number) {
      glide(panner.pan, panPosition * MAX_PAN)
      const evenLoudness = 1 / Math.sqrt(1 + Math.sin((Math.abs(panPosition) * MAX_PAN * Math.PI) / 2))
      glide(gainNode.gain, evenLoudness / (1 + muffling * 0.35))
      glide(treble.gain, -11 * muffling)
    },
  }
}

export function createSound(root: HTMLElement) {
  const audio = Object.assign(new Audio(), { loop: true })
  let spatialAudio: ReturnType<typeof createSpatialAudio> | undefined
  let songDownload: Promise<void> | undefined
  let interrupted = false

  function load() {
    // safari only streams from servers that support range requests, so this downloads the whole song
    songDownload ??= fetch(song, { priority: 'low' })
      .then((response) => (response.ok ? response.blob() : Promise.reject(response)))
      .then(
        (blob) => {
          const resumePlayback = !audio.paused
          audio.src = URL.createObjectURL(blob)
          if (resumePlayback) audio.play().catch(() => {})
        },
        () => {
          songDownload = undefined
          audio.pause()
        },
      )
    return songDownload
  }

  async function unlock() {
    if (!('AudioContext' in window)) return
    spatialAudio ??= createSpatialAudio(audio)
    const { context } = spatialAudio
    // a phone call stops the context, but the song still counts as playing
    context.onstatechange = () => (context.state === 'running' ? resume() : interrupt())
    await context.resume()
  }

  function interrupt() {
    interrupted ||= !audio.paused
    audio.pause()
  }

  function resume() {
    if (interrupted && !document.hidden) start()
  }
  addEventListener('pagehide', interrupt)
  addEventListener('pageshow', resume)
  document.addEventListener('visibilitychange', resume)

  function start() {
    interrupted = false
    // phones only allow sound if both of these are called during the tap itself
    unlock().catch(() => {})
    audio.play().catch(() => {})
    load()
  }

  const player = createPlayer(root, audio, start)
  const sound = {
    load,
    start,
    // safari asks separately for <audio> and web audio, and some browsers never answer
    canAutoplay: () =>
      Promise.race([
        new Audio(SILENCE)
          .play()
          .then(unlock)
          .then(
            () => true,
            () => false,
          ),
        new Promise<boolean>((resolve) => setTimeout(resolve, 3000, false)),
      ]),
    get playing() {
      return !audio.paused && audio.readyState > 2
    },
    beatStrength(kind: keyof typeof beat, decay: number) {
      if (reducedMotion.matches || !sound.playing) return 0
      const audibleTime = audio.currentTime - (spatialAudio?.context.outputLatency || 0)
      const [hitTime, strength] = beat[kind].findLast(([time]) => time! <= audibleTime) ?? [0, 0]
      return strength! * Math.exp((hitTime! - audibleTime) * decay)
    },
    moveTo(panPosition: number, muffling: number) {
      if (!sound.playing) return
      spatialAudio?.aim(panPosition, muffling)
      player.pulse(sound.beatStrength('kick', 5))
    },
  }
  return sound
}
