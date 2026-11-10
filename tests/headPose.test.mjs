import test from 'node:test'
import assert from 'node:assert/strict'
import { Euler, Group, Matrix4, Quaternion, Vector3 } from 'three'
import { createHeadRig, missingHead, readHeadPose, updateHeadRig } from '../src/tracking/headPose.ts'

const rad=value=>value*Math.PI/180
function face() {
  const landmarks=Array.from({length:478},()=>({x:0.5,y:0.5,z:0}))
  Object.assign(landmarks[10],{x:0.5,y:0.3})
  Object.assign(landmarks[152],{x:0.5,y:0.72})
  Object.assign(landmarks[33],{x:0.38,y:0.43})
  Object.assign(landmarks[263],{x:0.62,y:0.43})
  return landmarks
}
function matrix(rotation=new Quaternion(),scale=new Vector3(1,1,1)) {
  return {rows:4,columns:4,data:new Matrix4().compose(new Vector3(3,2,-50),rotation,scale).toArray()}
}
function rig(neckPresent=true) {
  const body=new Group(), neck=new Group(), head=new Group()
  if(neckPresent) {body.add(neck);neck.add(head)} else body.add(head)
  return {body,...createHeadRig(head,neckPresent?neck:null)}
}
function settle(head,rotation,start=0) {
  for(let i=0;i<150;i++) updateHeadRig(head,{timestamp:start+i*16,rotation,tracking:{quality:'reliable',reason:'Visible'}},start+i*16,16,80)
}

test('face matrix translation and uniform scale do not change neutral head orientation',()=>{
  const result=readHeadPose(matrix(new Quaternion(),new Vector3(1.7,1.7,1.7)),face(),100)
  assert.equal(result.tracking.quality,'reliable')
  assert.ok(result.rotation.angleTo(new Quaternion())<1e-6)
})

test('mirroring reverses yaw and roll while preserving nod direction',()=>{
  for(const input of [new Euler(rad(15),0,0,'YXZ'),new Euler(0,rad(25),0,'YXZ'),new Euler(0,0,rad(15),'YXZ'),new Euler(rad(12),rad(-25),rad(10),'YXZ')]) {
    const q=new Quaternion().setFromEuler(input)
    const expected=new Quaternion(q.x,-q.y,-q.z,q.w)
    const result=readHeadPose(matrix(q),face(),0)
    assert.ok(result.rotation.angleTo(expected)<1e-6)
  }
})

test('malformed, singular, sheared, reflected, and non-finite matrices are rejected',()=>{
  for(const value of [undefined,{rows:3,columns:3,data:[]},matrix(new Quaternion(),new Vector3(0,0,0)),matrix(new Quaternion(),new Vector3(-1,1,1)),matrix(new Quaternion(),new Vector3(2,1,1))]) assert.equal(readHeadPose(value,face(),0).rotation,null)
  const bad=matrix();bad.data[3]=0.1
  assert.equal(readHeadPose(bad,face(),0).rotation,null)
  bad.data[3]=0;bad.data[0]=NaN
  assert.equal(readHeadPose(bad,face(),0).rotation,null)
})

test('framing rejects clipped or tiny faces and reports small faces without inventing confidence',()=>{
  const points=face();points[10].y=-0.1
  assert.equal(readHeadPose(matrix(),points,0).rotation,null)
  for(const point of points) {point.y=0.5;point.x=0.5+(point.x-0.5)*0.25}
  const limited=readHeadPose(matrix(),points,0)
  assert.equal(limited.tracking.quality,'limited')
  assert.equal('confidence' in limited.tracking,false)
  for(const point of points) point.x=0.5
  assert.equal(readHeadPose(matrix(),points,0).rotation,null)
  assert.equal(readHeadPose(matrix(),[],0).rotation,null)
})

test('extreme rotations are rejected instead of flipping the head',()=>{
  const turned=new Quaternion().setFromEuler(new Euler(0,rad(89),0,'YXZ'))
  assert.equal(readHeadPose(matrix(turned),face(),0).rotation,null)
})

test('independent head orientation compensates a leaning torso and splits across neck/head',()=>{
  const head=rig()
  head.body.quaternion.setFromEuler(new Euler(0.2,0,-0.15,'ZXY'))
  const target=new Quaternion().setFromEuler(new Euler(0.1,0.25,0.05,'YXZ'))
  settle(head,target)
  assert.ok(head.head.getWorldQuaternion(new Quaternion()).angleTo(target)<1e-5)
  assert.ok(head.neck.quaternion.angleTo(new Quaternion())>0.01)
  assert.ok(head.head.quaternion.angleTo(new Quaternion())>0.01)
})

test('a character without a neck node still tracks the head',()=>{
  const head=rig(false)
  const target=new Quaternion().setFromEuler(new Euler(0.1,-0.2,0.1,'YXZ'))
  settle(head,target)
  assert.ok(head.head.getWorldQuaternion(new Quaternion()).angleTo(target)<1e-5)
})

test('head movement is clamped to safe ranges relative to the current torso',()=>{
  const head=rig()
  const target=new Quaternion().setFromEuler(new Euler(rad(60),rad(80),rad(50),'YXZ'))
  settle(head,target)
  const actual=new Euler().setFromQuaternion(head.head.getWorldQuaternion(new Quaternion()),'YXZ')
  assert.ok(Math.abs(actual.x-rad(35))<1e-5)
  assert.ok(Math.abs(actual.y-rad(60))<1e-5)
  assert.ok(Math.abs(actual.z-rad(30))<1e-5)
})

test('face loss holds briefly, ignores stale data, then relaxes relative to the leaning body',()=>{
  const head=rig()
  head.body.rotation.z=0.2
  const target=new Quaternion().setFromEuler(new Euler(0.1,0.3,0,'YXZ'))
  settle(head,target)
  const last=149*16
  updateHeadRig(head,missingHead(last+100),last+100,16,80)
  assert.ok(head.head.getWorldQuaternion(new Quaternion()).angleTo(target)<1e-5)
  for(let i=0;i<180;i++) updateHeadRig(head,{timestamp:0,rotation:target,tracking:{quality:'reliable',reason:'Visible'}},last+500+i*16,16,80)
  assert.ok(head.head.quaternion.angleTo(new Quaternion())<1e-5)
  assert.ok(head.neck.quaternion.angleTo(new Quaternion())<1e-5)
  assert.ok(head.head.getWorldQuaternion(new Quaternion()).angleTo(head.body.quaternion)<1e-5)
})
