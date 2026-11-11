import test from 'node:test'
import assert from 'node:assert/strict'
import { Bone, Euler, Group, Quaternion, Vector3 } from 'three'
import { createHandRig, FINGERS, missingHands, palmRotation, readHandPose, updateHandRig } from '../src/tracking/handPose.ts'

function sample({ side='left', curl=false, rotation=new Quaternion(), wristX=.7 }={}) {
  const points=Array.from({length:21},()=>new Vector3())
  const starts={thumb:1,index:5,middle:9,ring:13,little:17}
  for(const [i,finger] of FINGERS.entries()) {
    const start=starts[finger]
    points[start].set([.055,.03,0,-.02,-.04][i],finger==='thumb'?.025:.075,0)
    for(let segment=0;segment<3;segment++) {
      const angle=curl?(segment+1)*Math.PI/4:0
      points[start+segment+1].copy(points[start+segment]).add(new Vector3(0,.027*Math.cos(angle),.027*Math.sin(angle)))
    }
  }
  points.forEach(p=>p.applyQuaternion(rotation))
  const image=points.map(p=>({x:wristX-p.x,y:.55-p.y,z:-p.z}))
  return {landmarks:[image],worldLandmarks:[points.map(p=>({x:-p.x,y:-p.y,z:-p.z}))],handedness:[[{categoryName:side==='left'?'Left':'Right',score:.99}]]}
}
function rig() {
  const root=new Group(),parent=new Bone(),wrist=new Bone()
  root.add(parent);parent.add(wrist);wrist.position.y=.2
  const bones={}
  for(const [index,finger] of FINGERS.entries()) {
    bones[finger]=[]
    let previous=wrist
    for(let segment=0;segment<3;segment++) {
      const bone=new Bone()
      bone.position.set(segment===0?[.055,.03,0,-.02,-.04][index]:0,segment===0?finger==='thumb'?.025:.075:.027,0)
      previous.add(bone);bones[finger].push(bone);previous=bone
    }
  }
  return {root,parent,...createHandRig(wrist,bones)}
}
function settle(hand,measurement,start=0,count=160) {
  for(let i=0;i<count;i++) updateHandRig(hand,measurement,start+i*16,start+i*16,16,100)
}
const direction=bone=>new Vector3(0,1,0).applyQuaternion(bone.getWorldQuaternion(new Quaternion()))

test('reads 21 mirrored hand landmarks and five independent finger chains without fake tracking confidence',()=>{
  const frame=readHandPose(sample(),[],10)
  assert.ok(frame.left.pose)
  assert.equal(frame.right.pose,null)
  assert.equal(frame.left.tracking.quality,'reliable')
  assert.equal(frame.left.tracking.confidence,undefined)
  for(const finger of FINGERS) assert.equal(frame.left.pose.fingers[finger].length,3)
  assert.ok(frame.left.pose.fingers.index[0].distanceTo(new Vector3(0,1,0))<1e-6)
})

test('body wrist association preserves sides across crossing hands, reversed detector order, and wrong classifications',()=>{
  const left=sample({wristX:.25}),right=sample({side:'right',wristX:.75})
  const body=Array.from({length:33},()=>({x:0,y:0,z:0,visibility:0}))
  body[15]={x:.25,y:.55,z:0,visibility:.99};body[16]={x:.75,y:.55,z:0,visibility:.99}
  const result={landmarks:[right.landmarks[0],left.landmarks[0]],worldLandmarks:[right.worldLandmarks[0],left.worldLandmarks[0]],handedness:[[{categoryName:'Left',score:.99}],[{categoryName:'Right',score:.99}]]}
  const frame=readHandPose(result,body,0)
  assert.equal(frame.left.landmarks[0].x,.25)
  assert.equal(frame.right.landmarks[0].x,.75)
  body[16].x=.26
  assert.equal(readHandPose(left,body,0).left.pose,null)
})

test('rejects malformed, collapsed, clipped, ambiguous, and distant hands independently',()=>{
  for(const change of [r=>r.worldLandmarks[0].pop(),r=>r.worldLandmarks[0][7].x=NaN,r=>r.worldLandmarks[0].forEach(p=>Object.assign(p,{x:0,y:0,z:0})),r=>r.landmarks[0][8].x=1.1,r=>r.landmarks[0].forEach(p=>{p.x=.5+(p.x-.7)*.1;p.y=.5+(p.y-.55)*.1}),r=>r.handedness[0][0].score=.6]) {
    const result=sample();change(result)
    assert.equal(readHandPose(result,[],0).left.pose,null)
  }
  const duplicate=sample();duplicate.landmarks.push(duplicate.landmarks[0]);duplicate.worldLandmarks.push(duplicate.worldLandmarks[0]);duplicate.handedness.push(duplicate.handedness[0])
  assert.equal(readHandPose(duplicate,[],0).left.pose,null)
  assert.equal(palmRotation(new Vector3(0,1,0),new Vector3(0,2,0)),null)
  const small=sample();small.landmarks[0].forEach(p=>{p.x=.7+(p.x-.7)*.4;p.y=.55+(p.y-.55)*.4})
  assert.equal(readHandPose(small,[],0).left.tracking.quality,'limited')
  assert.ok(readHandPose(small,[],0).left.pose)
})

