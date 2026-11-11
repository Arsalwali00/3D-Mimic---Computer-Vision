import test from 'node:test'
import assert from 'node:assert/strict'
import { Bone, Group, Quaternion, Vector3 } from 'three'
import { createArmRig } from '../src/tracking/armPose.ts'
import { createTorsoRig } from '../src/tracking/torsoPose.ts'
import { createHeadRig } from '../src/tracking/headPose.ts'
import { createLegRig, createLowerBodyRig } from '../src/tracking/legPose.ts'
import { createHandRig, FINGERS } from '../src/tracking/handPose.ts'
import { createFaceRig } from '../src/tracking/faceExpressions.ts'
import { createMotionRig } from '../src/recording/motionRig.ts'
import { MAX_DURATION_MS, MAX_FILE_BYTES, MAX_FRAMES, parseMotionClip, sampleMotion } from '../src/recording/motionClip.ts'
import { MotionSession } from '../src/recording/MotionSession.ts'

function character() {
  const root=new Group(),hips=new Bone(),spine=new Bone(),chest=new Bone(),neck=new Bone(),head=new Bone()
  hips.position.y=1;root.add(hips);hips.add(spine);spine.add(chest);chest.position.y=.5;chest.add(neck);neck.position.y=.4;neck.add(head)
  const arms={},hands={},legs={}
  for(const [side,sign] of [['left',-1],['right',1]]) {
    const upper=new Bone(),lower=new Bone(),wrist=new Bone()
    chest.add(upper);upper.position.x=sign*.3;upper.add(lower);lower.position.y=-.4;lower.add(wrist);wrist.position.y=-.4
    const fingers={}
    for(const [f,finger] of FINGERS.entries()) {
      fingers[finger]=[];let parent=wrist
      for(let i=0;i<3;i++) {const bone=new Bone();bone.position.set(i===0?f*.02:0,-.03,0);parent.add(bone);fingers[finger].push(bone);parent=bone}
    }
    arms[side]=createArmRig(upper,lower);hands[side]=createHandRig(wrist,fingers)
    const thigh=new Bone(),knee=new Bone(),foot=new Bone();hips.add(thigh);thigh.position.x=sign*.12;thigh.add(knee);knee.position.y=-.45;knee.add(foot);foot.position.y=-.45
    legs[side]=createLegRig(thigh,knee,foot)
  }
  let applied
  const face=createFaceRig(value=>{applied={...value}})
  return {root,arms,hands,legs:createLowerBodyRig(hips,legs.left,legs.right),torso:createTorsoRig(spine,chest),head:createHeadRig(head,neck),face,getAppliedFace:()=>applied}
}
function setup() {const model=character(),rig=createMotionRig(model,'robot'),session=new MotionSession();session.attach(rig,true);return {model,rig,session}}
function record(session,start=0) {
  session.startRecording(start,true)
  for(let t=start;t<=start+1000;t+=20) session.capture(t)
  session.stopRecording(start+1000)
  return JSON.parse(session.serialize())
}

test('motion snapshots copy all body, wrist, finger, leg, and face channels without retaining live references',()=>{
  const {model,rig}=setup(),initial=rig.capture(0)
  model.arms.left.upper.rotation.z=.7;model.hands.right.fingers.index[1].bone.rotation.x=.8
  model.legs.left.lower.rotation.x=.4;model.head.head.rotation.y=.2;model.legs.pelvis.position.y=.8
  model.face.weights={blinkLeft:.9,blinkRight:.2,mouthOpen:.8,smile:.5}
  const changed=rig.capture(1000)
  assert.notDeepEqual(initial.rotations,changed.rotations)
  assert.deepEqual(initial.face,[0,0,0,0])
  rig.apply(initial,initial,0)
  assert.ok(model.arms.left.upper.quaternion.angleTo(new Quaternion())<1e-6)
  rig.apply(changed,changed,0)
  assert.ok(Math.abs(model.arms.left.upper.rotation.z-.7)<1e-6)
  assert.ok(Math.abs(model.hands.right.fingers.index[1].bone.rotation.x-.8)<1e-6)
  assert.equal(model.legs.pelvis.position.y,.8)
  assert.equal(model.getAppliedFace().mouthOpen,.8)
  assert.ok(rig.joints.includes('leftFoot')&&rig.joints.includes('rightlittle3'))
})

test('random-access interpolation produces the same pose regardless of seek order and preserves limb lengths',()=>{
  const {model,rig}=setup(),first=rig.capture(0),length=model.arms.left.lower.position.length()
  model.arms.left.upper.quaternion.setFromAxisAngle(new Vector3(0,0,1),Math.PI/2);model.legs.pelvis.position.y=.6;model.face.weights.smile=1
  const last=rig.capture(1000)
  rig.apply(first,last,.8);rig.apply(first,last,.25)
  assert.ok(Math.abs(model.arms.left.upper.rotation.z-Math.PI/8)<1e-6)
  assert.equal(model.legs.pelvis.position.y,.9)
  assert.equal(model.face.weights.smile,.25)
  assert.equal(model.arms.left.lower.position.length(),length)
  const clip={frames:[first,last],durationMs:1000}
  assert.equal(sampleMotion(clip,-1).alpha,0);assert.equal(sampleMotion(clip,2000).alpha,1)
  assert.equal(sampleMotion(clip,500).alpha,.5)
})

