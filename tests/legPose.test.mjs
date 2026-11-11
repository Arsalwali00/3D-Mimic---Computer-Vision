import test from 'node:test'
import assert from 'node:assert/strict'
import { Bone, Group, Quaternion, Vector3 } from 'three'
import { captureLegCalibration, createLegRig, createLowerBodyRig, isStandingLeg, LegCalibrationCapture, legKneeBend, readLowerBodyPose, solveLegIK, updateLowerBodyRig } from '../src/tracking/legPose.ts'

function landmarks(mode='standing') {
  const points=Array.from({length:33},()=>new Vector3())
  for(const [hip,knee,ankle,heel,toe,sign] of [[23,25,27,29,31,-1],[24,26,28,30,32,1]]) {
    const x=sign*.14
    points[hip].set(x,0,0)
    if(mode==='squat') {points[knee].set(x,-.35,Math.sqrt(.45**2-.35**2));points[ankle].set(x,-.7,0)}
    else if(mode==='left-lift'&&sign===-1) {points[knee].set(x,-.18,Math.sqrt(.45**2-.18**2));points[ankle].set(x,-.6,.25)}
    else {points[knee].set(x,-.45,0);points[ankle].set(x,-.9,0)}
    points[heel].copy(points[ankle]).add(new Vector3(0,-.02,-.04))
    points[toe].copy(points[ankle]).add(new Vector3(0,-.02,.15))
  }
  const world=points.map(p=>({x:-p.x,y:-p.y,z:-p.z}))
  const image=points.map(p=>({x:.5-p.x*.5,y:.35-p.y*.5,z:-p.z,visibility:.95,presence:.95}))
  return {world,image}
}
const measurement=(mode='standing')=>{const {world,image}=landmarks(mode);return readLowerBodyPose(world,image)}
function rig() {
  const root=new Group(),pelvis=new Group()
  pelvis.position.y=1;root.add(pelvis)
  const leg=x=>{
    const upper=new Bone(),lower=new Bone(),foot=new Bone()
    upper.position.x=x;pelvis.add(upper);upper.add(lower);lower.position.y=-.5;lower.add(foot);foot.position.y=-.5
    return createLegRig(upper,lower,foot)
  }
  return {root,...createLowerBodyRig(pelvis,leg(-.12),leg(.12))}
}
function settle(body,input,start=0,count=180) {
  for(let i=0;i<count;i++) updateLowerBodyRig(body,input,start+i*16,start+i*16,16,120)
}
const baseline=()=>captureLegCalibration(Array.from({length:21},()=>measurement()))

test('reads mirrored hips/knees/ankles independently and keeps foot heading optional',()=>{
  const {world,image}=landmarks()
  const result=readLowerBodyPose(world,image)
  assert.equal(result.left.tracking.quality,'reliable')
  assert.ok(result.left.pose.hip.x<0&&result.right.pose.hip.x>0)
  assert.ok(Math.abs(result.left.pose.length-.9)<1e-6)
  assert.ok(result.left.pose.footForward.distanceTo(new Vector3(0,0,1))<1e-6)
  image[31].visibility=.1
  assert.equal(readLowerBodyPose(world,image).left.pose.footForward,null)
  assert.ok(readLowerBodyPose(world,image).left.pose)
  image[27].visibility=.1
  assert.equal(readLowerBodyPose(world,image).left.pose,null)
  assert.ok(readLowerBodyPose(world,image).right.pose)
})

test('rejects missing, collapsed, non-finite, and clipped leg landmarks',()=>{
  assert.equal(readLowerBodyPose([],[]).left.pose,null)
  const {world,image}=landmarks()
  image[27].y=1.2
  assert.equal(readLowerBodyPose(world,image).left.pose,null)
  image[27].y=.8;world[25].z=NaN
  assert.equal(readLowerBodyPose(world,image).left.pose,null)
  world[25]={...world[23]}
  assert.equal(readLowerBodyPose(world,image).left.pose,null)
})

