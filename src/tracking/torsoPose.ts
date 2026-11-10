import { Euler, Object3D, Quaternion, Vector3 } from 'three'
import type { ArmTracking, Landmark } from './armPose'

export interface TorsoPose {
  pitch: number
  roll: number
  shoulderTilt: number
}

export interface TorsoMeasurement {
  pose: TorsoPose | null
  tracking: ArmTracking
}

export function readTorsoPose(world: readonly Landmark[], image: readonly Landmark[]): TorsoMeasurement {
  const missing = (reason: string, confidence = 0): TorsoMeasurement => ({ pose: null, tracking: { quality: 'missing', confidence, reason } })
  let confidence = 1
  for (const [index, name] of [[11, 'left shoulder'], [12, 'right shoulder'], [23, 'left hip'], [24, 'right hip']] as const) {
    const point = world[index]
    const screen = image[index]
    if (!point || !screen || ![point.x, point.y, point.z, screen.x, screen.y].every(Number.isFinite)) return missing(`Show your ${name}`)
    const score = Math.min(screen.visibility ?? 0, screen.presence ?? 1)
    confidence = Math.min(confidence, Number.isFinite(score) ? Math.max(0, Math.min(1, score)) : 0)
    if (screen.x < 0 || screen.x > 1 || screen.y < 0 || screen.y > 1) return missing(`Bring your ${name} into view`)
    if (confidence < 0.65) return missing(`Show your ${name} clearly`, confidence)
  }
  const point = (index: number) => new Vector3(-world[index].x, -world[index].y, -world[index].z)
  const leftShoulder = point(11)
  const rightShoulder = point(12)
  const shoulderMidpoint = leftShoulder.clone().add(rightShoulder).multiplyScalar(0.5)
  const leftHip = point(23)
  const rightHip = point(24)
  const hipMidpoint = leftHip.clone().add(rightHip).multiplyScalar(0.5)
  const up = shoulderMidpoint.sub(hipMidpoint)
  const shoulderLine = rightShoulder.clone().sub(leftShoulder)
  if (![up.lengthSq(), shoulderLine.lengthSq()].every(Number.isFinite) || up.length() < 0.12 || up.length() > 1.2 || shoulderLine.length() < 0.1 || leftHip.distanceTo(rightHip) < 0.08) return missing('Keep your shoulders and hips clearly separated')
  up.normalize()
  shoulderLine.normalize()
  if (up.y < 0.35 || shoulderLine.x < 0.35) return missing('Face the camera with your upper body in view')
  const roll = Math.atan2(-up.x, up.y)
  const pitch = Math.atan2(up.z, Math.hypot(up.x, up.y))
  const lean = new Quaternion().setFromEuler(new Euler(pitch, 0, roll, 'ZXY'))
  const localShoulders = shoulderLine.applyQuaternion(lean.invert())
  const shoulderTilt = Math.atan2(localShoulders.y, localShoulders.x)
  return {
    pose: { pitch, roll, shoulderTilt },
    tracking: { quality: confidence >= 0.75 ? 'reliable' : 'limited', confidence, reason: confidence >= 0.75 ? 'Shoulders & hips visible' : 'Keep both hips clearly visible' },
  }
}

export interface TorsoRig {
  spine: Object3D
  chest: Object3D | null
  shoulders: Object3D | null
  target: TorsoPose
  lastSeen: number
}

export function createTorsoRig(spine: Object3D, chest: Object3D | null = null, shoulders: Object3D | null = null): TorsoRig {
  return { spine, chest: chest === spine ? null : chest, shoulders, target: { pitch: 0, roll: 0, shoulderTilt: 0 }, lastSeen: -Infinity }
}

export function updateTorsoRig(rig: TorsoRig, pose: TorsoPose | null, timestamp: number, now: number, deltaMs: number, smoothingMs: number) {
  const radians = (degrees: number) => degrees * Math.PI / 180
  const clamp = (value: number, max: number) => Math.max(-max, Math.min(max, value))
  if (pose && Object.values(pose).every(Number.isFinite) && now >= timestamp && now - timestamp <= 300) {
    rig.target = { pitch: clamp(pose.pitch, radians(35)), roll: clamp(pose.roll, radians(25)), shoulderTilt: clamp(pose.shoulderTilt, radians(15)) }
    rig.lastSeen = timestamp
  }
  if (now - rig.lastSeen > 450) rig.target = { pitch: 0, roll: 0, shoulderTilt: 0 }
  const lean = new Quaternion().setFromEuler(new Euler(rig.target.pitch, 0, rig.target.roll, 'ZXY'))
  const tilt = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), rig.target.shoulderTilt)
  const blend = 1 - Math.exp(-Math.max(0, Math.min(deltaMs, 50)) / Math.max(130, smoothingMs))
  const spineTarget = new Quaternion().slerp(lean, rig.chest ? 0.6 : 1)
  const shoulderNode = rig.shoulders ?? rig.chest ?? rig.spine
  if (shoulderNode === rig.spine) spineTarget.multiply(tilt)
  rig.spine.quaternion.slerp(spineTarget, blend)
  if (rig.chest) {
    const chestTarget = new Quaternion().slerp(lean, 0.4)
    if (shoulderNode === rig.chest) chestTarget.multiply(tilt)
    rig.chest.quaternion.slerp(chestTarget, blend)
  }
  if (shoulderNode !== rig.spine && shoulderNode !== rig.chest) shoulderNode.quaternion.slerp(tilt, blend)
  rig.spine.updateWorldMatrix(true, true)
}
