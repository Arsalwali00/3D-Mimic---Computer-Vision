import { Euler, Quaternion, Vector3 } from 'three'
import type { ArmDirections, ArmPoseFrame } from './armPose'
import type { TorsoPose } from './torsoPose'
import { captureLegCalibration } from './legPose.ts'
import type { LegCalibration } from './legPose'

const SIDES = ['left', 'right'] as const
const SEGMENTS = ['upper', 'lower'] as const
export const CALIBRATION_HOLD_MS = 2000
const MIN_SAMPLES = 12
const FRESH_FRAME_MS = 300
const MAX_SAMPLE_GAP_MS = 250
const MIN_OUTWARD_DOT = Math.cos(Math.PI / 6)
const MIN_STRAIGHT_DOT = Math.cos(Math.PI / 9)
const MIN_STILL_DOT = Math.cos(8 * Math.PI / 180)

export interface CalibrationProfile {
  left: { upper: Quaternion; lower: Quaternion }
  right: { upper: Quaternion; lower: Quaternion }
  samples: number
  torso?: TorsoPose
  head?: Quaternion
  legs?: LegCalibration
}

export interface CalibrationFeedback {
  phase: 'waiting' | 'holding' | 'complete'
  progress: number
  message: string
  profile?: CalibrationProfile
}

const waiting = (message: string): CalibrationFeedback => ({ phase: 'waiting', progress: 0, message })

export class CalibrationCapture {
  private samples: ArmPoseFrame[] = []

  reset(message = 'Stretch both arms sideways at shoulder height.'): CalibrationFeedback {
    this.samples = []
    return waiting(message)
  }