test('standing calibration accepts stable straight legs and rejects squatting, missing feet, or motion',()=>{
  assert.ok(isStandingLeg(measurement().left.pose))
  assert.equal(isStandingLeg(measurement('squat').left.pose),false)
  assert.ok(baseline())
  assert.equal(captureLegCalibration([measurement('squat')]),undefined)
  const hidden=measurement();hidden.right.pose=null
  assert.equal(captureLegCalibration([hidden]),undefined)
  const shifted=measurement();shifted.left.pose.ankle.x+=.1
  assert.equal(captureLegCalibration([measurement(),shifted]),undefined)
})

test('relaxed standing with monocular knee depth error can calibrate both legs',()=>{
  const input=measurement()
  for(const [side,degrees] of [['left',19],['right',22]]) {
    const leg=input[side].pose,half=degrees*Math.PI/360
    leg.knee.set(leg.hip.x,-.45*Math.cos(half),.45*Math.sin(half))
    leg.ankle.set(leg.hip.x,-.9*Math.cos(half),0)
    assert.ok(isStandingLeg(leg))
    assert.ok(Math.abs(legKneeBend(leg)-degrees)<1e-6)
  }
  const start=captureLegCalibration([input,input])
  assert.ok(start)
  assert.ok(Math.abs(start.left.kneeBend-19)<1e-6)
  assert.ok(Math.abs(start.right.kneeBend-22)<1e-6)
})

test('leg-only calibration completes after two seconds of distinct frames without arm input',()=>{
  const capture=new LegCalibrationCapture()
  let result
  for(let timestamp=0;timestamp<=2000;timestamp+=100) result=capture.push(measurement(),timestamp,timestamp)
  assert.equal(result.phase,'complete')
  assert.equal(result.progress,1)
  assert.ok(result.baseline.left&&result.baseline.right)
})

test('leg calibration ignores duplicate frames and resets on stale, hidden, moving, or interrupted input',()=>{
  const capture=new LegCalibrationCapture(),standing=measurement()
  capture.push(standing,0,0)
  for(let i=0;i<30;i++) assert.equal(capture.push(standing,100,100).phase,'holding')
  assert.equal(capture.push(standing,100,100).progress,.05)
  assert.equal(capture.push(standing,100,401).phase,'waiting')
  capture.push(standing,500,500)
  assert.equal(capture.push(standing,900,900).progress,0)
  const hidden=measurement();hidden.left.pose=null;hidden.left.tracking={quality:'missing',reason:'Show your knee clearly',confidence:0}
  assert.match(capture.push(hidden,1000,1000).message,/Left leg: Show your knee/)
  assert.equal(capture.push(measurement('squat'),1100,1100).phase,'waiting')
  capture.push(standing,1200,1200)
  const shifted=measurement();shifted.right.pose.ankle.x+=.05
  assert.equal(capture.push(shifted,1300,1300).phase,'waiting')
  assert.equal(capture.reset().phase,'waiting')
  let result
  for(let timestamp=2000;timestamp<=4000;timestamp+=100) result=capture.push(standing,timestamp,timestamp)
  assert.equal(result.phase,'complete')
})

test('analytic IK preserves bone lengths, bends knees forwards, and bounds unreachable targets',()=>{
  const hip=new Vector3(0,1,0)
  for(const ankle of [new Vector3(0,.2,0),new Vector3(.2,.35,.15),new Vector3(0,-10,0),hip.clone()]) {
    const solved=solveLegIK(hip,ankle,.5,.5)
    assert.ok(Math.abs(hip.distanceTo(solved.knee)-.5)<1e-5)
    assert.ok(Math.abs(solved.knee.distanceTo(solved.ankle)-.5)<1e-5)
    assert.ok(solved.ankle.distanceTo(hip)<=1+1e-6)
    assert.ok(solved.knee.toArray().every(Number.isFinite))
  }
  assert.ok(solveLegIK(hip,new Vector3(0,.2,0),.5,.5).knee.z>.2)
})

test('no standing calibration means no lower-body motion',()=>{
  const body=rig(),before=body.pelvis.getWorldPosition(new Vector3())
  settle(body,measurement('squat'))
  assert.ok(body.pelvis.getWorldPosition(new Vector3()).distanceTo(before)<1e-6)
  assert.ok(body.left.foot.getWorldPosition(new Vector3()).distanceTo(body.left.homeAnkle)<1e-6)
})

