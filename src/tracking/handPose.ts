import { Matrix4, Object3D, Quaternion, Vector3 } from 'three'
import type { ArmTracking, Landmark } from './armPose'

export const FINGERS = ['thumb', 'index', 'middle', 'ring', 'little'] as const
export type Finger = typeof FINGERS[number]
const START = { thumb: 1, index: 5, middle: 9, ring: 13, little: 17 }
type Tracking = Pick<ArmTracking, 'quality' | 'reason'>
export interface HandPose { rotation: Quaternion; fingers: Record<Finger, Vector3[]> }
export interface HandMeasurement { pose: HandPose | null; tracking: Tracking; landmarks?: readonly Landmark[] }
export interface HandPoseFrame { timestamp: number; left: HandMeasurement; right: HandMeasurement }
interface HandResult {
  landmarks: readonly (readonly Landmark[])[]
  worldLandmarks: readonly (readonly Landmark[])[]
  handedness: readonly (readonly { categoryName: string; score: number }[])[]
}

/** Right-handed palm frame: across knuckles, towards fingers, palm normal. */
export function palmRotation(distal: Vector3, across: Vector3): Quaternion | null {
  if (distal.lengthSq() < 1e-8 || across.lengthSq() < 1e-8) return null
  const y = distal.clone().normalize()
  const x = across.clone().addScaledVector(y, -across.dot(y))
  if (x.length() < across.length() * 0.15) return null
  x.normalize()
  const z = x.clone().cross(y).normalize()
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z))
}

export function missingHands(timestamp: number, reason = 'Show your whole hand with fingers in view'): HandPoseFrame {
  const missing = (): HandMeasurement => ({ pose: null, tracking: { quality: 'missing', reason } })
  return { timestamp, left: missing(), right: missing() }
}

export function readHandPose(result: HandResult, body: readonly Landmark[], timestamp: number): HandPoseFrame {
  const frame = missingHands(timestamp)
  const candidates: { side: 'left' | 'right'; distance: number; measurement: HandMeasurement }[] = []
  for (let hand = 0; hand < result.landmarks.length; hand++) {
    const image = result.landmarks[hand], world = result.worldLandmarks[hand]
    if (image.length !== 21 || world?.length !== 21 || [...image, ...world].some((p) => ![p.x, p.y, p.z].every(Number.isFinite))) continue
    const wrists = (['left', 'right'] as const).flatMap((side) => {
      const wrist = body[side === 'left' ? 15 : 16]
      return wrist && [wrist.x, wrist.y].every(Number.isFinite) && (wrist.visibility ?? 0) >= 0.55
        ? [{ side, distance: Math.hypot(wrist.x - image[0].x, wrist.y - image[0].y) }] : []
    }).sort((a, b) => a.distance - b.distance)
    let side: 'left' | 'right'
    if (wrists.length) {
      // Associate by wrist, never by screen x: hands can cross or swap order.
      if (wrists[0].distance > 0.15 || (wrists[1] && wrists[1].distance - wrists[0].distance < 0.025)) continue
      side = wrists[0].side
    } else {
      const category = result.handedness[hand]?.[0]
      if (!category || category.score < 0.8 || !['Left', 'Right'].includes(category.categoryName)) continue
      side = category.categoryName === 'Left' ? 'left' : 'right'
    }
    const missing = (reason: string): HandMeasurement => ({ pose: null, tracking: { quality: 'missing', reason } })
    if (image.some((p) => p.x < 0 || p.x > 1 || p.y < 0 || p.y > 1)) {
      candidates.push({ side, distance: wrists[0]?.distance ?? 1, measurement: missing('Bring all five fingertips into view') }); continue
    }
    const span = Math.max(Math.max(...image.map((p) => p.x)) - Math.min(...image.map((p) => p.x)), Math.max(...image.map((p) => p.y)) - Math.min(...image.map((p) => p.y)))
    if (span < 0.035) { candidates.push({ side, distance: wrists[0]?.distance ?? 1, measurement: missing('Bring your hand closer to the camera') }); continue }
    const points = world.map((p) => new Vector3(-p.x, -p.y, -p.z))
    const distal = points[9].clone().sub(points[0]), across = points[5].clone().sub(points[17])
    const rotation = palmRotation(distal, across)
    if (!rotation || distal.length() < 0.025 || distal.length() > 0.18 || across.length() < 0.02 || across.length() > 0.16) continue
    const inverse = rotation.clone().invert()
    const fingers = {} as Record<Finger, Vector3[]>
    let valid = true
    for (const finger of FINGERS) {
      fingers[finger] = Array.from({ length: 3 }, (_, segment) => {
        const index = START[finger] + segment
        const direction = points[index + 1].clone().sub(points[index])
        if (direction.length() < 0.002 || direction.length() > 0.12) valid = false
        return direction.normalize().applyQuaternion(inverse)
      })
    }
    if (!valid) continue
    candidates.push({ side, distance: wrists[0]?.distance ?? 1, measurement: { pose: { rotation, fingers }, landmarks: image, tracking: { quality: span >= 0.08 ? 'reliable' : 'limited', reason: span >= 0.08 ? 'Wrist and five fingers tracked' : 'Hand is small · bring it closer for clearer fingers' } } })
  }
  for (const side of ['left', 'right'] as const) {
    const matches = candidates.filter((candidate) => candidate.side === side).sort((a, b) => a.distance - b.distance)
    // Duplicate classifications without a body association are ambiguous.
    if (matches.length > 1 && matches[0].distance === 1) continue
    if (matches[0]) frame[side] = matches[0].measurement
  }
  return frame
}

