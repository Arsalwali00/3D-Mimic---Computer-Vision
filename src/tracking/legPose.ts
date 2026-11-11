import { Euler, Object3D, Quaternion, Vector3 } from 'three'
import { aimBone } from './armPose.ts'
import type { ArmTracking, Landmark } from './armPose'

const SIDES = ['left', 'right'] as const
const JOINTS = { left: [23, 25, 27, 29, 31], right: [24, 26, 28, 30, 32] } as const
const FORWARD = new Vector3(0, 0, 1)
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export interface LegPose {
  hip: Vector3
  knee: Vector3
  ankle: Vector3
  length: number
  footForward: Vector3 | null
}
export interface LegMeasurement { pose: LegPose | null; tracking: ArmTracking }
export interface LegBaseline { length: number; ankleOffset: Vector3; footForward: Vector3 | null; kneeBend?: number }
export interface LegCalibration { left: LegBaseline; right: LegBaseline }
export interface LowerBodyMeasurement {
  left: LegMeasurement
  right: LegMeasurement
  baseline?: LegCalibration
}

export function readLowerBodyPose(world: readonly Landmark[], image: readonly Landmark[]): LowerBodyMeasurement {
  const read = (side: 'left' | 'right'): LegMeasurement => {
    const indices = JOINTS[side]
    const missing = (reason: string, confidence = 0): LegMeasurement => ({ pose: null, tracking: { quality: 'missing', confidence, reason } })
    const visible = (index: number, threshold: number) => {
      const p = world[index], s = image[index]
      return Boolean(p && s && [p.x, p.y, p.z, s.x, s.y].every(Number.isFinite) && s.x >= 0 && s.x <= 1 && s.y >= 0 && s.y <= 1 && Math.min(s.visibility ?? 0, s.presence ?? 1) >= threshold)
    }
    let confidence = 1
    for (const [offset, index] of indices.slice(0, 3).entries()) {
      if (!visible(index, 0.65)) return missing(`Show your ${['hip', 'knee', 'ankle'][offset]} clearly`)
      confidence = Math.min(confidence, image[index].visibility ?? 0, image[index].presence ?? 1)
    }
    const point = (index: number) => new Vector3(-world[index].x, -world[index].y, -world[index].z)
    const [hip, knee, ankle] = indices.slice(0, 3).map(point)
    const upper = knee.clone().sub(hip), lower = ankle.clone().sub(knee)
    const length = upper.length() + lower.length()
    if (!Number.isFinite(length) || upper.length() < 0.08 || lower.length() < 0.08 || length < 0.35 || length > 1.6 || ankle.y > hip.y - 0.08 * length || knee.y > hip.y + 0.25 * length) return missing('Keep your hip, knee, and ankle clearly separated')
    let footForward: Vector3 | null = null
    if (visible(indices[3], 0.55) && visible(indices[4], 0.55)) {
      const heading = point(indices[4]).sub(point(indices[3]))
      if (heading.length() >= 0.04 && heading.length() < 0.5) footForward = heading.normalize()
    }
    return { pose: { hip, knee, ankle, length, footForward }, tracking: { quality: confidence >= 0.75 ? 'reliable' : 'limited', confidence, reason: footForward ? 'Hip, knee & ankle visible' : 'Leg visible · keeping the foot level' } }
  }
  return { left: read('left'), right: read('right') }
}

export function isStandingLeg(pose: LegPose): boolean {
  const upper = pose.knee.clone().sub(pose.hip).normalize()
  const lower = pose.ankle.clone().sub(pose.knee).normalize()
  // Monocular depth can report a small bend even with visibly straight knees.
  return upper.dot(lower) >= Math.cos(30 * Math.PI / 180) && (pose.hip.y - pose.ankle.y) / pose.length > 0.88
}

export function legKneeBend(pose: LegPose): number {
  const upper = pose.knee.clone().sub(pose.hip).normalize()
  const lower = pose.ankle.clone().sub(pose.knee).normalize()
  return Math.acos(clamp(upper.dot(lower), -1, 1)) * 180 / Math.PI
}

