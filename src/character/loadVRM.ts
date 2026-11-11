import { Box3, Vector3 } from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm'
import type { VRM } from '@pixiv/three-vrm'
import type { VRMHumanBoneName } from '@pixiv/three-vrm'
import { createHandRig, FINGERS } from '../tracking/handPose'
import type { Finger } from '../tracking/handPose'
import type { Object3D } from 'three'
import type { ArmRig } from '../tracking/armPose'
import { createArmRig } from '../tracking/armPose'
import { createTorsoRig } from '../tracking/torsoPose'
import { createHeadRig } from '../tracking/headPose'
import { createLegRig, createLowerBodyRig } from '../tracking/legPose'
import { createVRMFace } from './createVRMFace'

export async function loadVRMCharacter(url = '/models/character.vrm') {
  const loader = new GLTFLoader()
  loader.register((parser) => new VRMLoaderPlugin(parser))
  const gltf = await loader.loadAsync(url)
  const vrm = gltf.userData.vrm as VRM | undefined
  if (!vrm?.humanoid) {
    VRMUtils.deepDispose(gltf.scene)
    throw new Error('The character file does not contain a VRM humanoid.')
  }
  try {
    VRMUtils.rotateVRM0(vrm)
    VRMUtils.combineSkeletons(vrm.scene)
    vrm.scene.updateMatrixWorld(true)
    const bounds = new Box3().setFromObject(vrm.scene)
    const size = bounds.getSize(new Vector3())
    if (!Number.isFinite(size.y) || size.y < 0.01) throw new Error('The character has invalid dimensions.')
    const scale = 2.35 / size.y
    const center = bounds.getCenter(new Vector3())
    vrm.scene.scale.multiplyScalar(scale)
    vrm.scene.position.add(new Vector3(-center.x * scale, -bounds.min.y * scale, -center.z * scale))
    vrm.scene.updateMatrixWorld(true)

    const arm = (side: 'left' | 'right') => {
      const upper = vrm.humanoid.getNormalizedBoneNode(`${side}UpperArm`)
      const lower = vrm.humanoid.getNormalizedBoneNode(`${side}LowerArm`)
      const hand = vrm.humanoid.getNormalizedBoneNode(`${side}Hand`)
      if (!upper || !lower || !hand) throw new Error(`The character is missing ${side} arm bones.`)
      if (lower.parent !== upper || hand.parent !== lower || lower.position.lengthSq() < 1e-8 || hand.position.lengthSq() < 1e-8) throw new Error(`The character has an unsupported ${side} arm hierarchy.`)
      // Normalized VRM joints have identity rest rotations. Their child translations
      // describe the actual rest axes; unlike the prototype these point sideways.
      return createArmRig(upper, lower, lower.position, hand.position)
    }
    const anatomicalArms = [arm('left'), arm('right')]
    anatomicalArms.sort((a, b) => a.upper.getWorldPosition(new Vector3()).x - b.upper.getWorldPosition(new Vector3()).x)
    // Pose-frame sides refer to the mirrored preview. Match the shoulder on that
    // screen side instead of copying the avatar's anatomical left/right labels.
    const arms: { left: ArmRig; right: ArmRig } = { left: anatomicalArms[0], right: anatomicalArms[1] }
    const hand = (side: 'left' | 'right') => {
      const wrist = vrm.humanoid.getNormalizedBoneNode(`${side}Hand`)!
      const bones: Partial<Record<Finger, (Object3D | null)[]>> = {}
      for (const finger of FINGERS) {
        const name = finger === 'little' ? 'Little' : finger[0].toUpperCase() + finger.slice(1)
        const segments = finger === 'thumb' ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal']
        bones[finger] = segments.map((segment) => vrm.humanoid.getNormalizedBoneNode(`${side}${name}${segment}` as VRMHumanBoneName))
      }
      return createHandRig(wrist, bones)
    }
    const handRigs = [hand('left'), hand('right')]
    const hands = { left: handRigs.find((rig) => rig.wrist.parent === arms.left.lower)!, right: handRigs.find((rig) => rig.wrist.parent === arms.right.lower)! }
    const spine = vrm.humanoid.getNormalizedBoneNode('spine')
    const chest = vrm.humanoid.getNormalizedBoneNode('chest')
    const upperChest = vrm.humanoid.getNormalizedBoneNode('upperChest')
    if (!spine) throw new Error('The character is missing its spine bone.')
    const torso = createTorsoRig(spine, chest, upperChest)
    const headNode = vrm.humanoid.getNormalizedBoneNode('head')
    if (!headNode) throw new Error('The character is missing its head bone.')
    const head = createHeadRig(headNode, vrm.humanoid.getNormalizedBoneNode('neck'))
    const pelvis = vrm.humanoid.getNormalizedBoneNode('hips')
    if (!pelvis) throw new Error('The character is missing its hips bone.')
    const leg = (side: 'left' | 'right') => {
      const upper = vrm.humanoid.getNormalizedBoneNode(`${side}UpperLeg`)
      const lower = vrm.humanoid.getNormalizedBoneNode(`${side}LowerLeg`)
      const foot = vrm.humanoid.getNormalizedBoneNode(`${side}Foot`)
      if (!upper || !lower || !foot || lower.parent !== upper || foot.parent !== lower) throw new Error(`The character is missing a supported ${side} leg hierarchy.`)
      return createLegRig(upper, lower, foot)
    }
    const legs = createLowerBodyRig(pelvis, leg('left'), leg('right'))
    // The sample's shoulder pivots sit within its loose shirt. Straight-down arm
    // directions otherwise put the elbows/wrists inside the torso mesh.
    arms.left.clearanceSide = -1
    arms.right.clearanceSide = 1
    for (const arm of Object.values(arms)) {
      arm.clearanceReference = upperChest ?? chest ?? spine
      const localShoulder = arm.clearanceReference.worldToLocal(arm.upper.getWorldPosition(new Vector3()))
      arm.clearanceSide = localShoulder.x < 0 ? -1 : 1
    }
    vrm.scene.traverse((object) => { object.frustumCulled = false })
    return {
      root: vrm.scene,
      arms,
      torso,
      head,
      legs,
      hands,
      face: createVRMFace(vrm.expressionManager),
      vrm,
      update: (seconds: number) => vrm.update(Math.max(0, Math.min(seconds, 0.05))),
    }
  } catch (error) {
    VRMUtils.deepDispose(vrm.scene)
    throw error
  }
}