test('rig compatibility is stable across new objects and changes with skeleton proportions',()=>{
  const a=setup(),b=setup()
  assert.equal(a.rig.id,b.rig.id)
  b.model.arms.left.lower.position.y=-.5
  assert.notEqual(a.rig.id,createMotionRig(b.model,'robot').id)
  assert.notEqual(a.rig.id,createMotionRig(a.model,'vrm').id)
})

test('returning to live clears playback poses and all cached tracking targets',()=>{
  const {model,rig}=setup(),first=rig.capture(0)
  model.arms.left.upper.rotation.z=1;model.face.weights.blinkLeft=1;model.face.lastSeen=100
  model.hands.left.lastSeen=100;model.hands.left.forearmTwist.setFromAxisAngle(new Vector3(1,0,0),1)
  model.legs.left.ankleTarget.y+=1;model.legs.left.planted=false;model.legs.baseline={}
  rig.reset()
  assert.deepEqual(rig.capture(0),first)
  assert.equal(model.hands.left.lastSeen,-Infinity);assert.equal(model.face.lastSeen,-Infinity)
  assert.ok(model.hands.left.forearmTwist.angleTo(new Quaternion())<1e-6)
  assert.ok(model.legs.left.ankleTarget.distanceTo(model.legs.left.homeAnkle)<1e-8)
  assert.equal(model.legs.baseline,null)
})

test('recording requires a ready character and camera and captures rendered frames at a bounded rate',()=>{
  const {session,rig}=setup()
  session.startRecording(0,false);assert.equal(session.getSnapshot().mode,'live')
  session.attach(rig,false);session.startRecording(0,true);assert.equal(session.getSnapshot().mode,'live')
  session.attach(rig,true)
  const clip=record(session)
  assert.equal(clip.frames[0].timeMs,0);assert.equal(clip.frames.at(-1).timeMs,1000)
  assert.ok(clip.frames.length<=32&&clip.frames.length>20)
  assert.equal(session.getSnapshot().mode,'paused')
  assert.equal(session.getSnapshot().positionMs,0)
  assert.ok(!session.serialize().includes('landmarks')&&!session.serialize().includes('tracking'))
})

test('pause, resume, seek, finish, and replay use recording time without camera input',()=>{
  const {session,model}=setup()
  session.startRecording(0,true);session.capture(0)
  model.arms.left.upper.rotation.z=1;session.capture(1000);session.stopRecording(1000)
  session.play(2000);assert.equal(session.renderPlayback(2400),true)
  assert.ok(Math.abs(model.arms.left.upper.rotation.z-.4)<1e-6)
  session.pause(2500);session.renderPlayback(8000)
  assert.ok(Math.abs(model.arms.left.upper.rotation.z-.5)<1e-6)
  session.play(9000);session.renderPlayback(9300)
  assert.ok(Math.abs(model.arms.left.upper.rotation.z-.8)<1e-6)
  session.seek(100);session.renderPlayback(9500)
  assert.equal(session.getSnapshot().mode,'paused');assert.ok(Math.abs(model.arms.left.upper.rotation.z-.1)<1e-6)
  session.seek(9000);session.play(10000);session.renderPlayback(11000)
  assert.equal(session.getSnapshot().mode,'paused');assert.equal(session.getSnapshot().positionMs,1000)
  session.play(12000);assert.equal(session.getSnapshot().positionMs,0)
  session.live();assert.equal(session.renderPlayback(13000),false);assert.equal(session.getSnapshot().hasClip,true)
})

test('recording stops at two minutes and retains the final pose',()=>{
  const {session}=setup()
  session.startRecording(100,true)
  for(let t=100;t<=120100;t+=100) session.capture(t)
  assert.equal(session.getSnapshot().mode,'paused')
  const clip=JSON.parse(session.serialize())
  assert.equal(clip.durationMs,MAX_DURATION_MS);assert.equal(clip.frames.at(-1).timeMs,MAX_DURATION_MS)
  assert.ok(clip.frames.length<=MAX_FRAMES)
})

test('empty and immediate recordings preserve the previous saved take',()=>{
  const {session}=setup(),before=record(session)
  session.startRecording(2000,true);session.stopRecording(2000)
  assert.deepEqual(JSON.parse(session.serialize()),before)
  assert.match(session.getSnapshot().message,/too short/)
})