export function captureLegCalibration(samples: readonly (LowerBodyMeasurement | undefined)[]): LegCalibration | undefined {
  if (!samples.length || samples.some((sample) => !sample || SIDES.some((side) => !sample[side].pose || sample[side].tracking.quality !== 'reliable' || !isStandingLeg(sample[side].pose!)))) return undefined
  for (const sample of samples) {
    const left = sample!.left.pose!, right = sample!.right.pose!
    if (Math.abs(left.ankle.y - right.ankle.y) > 0.06 * (left.length + right.length) / 2) return undefined
  }
  const baseline = (side: 'left' | 'right'): LegBaseline | undefined => {
    const poses = samples.map((sample) => sample![side].pose!)
    const length = poses.reduce((sum, pose) => sum + pose.length, 0) / poses.length
    const firstOffset = poses[0].ankle.clone().sub(poses[0].hip)
    if (poses.some((pose) => Math.abs(pose.length - length) > length * 0.1 || pose.ankle.clone().sub(pose.hip).distanceTo(firstOffset) > length * 0.04)) return undefined
    const ankleOffset = poses.reduce((sum, pose) => sum.add(pose.ankle.clone().sub(pose.hip)), new Vector3()).multiplyScalar(1 / poses.length)
    const footForward = poses.every((pose) => pose.footForward) ? poses.reduce((sum, pose) => sum.add(pose.footForward!), new Vector3()).normalize() : null
    const kneeBend = poses.reduce((sum, pose) => sum + legKneeBend(pose), 0) / poses.length
    return { length, ankleOffset, footForward, kneeBend }
  }
  const left = baseline('left'), right = baseline('right')
  return left && right ? { left, right } : undefined
}

export interface LegCalibrationFeedback {
  phase: 'waiting' | 'holding' | 'complete'
  progress: number
  message: string
  baseline?: LegCalibration
}

export class LegCalibrationCapture {
  private samples: { measurement: LowerBodyMeasurement; timestamp: number }[] = []

  reset(message = 'Stand straight with both feet flat and in view.'): LegCalibrationFeedback {
    this.samples = []
    return { phase: 'waiting', progress: 0, message }
  }

  push(measurement: LowerBodyMeasurement | undefined, timestamp: number, now: number): LegCalibrationFeedback {
    if (!measurement || !Number.isFinite(timestamp) || now < timestamp || now - timestamp > 300) return this.reset('Waiting for fresh camera frames…')
    for (const side of SIDES) {
      const leg = measurement[side]
      if (!leg.pose || leg.tracking.quality !== 'reliable') return this.reset(`${side === 'left' ? 'Left' : 'Right'} leg: ${leg.tracking.reason}.`)
      if (!isStandingLeg(leg.pose)) return this.reset('Stand straight with relaxed knees and both feet on the floor.')
    }
    const last = this.samples.at(-1)
    if (last && timestamp <= last.timestamp) return this.feedback()
    if (last && timestamp - last.timestamp > 300) this.samples = []
    const candidate = [...this.samples, { measurement, timestamp }]
    if (!captureLegCalibration(candidate.map((sample) => sample.measurement))) return this.reset('Keep both feet level and hold still. Starting again…')
    this.samples = candidate
    if (timestamp - this.samples[0].timestamp >= 2000 && this.samples.length >= 12) {
      return { phase: 'complete', progress: 1, message: 'Both legs calibrated. Move one leg at a time.', baseline: captureLegCalibration(this.samples.map((sample) => sample.measurement)) }
    }
    return this.feedback()
  }

  private feedback(): LegCalibrationFeedback {
    const elapsed = this.samples.length > 1 ? this.samples.at(-1)!.timestamp - this.samples[0].timestamp : 0
    return { phase: 'holding', progress: Math.min(0.99, elapsed / 2000), message: 'Hold still for two seconds. Your arms can stay down.' }
  }
}