interface FingerBone { bone: Object3D; axis: Vector3; rest: Quaternion }
export interface HandRig {
  wrist: Object3D
  rest: Quaternion
  restWorld: Quaternion
  palm: Quaternion
  palmLocal: Quaternion
  fingers: Partial<Record<Finger, FingerBone[]>>
  forearmAxis: Vector3
  forearmTwist: Quaternion
  target: HandPose | null
  lastSeen: number
}

export function createHandRig(wrist: Object3D, bones: Partial<Record<Finger, readonly (Object3D | null)[]>>): HandRig {
  wrist.updateWorldMatrix(true, true)
  const position = (bone: Object3D) => bone.getWorldPosition(new Vector3())
  const base = position(wrist)
  const distal = bones.middle?.[0] ? position(bones.middle[0]).sub(base) : wrist.position.clone().applyQuaternion(wrist.parent?.getWorldQuaternion(new Quaternion()) ?? new Quaternion())
  const across = bones.index?.[0] && bones.little?.[0] ? position(bones.index[0]).sub(position(bones.little[0])) : new Vector3(0, 0, 1)
  const palm = palmRotation(distal, across) ?? new Quaternion()
  const restWorld = wrist.getWorldQuaternion(new Quaternion())
  const fingers: HandRig['fingers'] = {}
  for (const finger of FINGERS) {
    const chain = bones[finger]
    if (!chain) continue
    fingers[finger] = []
    for (let index = 0; index < 3; index++) {
      const bone = chain[index]
      if (!bone) break
      const next = chain[index + 1]
      // VRM has no required tip bone; continue the final phalanx's rest axis.
      const axis = next?.parent === bone ? next.position.clone() : index > 0 ? bone.position.clone() : new Vector3(0, -1, 0)
      if (axis.lengthSq() < 1e-10) break
      fingers[finger]!.push({ bone, axis: axis.normalize(), rest: bone.quaternion.clone() })
    }
  }
  return { wrist, rest: wrist.quaternion.clone(), restWorld, palm, palmLocal: restWorld.clone().invert().multiply(palm), fingers, forearmAxis: wrist.position.clone().normalize(), forearmTwist: new Quaternion(), target: null, lastSeen: -Infinity }
}

