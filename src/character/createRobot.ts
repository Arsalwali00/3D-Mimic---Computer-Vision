import * as THREE from 'three'
import { createArmRig } from '../tracking/armPose'
import { createTorsoRig } from '../tracking/torsoPose'
import { createHeadRig } from '../tracking/headPose'
import { createLegRig, createLowerBodyRig } from '../tracking/legPose'
import { createHandRig, FINGERS } from '../tracking/handPose'
import type { Finger, HandRig } from '../tracking/handPose'
import { createFaceRig } from '../tracking/faceExpressions'

/** An original, jointed robot built locally from primitives. No character download required. */
export function createRobot() {
  const root = new THREE.Group()
  root.name = 'MimicRobot'
  const mint = new THREE.MeshStandardMaterial({ color: '#a0e2ba', roughness: 0.4 })
  const shell = new THREE.MeshStandardMaterial({ color: '#dce6eb', roughness: 0.45 })
  const joints = new THREE.MeshStandardMaterial({ color: '#3a5266', roughness: 0.65 })
  const visor = new THREE.MeshStandardMaterial({ color: '#172938', roughness: 0.25 })
  const light = new THREE.MeshStandardMaterial({ color: '#9affc9', emissive: '#60c991', emissiveIntensity: 0.8 })

  function mesh(geometry: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D, x: number, y: number, z = 0) {
    const part = new THREE.Mesh(geometry, material)
    part.position.set(x, y, z)
    parent.add(part)
    return part
  }
  mesh(new THREE.CapsuleGeometry(0.25, 0.37, 8, 16), mint, root, 0, 1.43)
  const pelvis = mesh(new THREE.BoxGeometry(0.4, 0.18, 0.27), joints, root, 0, 0.98)
  mesh(new THREE.SphereGeometry(0.085, 16, 12), joints, root, 0, 1.9)
  const headStart = root.children.length
  mesh(new THREE.SphereGeometry(0.23, 24, 16), shell, root, 0, 2.13)
  mesh(new THREE.BoxGeometry(0.32, 0.13, 0.08), visor, root, 0, 2.15, 0.195)
  const eyes = [-0.075, 0.075].map((x) => mesh(new THREE.SphereGeometry(0.026, 12, 8), light, root, x, 2.15, 0.242))
  const mouth = mesh(new THREE.BoxGeometry(0.11, 0.016, 0.02), visor, root, 0, 2.045, 0.218)
  const smileCurve = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-0.07, 2.065, 0.22), new THREE.Vector3(0, 1.995, 0.245), new THREE.Vector3(0.07, 2.065, 0.22))
  const smile = mesh(new THREE.TubeGeometry(smileCurve, 12, 0.009, 6, false), light, root, 0, 0)
  smile.visible = false
  const face = createFaceRig((weights) => {
    eyes[0].scale.y = Math.max(0.06, 1 - weights.blinkLeft)
    eyes[1].scale.y = Math.max(0.06, 1 - weights.blinkRight)
    mouth.scale.y = 1 + weights.mouthOpen * 5
    mouth.visible = weights.smile < 0.3 || weights.mouthOpen > 0.1
    smile.visible = weights.smile >= 0.3 && weights.mouthOpen < 0.3
  })
  const headParts = root.children.slice(headStart)
  mesh(new THREE.SphereGeometry(0.06, 16, 12), shell, root, 0, 1.48, 0.245)

  const upperParts = root.children.filter((part) => part !== pelvis)
  const hips = new THREE.Group()
  hips.position.y = 0.98
  root.add(hips)
  root.updateMatrixWorld(true)
  hips.attach(pelvis)
  function leg(x: number) {
    const upper = new THREE.Bone()
    upper.position.x = x
    hips.add(upper)
    mesh(new THREE.CapsuleGeometry(0.09, 0.25, 6, 12), shell, upper, 0, -0.215)
    const lower = new THREE.Bone()
    lower.position.y = -0.43
    upper.add(lower)
    mesh(new THREE.SphereGeometry(0.095, 12, 8), joints, lower, 0, 0)
    mesh(new THREE.CapsuleGeometry(0.08, 0.27, 6, 12), shell, lower, 0, -0.215)
    const foot = new THREE.Bone()
    foot.position.y = -0.43
    lower.add(foot)
    mesh(new THREE.BoxGeometry(0.22, 0.12, 0.32), joints, foot, 0, -0.06, 0.06)
    return createLegRig(upper, lower, foot)
  }
  const leftLeg = leg(-0.14), rightLeg = leg(0.14)

  const hands = {} as Record<'left' | 'right', HandRig>
  function arm(side: 'left' | 'right', x: number) {
    const upper = new THREE.Bone()
    upper.name = `${side}UpperArm`
    upper.position.set(x, 1.73, 0)
    root.add(upper)
    mesh(new THREE.SphereGeometry(0.1, 16, 12), joints, upper, 0, 0)
    mesh(new THREE.CapsuleGeometry(0.07, 0.32, 6, 12), shell, upper, 0, -0.23)

    const lower = new THREE.Bone()
    lower.name = `${side}LowerArm`
    lower.position.y = -0.46
    upper.add(lower)
    mesh(new THREE.SphereGeometry(0.08, 16, 12), joints, lower, 0, 0)
    mesh(new THREE.CapsuleGeometry(0.06, 0.31, 6, 12), mint, lower, 0, -0.215)
    mesh(new THREE.SphereGeometry(0.065, 12, 8), joints, lower, 0, -0.43)
    const wrist = new THREE.Bone()
    wrist.position.y = -0.43
    lower.add(wrist)
    mesh(new THREE.BoxGeometry(0.12, 0.1, 0.045), shell, wrist, 0, -0.045)
    const bones = {} as Record<Finger, THREE.Bone[]>
    const sign = side === 'left' ? 1 : -1
    for (const [index, finger] of FINGERS.entries()) {
      bones[finger] = []
      let parent: THREE.Object3D = wrist
      const length = finger === 'thumb' ? 0.035 : finger === 'little' ? 0.025 : 0.032
      for (let segment = 0; segment < 3; segment++) {
        const bone = new THREE.Bone()
        bone.name = `${side}${finger}${segment}`
        bone.position.set(segment === 0 ? sign * (finger === 'thumb' ? 0.065 : 0.045 - (index - 1) * 0.03) : 0, segment === 0 ? finger === 'thumb' ? -0.025 : -0.09 : -length, 0)
        parent.add(bone)
        mesh(new THREE.CapsuleGeometry(0.009, length - 0.018, 3, 6), shell, bone, 0, -length / 2)
        bones[finger].push(bone)
        parent = bone
      }
    }
    hands[side] = createHandRig(wrist, bones)
    return createArmRig(upper, lower)
  }

  // Body sides match the mirrored preview, viewed from the front.
  const arms = { left: arm('left', -0.38), right: arm('right', 0.38) }
  const spine = new THREE.Group()
  hips.add(spine)
  const chest = new THREE.Group()
  chest.position.y = 0.45
  spine.add(chest)
  const shoulders = new THREE.Group()
  shoulders.position.y = 0.3
  chest.add(shoulders)
  root.updateMatrixWorld(true)
  upperParts.forEach((part) => chest.attach(part))
  shoulders.attach(arms.left.upper)
  shoulders.attach(arms.right.upper)
  const neck = new THREE.Group()
  neck.position.y = 0.47
  chest.add(neck)
  const head = new THREE.Group()
  head.position.y = 0.12
  neck.add(head)
  root.updateMatrixWorld(true)
  headParts.forEach((part) => head.attach(part))
  return { root, arms, hands, face, torso: createTorsoRig(spine, chest, shoulders), head: createHeadRig(head, neck), legs: createLowerBodyRig(hips, leftLeg, rightLeg) }
}
