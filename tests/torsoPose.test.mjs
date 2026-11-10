import test from 'node:test'
import assert from 'node:assert/strict'
import { Bone, Euler, Group, Quaternion, Vector3 } from 'three'
import { createTorsoRig, readTorsoPose, updateTorsoRig } from '../src/tracking/torsoPose.ts'
import { createArmRig, readArmPose, updateArmRig } from '../src/tracking/armPose.ts'

const rad = (value) => value * Math.PI / 180
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-5, `${actual} != ${expected}`)
function landmarks(pitch = 0, roll = 0, tilt = 0) {
  const lean = new Quaternion().setFromEuler(new Euler(pitch, 0, roll, 'ZXY'))
  const axis = new Vector3(1, 0, 0).applyAxisAngle(new Vector3(0,0,1), tilt).applyQuaternion(lean)
  const center = new Vector3(0, 0.5, 0).applyQuaternion(lean)
  const world = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, visibility: 0.95, presence: 0.95 }))
  const assign = (index, position) => { Object.assign(world[index], { x: -position.x, y: -position.y, z: -position.z }) }
  assign(11, center.clone().addScaledVector(axis, -0.22))
  assign(12, center.clone().addScaledVector(axis, 0.22))
  assign(23, new Vector3(-0.14, 0, 0))
  assign(24, new Vector3(0.14, 0, 0))
  for (const [shoulder, elbow, wrist] of [[11,13,15],[12,14,16]]) {
    Object.assign(world[elbow], world[shoulder], { y: world[shoulder].y + 0.2 })
    Object.assign(world[wrist], world[shoulder], { y: world[shoulder].y + 0.4 })
  }
  const image = world.map((point) => ({ ...point, x: 0.5 + point.x * 0.6, y: 0.75 + point.y * 0.7 }))
  return { world, image }
}
function rig() {
  const root = new Group()
  const spine = new Group()
  const chest = new Group()
  const shoulders = new Group()
  root.add(spine); spine.add(chest); chest.add(shoulders)
  chest.position.y = 0.2
  shoulders.position.y = 0.2
  const foot = new Group(); foot.position.set(0.1,-0.5,0); root.add(foot)
  return { root, foot, ...createTorsoRig(spine,chest,shoulders) }
}
function settle(body, pose, start = 0) {
  for (let i=0; i<150; i++) updateTorsoRig(body, pose, start+i*16, start+i*16, 16, 130)
}

test('upright shoulders and hips give a neutral torso with reliable tracking', () => {
  const {world,image} = landmarks()
  const result = readTorsoPose(world,image)
  near(result.pose.pitch,0); near(result.pose.roll,0); near(result.pose.shoulderTilt,0)
  assert.equal(result.tracking.quality,'reliable')
})

test('mirrored lateral lean and forward/backward pitch keep their signs', () => {
  for (const [pitch,roll] of [[0,rad(20)],[0,rad(-20)],[rad(25),0],[rad(-25),0],[rad(15),rad(-12)]]) {
    const {world,image}=landmarks(pitch,roll)
    const result=readTorsoPose(world,image)
    near(result.pose.pitch,pitch); near(result.pose.roll,roll); near(result.pose.shoulderTilt,0)
  }
})

test('shoulder tilt is measured after removing torso lean', () => {
  const {world,image}=landmarks(rad(15),rad(12),rad(-8))
  const result=readTorsoPose(world,image)
  near(result.pose.shoulderTilt,rad(-8))
})

test('hidden or out-of-frame hips disable only the torso, preserving arm tracking', () => {
  const {world,image}=landmarks()
  image[23].visibility=0.2
  assert.equal(readTorsoPose(world,image).pose,null)
  assert.match(readTorsoPose(world,image).tracking.reason,/hip/)
  const arms=readArmPose(world,image,0)
  assert.ok(arms.left); assert.ok(arms.right)
  image[23].visibility=1; image[24].y=1.1
  assert.equal(readTorsoPose(world,image).pose,null)
})

test('missing, non-finite, collapsed, or flipped torso landmarks are rejected', () => {
  assert.equal(readTorsoPose([],[]).pose,null)
  const {world,image}=landmarks()
  world[23].z=NaN
  assert.equal(readTorsoPose(world,image).pose,null)
  world[23]={...world[24]}
  assert.equal(readTorsoPose(world,image).pose,null)
  const other=landmarks()
  ;[other.world[11],other.world[12]]=[other.world[12],other.world[11]]
  assert.equal(readTorsoPose(other.world,other.image).pose,null)
})

test('visibility between 0.65 and 0.75 is limited but can drive torso movement', () => {
  const {world,image}=landmarks()
  image[24].visibility=0.7
  const result=readTorsoPose(world,image)
  assert.equal(result.tracking.quality,'limited')
  assert.ok(result.pose)
})

test('lean is distributed through spine and chest, with independent upper-chest tilt and fixed feet', () => {
  const body=rig()
  const pose={pitch:rad(25),roll:rad(18),shoulderTilt:rad(-10)}
  const foot=body.foot.getWorldPosition(new Vector3())
  settle(body,pose)
  const expected=new Quaternion().setFromEuler(new Euler(pose.pitch,0,pose.roll,'ZXY')).multiply(new Quaternion().setFromAxisAngle(new Vector3(0,0,1),pose.shoulderTilt))
  assert.ok(body.shoulders.getWorldQuaternion(new Quaternion()).angleTo(expected)<1e-4)
  assert.ok(body.foot.getWorldPosition(new Vector3()).distanceTo(foot)<1e-8)
})

test('torso angles are bounded and stale/invalid tracking returns smoothly to upright', () => {
  const body=rig()
  settle(body,{pitch:rad(80),roll:rad(80),shoulderTilt:rad(80)})
  near(body.target.pitch,rad(35)); near(body.target.roll,rad(25)); near(body.target.shoulderTilt,rad(15))
  updateTorsoRig(body,{pitch:NaN,roll:0,shoulderTilt:0},3000,3000,16,130)
  assert.equal(body.target.pitch,0)
  for(let i=0;i<150;i++) updateTorsoRig(body,null,0,4000+i*16,16,130)
  assert.ok(body.shoulders.getWorldQuaternion(new Quaternion()).angleTo(new Quaternion())<1e-4)
})

test('arm aiming and shirt clearance use the moving torso frame without rotating raw targets', () => {
  const body=rig()
  settle(body,{pitch:rad(15),roll:rad(20),shoulderTilt:rad(5)})
  const upper=new Bone(); const lower=new Bone()
  body.shoulders.add(upper); upper.add(lower); lower.position.y=-0.3
  const arm=createArmRig(upper,lower)
  arm.clearanceReference=body.shoulders; arm.clearanceSide=-1
  const bodyRotation=body.shoulders.getWorldQuaternion(new Quaternion())
  const measured=new Vector3(0,-1,0).applyQuaternion(bodyRotation)
  updateArmRig(arm,{upper:measured,lower:measured},5000,5000,50,1)
  const expected=new Vector3(-Math.sin(rad(15)),-Math.cos(rad(15)),0).applyQuaternion(bodyRotation)
  const actual=new Vector3(0,-1,0).applyQuaternion(upper.getWorldQuaternion(new Quaternion()))
  assert.ok(actual.distanceTo(expected)<1e-5)
  assert.ok(measured.distanceTo(new Vector3(0,-1,0).applyQuaternion(bodyRotation))<1e-8)
})
