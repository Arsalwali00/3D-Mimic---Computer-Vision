import { Object3D, Quaternion, Vector3 } from 'three'
import type { TorsoMeasurement } from './torsoPose'
import type { HeadMeasurement } from './headPose'
import type { LowerBodyMeasurement } from './legPose'
import type { HandPoseFrame } from './handPose'
import type { FaceMeasurement } from './faceExpressions'

export interface Landmark {
  x: number
  y: number
  z: number
  visibility?: number
  presence?: number
}

export interface ArmDirections {
  upper: Vector3
  lower: Vector3
}

export interface ArmPoseFrame {
  timestamp: number
  left: ArmDirections | null
  right: ArmDirections | null
  tracking: { left: ArmTracking; right: ArmTracking }
  torso?: TorsoMeasurement
  head?: HeadMeasurement
  legs?: LowerBodyMeasurement
  hands?: HandPoseFrame
  face?: FaceMeasurement
}

export interface ArmTracking {
  quality: 'reliable' | 'limited' | 'missing'
  confidence: number
  reason: string
}

// MediaPipe anatomical joint indices. The scene mirrors the camera preview.
const JOINTS = { left: [11, 13, 15], right: [12, 14, 16] } as const
const DOWN = new Vector3(0, -1, 0)
const MAX_FRAME_AGE_MS = 300
const HOLD_POSE_MS = 450

export function readArmPose(world: readonly Landmark[], image: readonly Landmark[], timestamp: number): ArmPoseFrame {
  function read(side: keyof typeof JOINTS): { pose: ArmDirections | null; tracking: ArmTracking } {
    const indices = JOINTS[side]
    const names = ['shoulder', 'elbow', 'wrist']
    const missing = (reason: string, confidence = 0) => ({ pose: null, tracking: { quality: 'missing' as const, confidence, reason } })
    let confidence = 1
    for (const [offset, index] of indices.entries()) {
      const point = world[index]
      const screen = image[index]
      if (!point || !screen || ![point.x, point.y, point.z, screen.x, screen.y].every(Number.isFinite)) return missing(`Show your ${names[offset]}`)
      const score = Math.min(screen.visibility ?? 0, screen.presence ?? 1)
      confidence = Math.min(confidence, Number.isFinite(score) ? Math.max(0, Math.min(1, score)) : 0)
      if (screen.x < 0 || screen.x > 1 || screen.y < 0 || screen.y > 1) return missing(`Bring your ${names[offset]} into view`)
      if (confidence < 0.55) return missing(`Show your ${names[offset]} clearly`, confidence)
    }
    const [shoulder, elbow, wrist] = indices.map((index) => world[index])
    // Camera x is flipped to match the mirrored preview, y points up in Three.js,
    // and negative MediaPipe depth becomes positive z (towards our scene camera).
    const direction = (a: Landmark, b: Landmark) => new Vector3(a.x - b.x, a.y - b.y, a.z - b.z)
    const upper = direction(shoulder, elbow)
    const lower = direction(elbow, wrist)
    if (![upper.lengthSq(), lower.lengthSq()].every((length) => Number.isFinite(length) && length >= 1e-8)) return missing('Separate your shoulder, elbow, and wrist')
    return {
      pose: { upper: upper.normalize(), lower: lower.normalize() },
      tracking: { quality: confidence >= 0.75 ? 'reliable' : 'limited', confidence, reason: confidence >= 0.75 ? 'Shoulder, elbow & wrist visible' : 'Improve lighting and keep joints visible' },
    }
  }
  const left = read('left')
  const right = read('right')
  return { timestamp, left: left.pose, right: right.pose, tracking: { left: left.tracking, right: right.tracking } }
}

export interface ArmRig {
  upper: Object3D
  lower: Object3D
  upperAxis: Vector3
  lowerAxis: Vector3
  upperTarget: Vector3
  lowerTarget: Vector3
  lastSeen: number
  clearanceSide?: -1 | 1
  clearanceReference?: Object3D
}

export function createArmRig(upper: Object3D, lower: Object3D, upperAxis = DOWN, lowerAxis = DOWN): ArmRig {
  return { upper, lower, upperAxis: upperAxis.clone().normalize(), lowerAxis: lowerAxis.clone().normalize(), upperTarget: DOWN.clone(), lowerTarget: DOWN.clone(), lastSeen: -Infinity }
}

/** Aim a normalized bone's local rest axis in world space, respecting its parent. */
export function aimBone(bone: Object3D, worldDirection: Vector3, blend: number, restAxis = DOWN) {
  const target = new Quaternion().setFromUnitVectors(restAxis, worldDirection)
  if (bone.parent) {
    const parentRotation = bone.parent.getWorldQuaternion(new Quaternion())
    target.premultiply(parentRotation.invert())
  }
  bone.quaternion.slerp(target, blend)
  bone.updateWorldMatrix(false, true)
}

/** Keep nearly hanging arms outside this avatar's shirt, fading out towards a reach. */
export function applyArmClearance(pose: ArmDirections, side: -1 | 1): ArmDirections {
  const maxOutward = Math.sin(15 * Math.PI / 180)
  const clamp = (value: number) => Math.max(0, Math.min(1, value))
  const nearTorso = (direction: Vector3) => {
    if (Math.abs(direction.x) > 0.45) return 0
    return clamp((-direction.y - 0.8) / 0.15) * clamp(1 - Math.abs(direction.z) / 0.2)
  }
  const upperWeight = nearTorso(pose.upper)
  const clear = (direction: Vector3, weight: number) => {
    const result = direction.clone()
    const minimumOutward = maxOutward * weight
    if (weight > 0 && result.x * side < minimumOutward) {
      result.x = side * minimumOutward
      result.y = -Math.sqrt(Math.max(0, 1 - result.x * result.x - result.z * result.z))
    }
    return result
  }
  return {
    upper: clear(pose.upper, upperWeight),
    // A bent forearm below an extended arm is already outside the torso.
    lower: clear(pose.lower, upperWeight * nearTorso(pose.lower)),
  }
}

export function updateArmRig(rig: ArmRig, pose: ArmDirections | null, timestamp: number, now: number, deltaMs: number, smoothingMs: number) {
  if (pose && now >= timestamp && now - timestamp <= MAX_FRAME_AGE_MS) {
    rig.upperTarget.copy(pose.upper)
    rig.lowerTarget.copy(pose.lower)
    rig.lastSeen = timestamp
  }
  if (now - rig.lastSeen > HOLD_POSE_MS) {
    rig.upperTarget.copy(DOWN)
    rig.lowerTarget.copy(DOWN)
  }
  // Time-based interpolation behaves consistently across different render rates.
  const blend = 1 - Math.exp(-Math.max(0, Math.min(deltaMs, 50)) / Math.max(1, smoothingMs))
  let targets = { upper: rig.upperTarget, lower: rig.lowerTarget }
  if (rig.clearanceSide) {
    const bodyRotation = rig.clearanceReference?.getWorldQuaternion(new Quaternion()) ?? new Quaternion()
    const inverse = bodyRotation.clone().invert()
    targets = applyArmClearance({ upper: rig.upperTarget.clone().applyQuaternion(inverse), lower: rig.lowerTarget.clone().applyQuaternion(inverse) }, rig.clearanceSide)
    targets.upper.applyQuaternion(bodyRotation)
    targets.lower.applyQuaternion(bodyRotation)
  }
  aimBone(rig.upper, targets.upper, blend, rig.upperAxis)
  // Use the upper arm's CURRENT rotation, including smoothing, to solve elbow-local rotation.
  aimBone(rig.lower, targets.lower, blend, rig.lowerAxis)
}