test('save and load round trip into a fresh compatible rig with the camera off',()=>{
  const a=setup(),clip=record(a.session),b=setup()
  b.session.load(a.session.serialize())
  assert.deepEqual(JSON.parse(b.session.serialize()),clip)
  assert.equal(b.session.getSnapshot().mode,'paused')
  b.session.play(5000);assert.equal(b.session.renderPlayback(5500),true)
})

test('incompatible or invalid loads preserve the current take and playback state',()=>{
  const {session}=setup(),clip=record(session),serialized=session.serialize()
  session.play(2000)
  for(const change of [c=>c.character.id='robot-ffffffff',c=>c.joints.reverse(),c=>c.frames[1].rotations[0]=[0,0,0,0]]) {
    const bad=structuredClone(clip);change(bad)
    assert.throws(()=>session.load(JSON.stringify(bad)))
    assert.equal(session.serialize(),serialized);assert.equal(session.getSnapshot().mode,'playing')
  }
  session.pause(2200);session.startRecording(3000,true)
  assert.throws(()=>session.load(serialized),/Stop recording/)
})

test('import rejects unsupported formats, invalid dates, arrays, duplicate joints, bad times, and invalid transforms',()=>{
  const {session}=setup(),clip=record(session)
  for(const change of [c=>c.format='other',c=>c.version=2,c=>c.createdAt='bad',c=>c.durationMs=MAX_DURATION_MS+1,c=>c.joints[1]=c.joints[0],c=>c.frames[0].timeMs=1,c=>c.frames[1].timeMs=0,c=>c.frames.at(-1).timeMs--,c=>c.frames[1].pelvis[0]=1e9,c=>c.frames[1].face[0]=-1,c=>c.frames[1].face[1]=null,c=>c.frames[1].rotations[0]=[0,0,0,2],c=>c.frames[1].rotations=[]]) {
    const bad=structuredClone(clip);change(bad)
    assert.throws(()=>parseMotionClip(JSON.stringify(bad)))
  }
  for(const text of ['[]','null','not json','{}']) assert.throws(()=>parseMotionClip(text))
  assert.throws(()=>parseMotionClip(' '.repeat(MAX_FILE_BYTES+1)),/15 MB/)
  const extra={...clip,landmarks:['not retained'],url:'https://example.test'}
  assert.equal('landmarks' in parseMotionClip(JSON.stringify(extra)),false)
})

test('subscriptions notify controls, snapshots remain stable between updates, and cleanup detaches the rig',()=>{
  const {session}=setup();let calls=0
  const snapshot=session.getSnapshot(),unsubscribe=session.subscribe(()=>calls++)
  assert.equal(session.getSnapshot(),snapshot)
  record(session);assert.ok(calls>0)
  unsubscribe();const count=calls;session.detach();assert.equal(calls,count)
  assert.equal(session.getSnapshot().ready,false)
  assert.equal(session.renderPlayback(2000),false)
})

test('video export renders the whole clip independently of playback and restores the original position',()=>{
  const {session,model}=setup()
  session.startRecording(0,true);session.capture(0);model.arms.left.upper.rotation.z=1;session.capture(1000);session.stopRecording(1000)
  session.seek(700)
  const before=session.serialize()
  assert.equal(session.beginExport(2000),true)
  assert.equal(session.getSnapshot().mode,'exporting')
  session.exportFrame(0);session.renderPlayback(2000)
  assert.ok(Math.abs(model.arms.left.upper.rotation.z)<1e-6)
  session.exportFrame(500);session.renderPlayback(9000)
  assert.ok(Math.abs(model.arms.left.upper.rotation.z-.5)<1e-6)
  session.seek(900);session.play(10000);session.live();session.startRecording(10000,true)
  assert.equal(session.getSnapshot().mode,'exporting')
  assert.throws(()=>session.load(before),/cancel video export/)
  session.exportFrame(2000);session.renderPlayback(10000)
  assert.ok(Math.abs(model.arms.left.upper.rotation.z-1)<1e-6)
  session.finishExport('Video ready.')
  assert.equal(session.getSnapshot().mode,'paused');assert.equal(session.getSnapshot().positionMs,700)
  assert.equal(session.serialize(),before)
  session.renderPlayback(11000);assert.ok(Math.abs(model.arms.left.upper.rotation.z-.7)<1e-6)
})

test('video export cannot start without a clip or during recording, and can be cancelled and retried',()=>{
  const {session}=setup()
  assert.equal(session.beginExport(0),false)
  record(session)
  session.startRecording(2000,true);assert.equal(session.beginExport(2100),false)
  session.stopRecording(2100)
  assert.equal(session.beginExport(3000),true)
  assert.equal(session.beginExport(3010),false)
  session.finishExport('Cancelled.');assert.equal(session.getSnapshot().hasClip,true)
  assert.equal(session.beginExport(4000),true)
  session.finishExport('Ready.')
})
