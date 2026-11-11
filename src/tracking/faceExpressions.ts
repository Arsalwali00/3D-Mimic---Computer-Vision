import type { Landmark } from './armPose'

export interface FaceWeights { blinkLeft: number; blinkRight: number; mouthOpen: number; smile: number }
export interface FaceMeasurement {
  timestamp: number
  pose: FaceWeights | null
  tracking: { quality: 'reliable' | 'limited' | 'missing'; reason: string }
}
interface Blendshape { categoryName: string; score: number }
const CHANNELS = ['blinkLeft', 'blinkRight', 'mouthOpen', 'smile'] as const
const neutral = (): FaceWeights => ({ blinkLeft: 0, blinkRight: 0, mouthOpen: 0, smile: 0 })
const clamp = (value: number) => Math.max(0, Math.min(1, value))
const ramp = (value: number, floor: number, ceiling: number) => clamp((value - floor) / (ceiling - floor))

export function missingFaceExpressions(timestamp: number, reason = 'Keep your whole face in view'): FaceMeasurement {
  return { timestamp, pose: null, tracking: { quality: 'missing', reason } }
}

export function readFaceExpressions(categories: readonly Blendshape[] | undefined, landmarks: readonly Landmark[], timestamp: number): FaceMeasurement {
  if (!Number.isFinite(timestamp)) return missingFaceExpressions(timestamp)
  const points = [1, 10, 33, 133, 152, 263, 362, 61, 291].map((index) => landmarks[index])
  if (points.some((p) => !p || ![p.x, p.y, p.z].every(Number.isFinite))) return missingFaceExpressions(timestamp)
  if (points.some((p) => p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) return missingFaceExpressions(timestamp, 'Bring your eyes and mouth fully inside the camera view')
  const width = Math.abs(landmarks[33].x - landmarks[263].x)
  if (width < 0.08) return missingFaceExpressions(timestamp, 'Move closer so your eyes and mouth are clearer')
  const required = ['eyeBlinkLeft', 'eyeBlinkRight', 'jawOpen', 'mouthSmileLeft', 'mouthSmileRight'] as const
  const scores = new Map<string, number>()
  for (const category of categories ?? []) {
    if (!(required as readonly string[]).includes(category.categoryName)) continue
    if (!Number.isFinite(category.score) || scores.has(category.categoryName)) return missingFaceExpressions(timestamp, 'Waiting for stable facial expression scores')
    scores.set(category.categoryName, clamp(category.score))
  }
  if (required.some((name) => !scores.has(name))) return missingFaceExpressions(timestamp, 'Waiting for facial expression scores')
  // Scores are expression strengths, not face-detection confidence. A small
  // dead zone reduces idle flicker; the upper range makes natural blinks close.
  const pose = {
    blinkLeft: ramp(scores.get('eyeBlinkLeft')!, 0.08, 0.8),
    blinkRight: ramp(scores.get('eyeBlinkRight')!, 0.08, 0.8),
    mouthOpen: ramp(scores.get('jawOpen')!, 0.04, 0.55),
    smile: ramp((scores.get('mouthSmileLeft')! + scores.get('mouthSmileRight')!) / 2, 0.06, 0.65),
  }
  return { timestamp, pose, tracking: { quality: width >= 0.16 ? 'reliable' : 'limited', reason: width >= 0.16 ? 'Eyes and mouth visible · expressions following' : 'Face is small · move closer for clearer expressions' } }
}

export interface FaceRig {
  weights: FaceWeights
  target: FaceWeights
  lastSeen: number
  apply: (weights: FaceWeights) => void
  support: string
}

export function createFaceRig(apply: FaceRig['apply'], support = 'Blinking, mouth opening, and smiling ready'): FaceRig {
  return { weights: neutral(), target: neutral(), lastSeen: -Infinity, apply, support }
}

export function updateFaceRig(rig: FaceRig, measurement: FaceMeasurement | undefined, now: number, deltaMs: number) {
  const pose = measurement?.pose
  if (pose && CHANNELS.every((name) => Number.isFinite(pose[name])) && Number.isFinite(measurement.timestamp) && now >= measurement.timestamp && now - measurement.timestamp <= 300) {
    rig.target = { blinkLeft: clamp(pose.blinkLeft), blinkRight: clamp(pose.blinkRight), mouthOpen: clamp(pose.mouthOpen), smile: clamp(pose.smile) }
    rig.lastSeen = measurement.timestamp
  }
  // Release quickly on face loss so a blink cannot leave an eye stuck shut.
  if (now - rig.lastSeen > 200) rig.target = neutral()
  for (const channel of CHANNELS) {
    const response = channel.startsWith('blink') ? rig.target[channel] > rig.weights[channel] ? 28 : 55 : channel === 'mouthOpen' ? 80 : 120
    const blend = 1 - Math.exp(-Math.max(0, Math.min(deltaMs, 50)) / response)
    rig.weights[channel] += (rig.target[channel] - rig.weights[channel]) * blend
  }
  rig.apply(rig.weights)
}