/** Analytic two-bone IK with a stable knee bend plane and a bounded ankle reach. */
export function solveLegIK(hip: Vector3, ankle: Vector3, upperLength: number, lowerLength: number, pole = FORWARD) {
  const direction = ankle.clone().sub(hip)
  const distance = clamp(direction.length(), Math.abs(upperLength - lowerLength) + 1e-6, upperLength + lowerLength)
  if (direction.lengthSq() < 1e-10) direction.set(0, -1, 0)
  direction.normalize()
  const along = (distance * distance + upperLength * upperLength - lowerLength * lowerLength) / (2 * distance)
  const height = Math.sqrt(Math.max(0, upperLength * upperLength - along * along))
  const bend = pole.clone().addScaledVector(direction, -pole.dot(direction))
  if (bend.lengthSq() < 1e-8) bend.copy(FORWARD).addScaledVector(direction, -FORWARD.dot(direction))
  if (bend.lengthSq() < 1e-8) bend.set(1, 0, 0).addScaledVector(direction, -direction.x)
  return { knee: hip.clone().addScaledVector(direction, along).addScaledVector(bend.normalize(), height), ankle: hip.clone().addScaledVector(direction, distance) }
}

export interface LegRig {
  upper: Object3D
  lower: Object3D
  foot: Object3D
  upperAxis: Vector3
  lowerAxis: Vector3
  upperLength: number
  lowerLength: number
  homeAnkle: Vector3
  flatRotation: Quaternion
  ankleTarget: Vector3
  planted: boolean
  pose: LegPose | null
  reliable: boolean
  lastSeen: number
  liftSince: number | null
}
export interface LowerBodyRig {
  pelvis: Object3D
  homePelvis: Vector3
  targetY: number
  lastSeen: number
  baseline: LegCalibration | null
  left: LegRig
  right: LegRig
}

export function createLegRig(upper: Object3D, lower: Object3D, foot: Object3D): LegRig {
  const hipPosition = upper.getWorldPosition(new Vector3()), kneePosition = lower.getWorldPosition(new Vector3()), ankle = foot.getWorldPosition(new Vector3())
  if (![hipPosition.distanceTo(kneePosition), kneePosition.distanceTo(ankle)].every((length) => Number.isFinite(length) && length > 0.02)) throw new Error('The character has invalid leg lengths.')
  return { upper, lower, foot, upperAxis: lower.position.clone().normalize(), lowerAxis: foot.position.clone().normalize(), upperLength: hipPosition.distanceTo(kneePosition), lowerLength: kneePosition.distanceTo(ankle), homeAnkle: ankle.clone(), flatRotation: foot.getWorldQuaternion(new Quaternion()), ankleTarget: ankle.clone(), planted: true, pose: null, reliable: false, lastSeen: -Infinity, liftSince: null }
}

export function createLowerBodyRig(pelvis: Object3D, first: LegRig, second: LegRig): LowerBodyRig {
  const [left, right] = [first, second].sort((a, b) => a.homeAnkle.x - b.homeAnkle.x)
  const homePelvis = pelvis.getWorldPosition(new Vector3())
  return { pelvis, homePelvis, targetY: homePelvis.y, lastSeen: -Infinity, baseline: null, left, right }
}