  push(frame: ArmPoseFrame | null, now: number): CalibrationFeedback {
    if (!frame || !Number.isFinite(frame.timestamp) || now - frame.timestamp > FRESH_FRAME_MS || frame.timestamp > now) return this.reset('Waiting for fresh camera frames…')
    if (!frame.left || !frame.right || SIDES.some((side) => frame.tracking[side].quality !== 'reliable')) return this.reset('Keep both shoulders, elbows, and wrists clearly visible.')
    const torso = frame.torso?.pose
    if (torso && (Math.abs(torso.pitch) > Math.PI / 12 || Math.abs(torso.roll) > Math.PI / 15 || Math.abs(torso.shoulderTilt) > Math.PI / 18)) return this.reset('Stand upright with level shoulders, then hold your T-pose.')
    const head = frame.head?.tracking.quality === 'reliable' && frame.head.rotation && Math.abs(frame.timestamp - frame.head.timestamp) <= 300 ? frame.head.rotation : null
    if (head) {
      const angles = new Euler().setFromQuaternion(head, 'YXZ')
      if (Math.abs(angles.x) > Math.PI / 9 || Math.abs(angles.y) > Math.PI / 9 || Math.abs(angles.z) > Math.PI / 12) return this.reset('Look straight at the camera with your head level.')
    }
    for (const side of SIDES) {
      const arm = frame[side]!
      const outward = side === 'left' ? -1 : 1
      if (arm.upper.x * outward < MIN_OUTWARD_DOT || arm.lower.x * outward < MIN_OUTWARD_DOT) return this.reset('Face the camera and stretch both arms sideways at shoulder height.')
      if (arm.upper.dot(arm.lower) < MIN_STRAIGHT_DOT) return this.reset('Straighten both elbows to make a T-pose.')
    }
    const last = this.samples.at(-1)
    if (last && frame.timestamp <= last.timestamp) return this.feedback()
    if (last && frame.timestamp - last.timestamp > MAX_SAMPLE_GAP_MS) this.samples = []
    const reference = this.samples[0]
    const torsoMoved = torso && reference?.torso?.pose && (['pitch', 'roll', 'shoulderTilt'] as const).some((key) => Math.abs(torso[key] - reference.torso!.pose![key]) > Math.PI / 30)
    const headMoved = head && reference?.head?.rotation && head.angleTo(reference.head.rotation) > Math.PI / 45
    if (reference && (torsoMoved || headMoved || SIDES.some((side) => SEGMENTS.some((segment) => frame[side]![segment].dot(reference[side]![segment]) < MIN_STILL_DOT)))) {
      this.samples = [frame]
      return { phase: 'holding', progress: 0, message: 'Hold your arms still. Starting the two-second hold again.' }
    }
    this.samples.push(frame)
    const elapsed = frame.timestamp - this.samples[0].timestamp
    if (elapsed >= CALIBRATION_HOLD_MS && this.samples.length >= MIN_SAMPLES) {
      const corrections = (side: 'left' | 'right') => {
        const target = new Vector3(side === 'left' ? -1 : 1, 0, 0)
        const correction = (segment: 'upper' | 'lower') => {
          const average = this.samples.reduce((sum, sample) => sum.add(sample[side]![segment]), new Vector3()).normalize()
          return new Quaternion().setFromUnitVectors(average, target)
        }
        return { upper: correction('upper'), lower: correction('lower') }
      }
      const averageTorso = (key: keyof TorsoPose) => this.samples.reduce((sum, sample) => sum + sample.torso!.pose![key], 0) / this.samples.length
      const torsoBaseline = this.samples.every((sample) => sample.torso?.pose && sample.torso.tracking.quality === 'reliable')
        ? { pitch: averageTorso('pitch'), roll: averageTorso('roll'), shoulderTilt: averageTorso('shoulderTilt') }
        : undefined
      let headBaseline: Quaternion | undefined
      if (this.samples.every((sample) => sample.head?.rotation && sample.head.tracking.quality === 'reliable' && Math.abs(sample.timestamp - sample.head.timestamp) <= 300)) {
        const first = this.samples[0].head!.rotation!
        const sum = { x: 0, y: 0, z: 0, w: 0 }
        for (const sample of this.samples) {
          const q = sample.head!.rotation!
          const sign = q.dot(first) < 0 ? -1 : 1
          sum.x += sign * q.x; sum.y += sign * q.y; sum.z += sign * q.z; sum.w += sign * q.w
        }
        headBaseline = new Quaternion(sum.x, sum.y, sum.z, sum.w).normalize()
      }
      const legs = captureLegCalibration(this.samples.map((sample) => sample.legs))
      return { phase: 'complete', progress: 1, message: 'Calibration ready. Lower your arms and move naturally.', profile: { left: corrections('left'), right: corrections('right'), samples: this.samples.length, torso: torsoBaseline, head: headBaseline, legs } }
    }
    return this.feedback()
  }

  private feedback(): CalibrationFeedback {
    const elapsed = this.samples.length > 1 ? this.samples.at(-1)!.timestamp - this.samples[0].timestamp : 0
    return { phase: 'holding', progress: Math.min(0.99, elapsed / CALIBRATION_HOLD_MS), message: 'Keep your arms straight and hold still for two seconds.' }
  }
}

export function applyCalibration(frame: ArmPoseFrame, profile: CalibrationProfile | null): ArmPoseFrame {
  if (!profile) return frame
  const correct = (side: 'left' | 'right'): ArmDirections | null => {
    const arm = frame[side]
    return arm ? {
      upper: arm.upper.clone().applyQuaternion(profile[side].upper).normalize(),
      lower: arm.lower.clone().applyQuaternion(profile[side].lower).normalize(),
    } : null
  }
  const torso = frame.torso?.pose && profile.torso ? {
    ...frame.torso,
    pose: {
      pitch: frame.torso.pose.pitch - profile.torso.pitch,
      roll: frame.torso.pose.roll - profile.torso.roll,
      shoulderTilt: frame.torso.pose.shoulderTilt - profile.torso.shoulderTilt,
    },
  } : frame.torso
  const head = frame.head?.rotation && profile.head ? { ...frame.head, rotation: profile.head.clone().invert().multiply(frame.head.rotation).normalize() } : frame.head
  const legs = frame.legs && profile.legs ? { ...frame.legs, baseline: profile.legs } : frame.legs
  return { ...frame, left: correct('left'), right: correct('right'), torso, head, legs }
}