test('a shallow squat lowers the pelvis while both feet remain fixed and level',()=>{
  const body=rig(),input={...measurement('squat'),baseline:baseline()}
  settle(body,input)
  assert.ok(body.pelvis.getWorldPosition(new Vector3()).y<.85)
  for(const side of ['left','right']) {
    const leg=body[side]
    assert.ok(leg.foot.getWorldPosition(new Vector3()).distanceTo(leg.homeAnkle)<1e-5)
    assert.ok(leg.lower.getWorldPosition(new Vector3()).z>.2)
    assert.ok(leg.foot.getWorldQuaternion(new Quaternion()).angleTo(leg.flatRotation)<1e-5)
    assert.equal(leg.planted,true)
  }
})

test('a leg lift raises only the lifted foot and keeps the supporting foot on the floor',()=>{
  const body=rig(),input={...measurement('left-lift'),baseline:baseline()}
  settle(body,input)
  assert.equal(body.left.planted,false)
  assert.equal(body.right.planted,true)
  assert.ok(body.left.foot.getWorldPosition(new Vector3()).y>.25)
  assert.ok(body.right.foot.getWorldPosition(new Vector3()).distanceTo(body.right.homeAnkle)<1e-5)
  assert.ok(Math.abs(body.pelvis.getWorldPosition(new Vector3()).y-body.homePelvis.y)<1e-5)
})

test('foot planting uses separate lift and landing thresholds to resist flicker',()=>{
  const body=rig(),start=baseline()
  const lifted=height=>{
    const input=measurement();input.left.pose.ankle.y+=height
    return {...input,baseline:start}
  }
  settle(body,lifted(.015))
  assert.equal(body.left.planted,true)
  settle(body,lifted(.03),3000)
  assert.equal(body.left.planted,false)
  settle(body,lifted(.015),6000)
  assert.equal(body.left.planted,false)
  settle(body,lifted(.005),9000)
  assert.equal(body.left.planted,true)
})

test('a short depth spike or repeated render of one camera frame cannot unplant a foot',()=>{
  const body=rig(),start=baseline(),standing={...measurement(),baseline:start},lifted={...measurement(),baseline:start}
  lifted.left.pose.ankle.y+=.03
  settle(body,standing)
  for(let now=3000;now<=3200;now+=16) updateLowerBodyRig(body,lifted,3000,now,16,120)
  assert.equal(body.left.planted,true)
  updateLowerBodyRig(body,standing,3210,3210,16,120)
  updateLowerBodyRig(body,lifted,3300,3300,16,120)
  updateLowerBodyRig(body,lifted,3400,3400,16,120)
  assert.equal(body.left.planted,true)
  updateLowerBodyRig(body,lifted,3430,3430,16,120)
  assert.equal(body.left.planted,false)
  assert.equal(body.right.planted,true)
  assert.ok(body.left.ankleTarget.y>body.left.homeAnkle.y)
})

test('missing or stale tracking returns to standing without dragging a support foot upwards',()=>{
  const body=rig(),start=baseline(),squat={...measurement('squat'),baseline:start}
  settle(body,squat)
  const oneLeg={...measurement('squat'),baseline:start};oneLeg.left.pose=null
  settle(body,oneLeg,3000)
  assert.ok(Math.abs(body.pelvis.getWorldPosition(new Vector3()).y-body.homePelvis.y)<1e-5)
  assert.equal(body.right.planted,true)
  assert.ok(body.right.foot.getWorldPosition(new Vector3()).distanceTo(body.right.homeAnkle)<1e-5)
  for(let i=0;i<180;i++) updateLowerBodyRig(body,squat,0,6000+i*16,16,120)
  assert.ok(body.left.foot.getWorldPosition(new Vector3()).distanceTo(body.left.homeAnkle)<1e-5)
})

test('pelvis drop and foot height remain bounded under excessive input',()=>{
  const body=rig(),input=measurement(),start=baseline()
  for(const side of ['left','right']) input[side].pose.ankle.y=-.1
  settle(body,{...input,baseline:start})
  assert.ok(body.pelvis.getWorldPosition(new Vector3()).y>=body.homePelvis.y-.28-1e-6)
  for(const side of ['left','right']) assert.ok(body[side].foot.getWorldPosition(new Vector3()).y>=body[side].homeAnkle.y-1e-6)
})
