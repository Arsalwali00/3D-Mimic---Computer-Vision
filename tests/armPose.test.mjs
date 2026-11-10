import test from 'node:test'
import assert from 'node:assert/strict'
import { Bone, Group, Vector3 } from 'three'
import { aimBone, applyArmClearance, createArmRig, readArmPose, updateArmRig } from '../src/tracking/armPose.ts'

const near = (actual, expected) => assert.ok(actual.distanceTo(expected) < 1e-5, `${actual.toArray()} != ${expected.toArray()}`)
const down = new Vector3(0, -1, 0)
const facing = (bone) => down.clone().applyQuaternion(bone.getWorldQuaternion(bone.quaternion.clone()))

function fixture() {
  const world = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0 }))
  Object.assign(world[11], { x: 0.3, y: -0.5, z: 0 })
  Object.assign(world[13], { x: 0.55, y: -0.2, z: 0 })
  Object.assign(world[15], { x: 0.55, y: -0.6, z: -0.15 })
  Object.assign(world[12], { x: -0.3, y: -0.5, z: 0 })
  Object.assign(world[14], { x: -0.55, y: -0.2, z: 0 })
  Object.assign(world[16], { x: -0.55, y: -0.6, z: 0 })
  const image = world.map((p) => ({ x: 0.5 + p.x / 2, y: 0.5 + p.y / 2, z: p.z, visibility: 1, presence: 1 }))
  return { world, image }
}

function rig() {
  const parent = new Group()
  const upper = new Bone()
  const lower = new Bone()
  parent.add(upper)
  upper.add(lower)
  lower.position.y = -0.46
  return { parent, ...createArmRig(upper, lower) }
}

test('maps the correct joints into mirrored, Y-up, camera-facing arm directions', () => {
  const { world, image } = fixture()
  const pose = readArmPose(world, image, 100)
  near(pose.left.upper, new Vector3(-0.25, -0.3, 0).normalize())
  near(pose.left.lower, new Vector3(0, 0.4, 0.15).normalize())
  near(pose.right.upper, new Vector3(0.25, -0.3, 0).normalize())
  assert.equal(pose.timestamp, 100)
})

test('an obscured or out-of-frame wrist rejects only its own arm', () => {
  const { world, image } = fixture()
  image[15].visibility = 0.2
  assert.equal(readArmPose(world, image, 0).left, null)
  assert.ok(readArmPose(world, image, 0).right)
  image[15].visibility = 1
  image[15].x = 1.1
  assert.equal(readArmPose(world, image, 0).left, null)
})

test('missing, non-finite, and zero-length landmarks never produce a rotation', () => {
  const empty = readArmPose([], [], 0)
  assert.equal(empty.left, null)
  assert.equal(empty.right, null)
  assert.equal(empty.tracking.left.quality, 'missing')
  const { world, image } = fixture()
  world[15].z = NaN
  assert.equal(readArmPose(world, image, 0).left, null)
  world[15] = { ...world[13] }
  assert.equal(readArmPose(world, image, 0).left, null)
})

test('reports each arm independently as reliable, limited, or missing', () => {
  const { world, image } = fixture()
  image[15].visibility = 0.65
  const limited = readArmPose(world, image, 0)
  assert.equal(limited.tracking.left.quality, 'limited')
  assert.equal(limited.tracking.left.confidence, 0.65)
  assert.ok(limited.left, 'Limited tracking can still drive an arm')
  assert.equal(limited.tracking.right.quality, 'reliable')
  image[15].presence = 0.3
  const missing = readArmPose(world, image, 0)
  assert.equal(missing.tracking.left.quality, 'missing')
  assert.match(missing.tracking.left.reason, /wrist/)
  assert.equal(missing.left, null)
})

test('solves elbow-local rotation under a rotated parent and preserves bone length', () => {
  const arm = rig()
  arm.parent.rotation.set(0.3, -0.2, 0.8)
  const upper = new Vector3(-1, 1, 0.3).normalize()
  const lower = new Vector3(0.2, 1, 0.7).normalize()
  aimBone(arm.upper, upper, 1)
  aimBone(arm.lower, lower, 1)
  near(facing(arm.upper), upper)
  near(facing(arm.lower), lower)
  assert.ok(Math.abs(arm.upper.getWorldPosition(new Vector3()).distanceTo(arm.lower.getWorldPosition(new Vector3())) - 0.46) < 1e-6)
})

test('handles the 180-degree rotation from hanging to raised arms', () => {
  const arm = rig()
  aimBone(arm.upper, new Vector3(0, 1, 0), 1)
  near(facing(arm.upper), new Vector3(0, 1, 0))
})