export function updateHandRig(rig: HandRig, measurement: HandMeasurement | undefined, timestamp: number, now: number, deltaMs: number, smoothingMs: number) {
  if (measurement?.pose && now >= timestamp && now - timestamp <= 300) { rig.target = measurement.pose; rig.lastSeen = timestamp }
  if (now - rig.lastSeen > 450) rig.target = null
  const blend = 1 - Math.exp(-Math.max(0, Math.min(deltaMs, 50)) / Math.max(80, smoothingMs))
  const worldTarget = rig.target?.rotation.clone().multiply(rig.palm.clone().invert()).multiply(rig.restWorld)
  if (rig.wrist.parent && rig.forearmAxis.lengthSq() > 0.9) {
    const forearm = rig.wrist.parent
    const direction = rig.forearmAxis.clone().applyQuaternion(forearm.getWorldQuaternion(new Quaternion()))
    const base = new Quaternion().setFromUnitVectors(rig.forearmAxis, direction)
    let twist = new Quaternion()
    if (worldTarget) {
      const local = base.clone().invert().multiply(worldTarget).multiply(rig.rest.clone().invert())
      const projection = new Vector3(local.x, local.y, local.z).dot(rig.forearmAxis)
      twist.set(rig.forearmAxis.x * projection, rig.forearmAxis.y * projection, rig.forearmAxis.z * projection, local.w)
      if (twist.lengthSq() < 1e-8) twist.identity()
      else twist.normalize()
      const angle = new Quaternion().angleTo(twist), limit = 110 * Math.PI / 180
      if (angle > limit) twist = new Quaternion().slerp(twist, limit / angle)
    }
    rig.forearmTwist.slerp(twist, blend)
    // Pronation rolls the forearm about its own long axis. It preserves the
    // elbow/wrist positions and leaves wrist flexion to the hand joint below.
    const rotation = base.multiply(rig.forearmTwist)
    if (forearm.parent) rotation.premultiply(forearm.parent.getWorldQuaternion(new Quaternion()).invert())
    forearm.quaternion.copy(rotation)
    forearm.updateWorldMatrix(false, true)
  }
  let wrist = rig.rest.clone()
  if (worldTarget) {
    wrist = worldTarget.clone()
    if (rig.wrist.parent) wrist.premultiply(rig.wrist.parent.getWorldQuaternion(new Quaternion()).invert())
    // Bound the local wrist deviation instead of allowing a flipped palm to spin it.
    const angle = rig.rest.angleTo(wrist), limit = Math.PI * 0.7
    if (angle > limit) wrist = rig.rest.clone().slerp(wrist, limit / angle)
  }
  rig.wrist.quaternion.slerp(wrist, blend)
  rig.wrist.updateWorldMatrix(false, true)
  const palmWorld = rig.wrist.getWorldQuaternion(new Quaternion()).multiply(rig.palmLocal)
  for (const finger of FINGERS) {
    for (const [index, joint] of (rig.fingers[finger] ?? []).entries()) {
      let target = joint.rest.clone()
      if (rig.target) {
        const direction = rig.target.fingers[finger][index].clone().applyQuaternion(palmWorld)
        if (joint.bone.parent) direction.applyQuaternion(joint.bone.parent.getWorldQuaternion(new Quaternion()).invert())
        // Solve the shortest swing in the joint's own frame to avoid adding
        // arbitrary finger twist as the arm and palm turn in world space.
        target = new Quaternion().setFromUnitVectors(joint.axis.clone().applyQuaternion(joint.rest), direction).multiply(joint.rest)
        const angle = joint.rest.angleTo(target), limit = (finger === 'thumb' && index === 0 ? 90 : 110) * Math.PI / 180
        if (angle > limit) target = joint.rest.clone().slerp(target, limit / angle)
      }
      joint.bone.quaternion.slerp(target, blend)
      joint.bone.updateWorldMatrix(false, true)
    }
  }
}