test('palm rotation is invariant to world translation and finger curl stays relative to the palm',()=>{
  const angle=new Quaternion().setFromEuler(new Euler(.3,.4,.5))
  const neutral=readHandPose(sample({curl:true}),[],0).left.pose
  const moved=sample({curl:true,rotation:angle})
  moved.worldLandmarks[0].forEach(p=>{p.x+=3;p.y+=2;p.z-=1})
  const pose=readHandPose(moved,[],0).left.pose
  assert.ok(pose.rotation.angleTo(angle)<1e-6)
  for(const finger of FINGERS) for(let i=0;i<3;i++) assert.ok(neutral.fingers[finger][i].distanceTo(pose.fingers[finger][i])<1e-6)
})

test('wrist follows palm under a rotating forearm and every finger opens and curls without changing bone lengths',()=>{
  const hand=rig(),palm=new Quaternion().setFromEuler(new Euler(.2,-.3,.4))
  hand.parent.quaternion.setFromEuler(new Euler(.2,.1,-.4))
  const open=readHandPose(sample({rotation:palm}),[],0).left
  settle(hand,open)
  assert.ok(hand.wrist.getWorldQuaternion(new Quaternion()).angleTo(palm)<1e-5)
  const lengths=Object.values(hand.fingers).flat().map(joint=>joint.bone.position.length())
  const closed=readHandPose(sample({curl:true,rotation:palm}),[],0).left
  settle(hand,closed,3000)
  for(const finger of FINGERS) {
    for(const [index,joint] of hand.fingers[finger].entries()) {
      const expected=closed.pose.fingers[finger][index].clone().applyQuaternion(palm)
      assert.ok(direction(joint.bone).distanceTo(expected)<1e-5)
    }
  }
  assert.deepEqual(Object.values(hand.fingers).flat().map(joint=>joint.bone.position.length()),lengths)
  settle(hand,open,6000)
  assert.ok(direction(hand.fingers.index[2].bone).distanceTo(new Vector3(0,1,0).applyQuaternion(palm))<1e-5)
})

test('missing or stale hand input holds briefly then relaxes wrist and fingers independently',()=>{
  const hand=rig(),other=rig(),closed=readHandPose(sample({curl:true,rotation:new Quaternion().setFromAxisAngle(new Vector3(0,0,1),.5)}),[],0).left
  settle(hand,closed)
  updateHandRig(hand,undefined,2600,2600,16,100)
  assert.ok(hand.target)
  for(let now=3000;now<6000;now+=16) updateHandRig(hand,closed,0,now,16,100)
  assert.equal(hand.target,null)
  assert.ok(hand.wrist.quaternion.angleTo(hand.rest)<1e-5)
  for(const joint of Object.values(hand.fingers).flat()) assert.ok(joint.bone.quaternion.angleTo(joint.rest)<1e-5)
  assert.equal(other.target,null)
  assert.equal(missingHands(0).left.pose,null)
})

test('palm turns share twist with the forearm without moving the wrist or accumulating roll',()=>{
  const hand=rig(),turn=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),1)
  const input=readHandPose(sample({rotation:turn}),[],0).left
  const position=hand.wrist.getWorldPosition(new Vector3())
  for(let now=0;now<4000;now+=16) {
    hand.parent.quaternion.identity() // Arm aiming runs before hands each frame.
    hand.parent.updateWorldMatrix(true,true)
    updateHandRig(hand,input,now,now,16,100)
    assert.ok(hand.wrist.getWorldPosition(new Vector3()).distanceTo(position)<1e-8)
  }
  assert.ok(hand.parent.getWorldQuaternion(new Quaternion()).angleTo(turn)<1e-5)
  assert.ok(hand.wrist.getWorldQuaternion(new Quaternion()).angleTo(turn)<1e-5)
  assert.ok(hand.wrist.quaternion.angleTo(hand.rest)<1e-5)
})

test('characters without optional fingers can still rotate wrists and extreme wrist rotations are bounded',()=>{
  const parent=new Bone(),wrist=new Bone();wrist.position.x=.2;parent.add(wrist)
  const hand=createHandRig(wrist,{})
  const input=readHandPose(sample({rotation:new Quaternion().setFromAxisAngle(new Vector3(0,1,0),Math.PI)}),[],0).left
  settle(hand,input)
  assert.ok(hand.wrist.quaternion.toArray().every(Number.isFinite))
  assert.ok(hand.wrist.quaternion.angleTo(hand.rest)<=Math.PI*.7+1e-5)
})