export function updateLowerBodyRig(rig: LowerBodyRig, measurement: LowerBodyMeasurement | undefined, timestamp: number, now: number, deltaMs: number, smoothingMs: number) {
  const baseline = measurement?.baseline ?? null
  if (baseline !== rig.baseline) {
    rig.baseline = baseline
    rig.lastSeen = -Infinity
    for (const side of SIDES) { rig[side].lastSeen = -Infinity; rig[side].pose = null; rig[side].planted = true; rig[side].liftSince = null }
  }
  const fresh = now >= timestamp && now - timestamp <= 300
  const valid = (side: 'left' | 'right') => Boolean(fresh && baseline && measurement?.[side].pose)
  const bothVisible = valid('left') && valid('right')
  const averageLength = (rig.left.upperLength + rig.left.lowerLength + rig.right.upperLength + rig.right.lowerLength) / 2
  if (bothVisible) {
    const candidates = SIDES.map((side) => {
      const leg = rig[side], source = measurement![side].pose!, start = baseline![side]
      const scale = (leg.upperLength + leg.lowerLength) / start.length
      return rig.homePelvis.y - (source.ankle.y - source.hip.y - start.ankleOffset.y) * scale
    })
    rig.targetY = clamp(Math.max(...candidates), rig.homePelvis.y - averageLength * 0.28, rig.homePelvis.y)
    rig.lastSeen = timestamp
  } else if (now - rig.lastSeen > 450) rig.targetY = rig.homePelvis.y
  const blend = 1 - Math.exp(-Math.max(0, Math.min(deltaMs, 50)) / Math.max(120, smoothingMs))
  const currentPelvis = rig.pelvis.getWorldPosition(new Vector3())
  const desiredPelvis = rig.homePelvis.clone()
  desiredPelvis.y = currentPelvis.y + (rig.targetY - currentPelvis.y) * blend
  rig.pelvis.position.copy(rig.pelvis.parent ? rig.pelvis.parent.worldToLocal(desiredPelvis) : desiredPelvis)
  rig.pelvis.updateWorldMatrix(true, true)

  for (const side of SIDES) {
    const leg = rig[side]
    if (valid(side)) { leg.pose = measurement![side].pose; leg.lastSeen = timestamp; leg.reliable = measurement![side].tracking.quality === 'reliable' }
    const active = baseline && leg.pose && now - leg.lastSeen <= 450
    const length = leg.upperLength + leg.lowerLength
    const goal = leg.homeAnkle.clone()
    let pole = FORWARD.clone(), footRotation = leg.flatRotation.clone()
    if (active) {
      const source = leg.pose!, start = baseline![side]
      const offset = source.ankle.clone().sub(source.hip).sub(start.ankleOffset).multiplyScalar(length / start.length)
      const rise = Math.max(0, rig.targetY - rig.homePelvis.y + offset.y)
      if (leg.planted && bothVisible && leg.reliable && rise > length * 0.025) {
        if (leg.liftSince === null) leg.liftSince = timestamp
        if (timestamp - leg.liftSince >= 120) { leg.planted = false; leg.liftSince = null }
      } else {
        leg.liftSince = null
        if (!leg.planted && rise < length * 0.012) leg.planted = true
      }
      if (!leg.planted) {
        goal.x += clamp(offset.x, -length * 0.25, length * 0.25)
        goal.z += clamp(offset.z, -length * 0.3, length * 0.3)
        goal.y += clamp(rise, 0, length * 0.5)
      }
      const axis = source.ankle.clone().sub(source.hip).normalize()
      const bend = source.knee.clone().sub(source.hip)
      bend.addScaledVector(axis, -bend.dot(axis))
      if (bend.length() > source.length * 0.03 && bend.z > 0) pole.copy(bend.normalize())
    } else { leg.planted = true; leg.liftSince = null }
    leg.ankleTarget.lerp(goal, blend)
    leg.ankleTarget.y = Math.max(leg.homeAnkle.y, leg.ankleTarget.y)
    if (active && !leg.planted && leg.pose!.footForward && baseline![side].footForward) {
      const forward = leg.pose!.footForward!, rest = baseline![side].footForward!
      const wrapped = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
      const lift = clamp((leg.ankleTarget.y - leg.homeAnkle.y) / (length * 0.12), 0, 1)
      const yaw = clamp(wrapped(Math.atan2(forward.x, forward.z) - Math.atan2(rest.x, rest.z)), -Math.PI / 5, Math.PI / 5) * lift
      const pitch = clamp(-Math.asin(clamp(forward.y, -1, 1)) + Math.asin(clamp(rest.y, -1, 1)), -Math.PI / 7.2, Math.PI / 7.2) * lift
      footRotation.premultiply(new Quaternion().setFromEuler(new Euler(pitch, yaw, 0, 'YXZ')))
    }
    const hip = leg.upper.getWorldPosition(new Vector3())
    const solved = solveLegIK(hip, leg.ankleTarget, leg.upperLength, leg.lowerLength, pole)
    aimBone(leg.upper, solved.knee.clone().sub(hip).normalize(), 1, leg.upperAxis)
    aimBone(leg.lower, solved.ankle.clone().sub(solved.knee).normalize(), 1, leg.lowerAxis)
    if (leg.foot.parent) footRotation.premultiply(leg.foot.parent.getWorldQuaternion(new Quaternion()).invert())
    leg.foot.quaternion.copy(footRotation)
    leg.foot.updateWorldMatrix(false, true)
  }
}
