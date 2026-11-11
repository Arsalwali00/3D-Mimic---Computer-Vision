import { Quaternion, Vector3 } from 'three'
import type { Object3D } from 'three'
import type { ArmRig } from '../tracking/armPose'
import type { TorsoRig } from '../tracking/torsoPose'
import type { HeadRig } from '../tracking/headPose'
import type { LowerBodyRig } from '../tracking/legPose'
import type { HandRig } from '../tracking/handPose'
import type { FaceRig } from '../tracking/faceExpressions'
import { FINGERS } from '../tracking/handPose.ts'

export interface MotionCharacter {
  root: Object3D
  arms: Record<'left' | 'right', ArmRig>
  hands: Record<'left' | 'right', HandRig>
  legs: LowerBodyRig
  torso: TorsoRig
  head: HeadRig
  face: FaceRig
}
export type Vec3 = [number, number, number]
export type Quat = [number, number, number, number]
export interface MotionFrame { timeMs: number; rotations: Quat[]; pelvis: Vec3; face: [number, number, number, number] }
export interface MotionRig {
  id: string
  label: string
  joints: string[]
  capture: (timeMs: number) => MotionFrame
  apply: (a: MotionFrame, b: MotionFrame, alpha: number) => void
  reset: () => void
}

export function createMotionRig(character: MotionCharacter, kind: 'vrm' | 'robot'): MotionRig {
  const nodes: Object3D[] = [], joints: string[] = []
  const add = (name: string, node: Object3D | null) => {
    if (node && !nodes.includes(node)) { nodes.push(node); joints.push(name) }
  }
  add('hips', character.legs.pelvis)
  add('spine', character.torso.spine); add('chest', character.torso.chest); add('shoulders', character.torso.shoulders)
  add('neck', character.head.neck); add('head', character.head.head)
  for (const side of ['left', 'right'] as const) {
    add(`${side}UpperArm`, character.arms[side].upper); add(`${side}LowerArm`, character.arms[side].lower); add(`${side}Hand`, character.hands[side].wrist)
    for (const finger of FINGERS) character.hands[side].fingers[finger]?.forEach((joint, index) => add(`${side}${finger}${index + 1}`, joint.bone))
    add(`${side}UpperLeg`, character.legs[side].upper); add(`${side}LowerLeg`, character.legs[side].lower); add(`${side}Foot`, character.legs[side].foot)
  }
  const rest = nodes.map((node) => ({ position: node.position.clone(), rotation: node.quaternion.clone() }))
  // Identify the normalized skeleton and its scale, independently of object UUIDs
  // and source-file names. A different rig must not silently deform on playback.
  const signature = JSON.stringify([kind, character.root.scale.toArray(), joints, nodes.map((node) => [node.position.toArray(), node.quaternion.toArray(), node.scale.toArray()])])
  let hash = 2166136261
  for (const char of signature) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0
  const faceKeys = ['blinkLeft', 'blinkRight', 'mouthOpen', 'smile'] as const
  return {
    id: `${kind}-${hash.toString(16)}`, label: kind === 'vrm' ? 'VRM character' : 'Procedural robot', joints,
    capture: (timeMs) => ({ timeMs, rotations: nodes.map((node) => node.quaternion.toArray() as Quat), pelvis: character.legs.pelvis.position.toArray() as Vec3, face: faceKeys.map((key) => character.face.weights[key]) as MotionFrame['face'] }),
    apply: (a, b, alpha) => {
      nodes.forEach((node, index) => node.quaternion.fromArray(a.rotations[index]).slerp(new Quaternion().fromArray(b.rotations[index]), alpha))
      character.legs.pelvis.position.fromArray(a.pelvis).lerp(new Vector3().fromArray(b.pelvis), alpha)
      character.root.updateWorldMatrix(true, true)
      faceKeys.forEach((key, index) => { character.face.weights[key] = a.face[index] + (b.face[index] - a.face[index]) * alpha })
      character.face.apply(character.face.weights)
    },
    reset: () => {
      nodes.forEach((node, index) => { node.position.copy(rest[index].position); node.quaternion.copy(rest[index].rotation) })
      character.legs.baseline = null; character.legs.lastSeen = -Infinity; character.legs.targetY = character.legs.homePelvis.y
      character.torso.lastSeen = -Infinity; character.head.lastSeen = -Infinity; character.face.lastSeen = -Infinity
      for (const side of ['left', 'right'] as const) {
        character.arms[side].lastSeen = -Infinity
        const hand = character.hands[side], leg = character.legs[side]
        hand.lastSeen = -Infinity; hand.target = null; hand.forearmTwist.identity()
        leg.lastSeen = -Infinity; leg.pose = null; leg.planted = true; leg.liftSince = null; leg.ankleTarget.copy(leg.homeAnkle)
      }
      faceKeys.forEach((key) => { character.face.weights[key] = 0; character.face.target[key] = 0 })
      character.face.apply(character.face.weights)
      character.root.updateWorldMatrix(true, true)
    },
  }
}