test('retargets horizontal VRM rest axes without using the robot downward axis', () => {
  const parent = new Group()
  parent.rotation.set(0.2, 0.3, -0.1)
  const upper = new Bone()
  const lower = new Bone()
  parent.add(upper)
  upper.add(lower)
  lower.position.set(0.3, 0, 0)
  const axis = new Vector3(1, 0, 0)
  const arm = createArmRig(upper, lower, axis, axis)
  const pose = { upper: new Vector3(-1, 0, 0), lower: new Vector3(0, 1, 0) }
  updateArmRig(arm, pose, 100, 100, 50, 1)
  near(axis.clone().applyQuaternion(upper.getWorldQuaternion(upper.quaternion.clone())), pose.upper)
  near(axis.clone().applyQuaternion(lower.getWorldQuaternion(lower.quaternion.clone())), pose.lower)
  assert.ok(axis.equals(new Vector3(1, 0, 0)), 'Rig setup must not modify its input rest axis')
})

test('holds a brief dropout, relaxes after timeout, and ignores stale frames', () => {
  const arm = rig()
  const pose = { upper: new Vector3(-1, 0, 0), lower: new Vector3(0, 1, 0) }
  updateArmRig(arm, pose, 100, 100, 50, 1)
  near(facing(arm.upper), pose.upper)
  near(facing(arm.lower), pose.lower)
  updateArmRig(arm, null, 200, 200, 50, 1)
  near(facing(arm.upper), pose.upper)
  updateArmRig(arm, pose, 100, 600, 50, 1)
  near(facing(arm.upper), down)
  near(facing(arm.lower), down)
})

test('upper arm smoothing has the same response across render frame rates', () => {
  const first = rig()
  const second = rig()
  const pose = { upper: new Vector3(-1, 0, 0), lower: down }
  for (let i = 1; i <= 10; i++) updateArmRig(first, pose, i * 16, i * 16, 16, 110)
  for (let i = 1; i <= 20; i++) updateArmRig(second, pose, i * 8, i * 8, 8, 110)
  near(facing(first.upper), facing(second.upper))
})

test('hanging-arm clearance opens both arms symmetrically without changing raw directions', () => {
  const raw = { upper: down.clone(), lower: down.clone() }
  const left = applyArmClearance(raw, -1)
  const right = applyArmClearance(raw, 1)
  const outward = Math.sin(15 * Math.PI / 180)
  assert.ok(Math.abs(left.upper.x + outward) < 1e-6)
  assert.ok(Math.abs(right.upper.x - outward) < 1e-6)
  assert.ok(Math.abs(left.lower.x + outward) < 1e-6)
  assert.ok(Math.abs(right.lower.length() - 1) < 1e-6)
  near(raw.upper, down)
  near(raw.lower, down)
})

test('clearance preserves T-pose, raised arms, reaching, and elbows beneath extended upper arms', () => {
  for (const raw of [
    { upper: new Vector3(-1, 0, 0), lower: new Vector3(-1, 0, 0) },
    { upper: new Vector3(0, 1, 0), lower: new Vector3(0, 1, 0) },
    { upper: new Vector3(0, -0.8, 0.6), lower: new Vector3(0, 0, 1) },
    { upper: new Vector3(-1, 0, 0), lower: down.clone() },
  ]) {
    const result = applyArmClearance(raw, -1)
    near(result.upper, raw.upper)
    near(result.lower, raw.lower)
  }
})

test('clearance fades with depth and preserves the measured depth direction', () => {
  const tilted = new Vector3(0, -Math.sqrt(0.99), 0.1)
  const result = applyArmClearance({ upper: tilted, lower: tilted }, 1)
  assert.ok(result.upper.x > 0 && result.upper.x < Math.sin(15 * Math.PI / 180))
  assert.equal(result.upper.z, tilted.z)
  assert.ok(Math.abs(result.upper.length() - 1) < 1e-6)
})

test('VRM clearance applies to both idle and tracked standing poses after pose loss', () => {
  const arm = rig()
  arm.clearanceSide = -1
  const expected = new Vector3(-Math.sin(Math.PI / 12), -Math.cos(Math.PI / 12), 0)
  updateArmRig(arm, null, -Infinity, 100, 50, 1)
  near(facing(arm.upper), expected)
  near(facing(arm.lower), expected)
  updateArmRig(arm, { upper: down, lower: down }, 200, 200, 50, 1)
  near(facing(arm.upper), expected)
  updateArmRig(arm, null, 200, 1000, 50, 1)
  near(facing(arm.lower), expected)
})
