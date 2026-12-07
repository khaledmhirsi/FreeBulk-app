import type { AudioPlayer } from 'expo-audio'

/** One player for the app's life, made on the first ding. */
let ready: Promise<AudioPlayer> | null = null
/** Set once loading or playing fails: the ding stays off from then on. */
let failed = false

/**
 * expo-audio is loaded on the first ding, not with this file: a JS bundle on a build without its
 * native module must still open Food. Silent with the ring switch off, mixed under any music playing.
 */
async function load(): Promise<AudioPlayer> {
  const audio = await import('expo-audio')
  await audio.setAudioModeAsync({ playsInSilentMode: false, interruptionMode: 'mixWithOthers' })
  const p = audio.createAudioPlayer(require('../../../assets/sounds/ding.wav'))
  p.volume = 0.5
  return p
}

/** "+ Glass"'s soft ding. Fire-and-forget: the glass is already logged, so any failure is swallowed. */
export function playDing(): void {
  if (failed) return
  ready ??= load()
  void ready
    .then(async (p) => {
      // From the start each time, so a quick second tap dings again.
      await p.seekTo(0).catch(() => undefined)
      p.play()
    })
    .catch(() => {
      failed = true
    })
}
