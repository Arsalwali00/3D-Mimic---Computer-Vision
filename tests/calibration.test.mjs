import test from 'node:test'
import assert from 'node:assert/strict'
import { Quaternion, Vector3 } from 'three'
import { applyCalibration, CalibrationCapture } from '../src/tracking/calibration.ts'

function frame(timestamp, degrees = 0) {
  const rotation = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), degrees * Math.PI / 180)
  const arm = (x) => ({ upper: new Vector3(x, 0, 0).applyQuaternion(rotation), lower: new Vector3(x, 0, 0).applyQuaternion(rotation) })
  return {
    timestamp, left: arm(-1), right: arm(1),
    tracking: {
      left: { quality: 'reliable', confidence: 0.95, reason: 'Visible' },
      right: { quality: 'reliable', confidence: 0.95, reason: 'Visible' },
    },
  }
}

test('captures a stable T-pose only after two seconds of fresh, distinct samples', () => {
  const capture = new CalibrationCapture()
  let result
  for (let time = 0; time <= 2000; time += 100) {
    result = capture.push(frame(time, 8), time)
    if (time < 2000) assert.notEqual(result.phase, 'complete')
  }
  assert.equal(result.phase, 'complete')
  assert.equal(result.progress, 1)
  assert.equal(result.profile.samples, 21)
})

test('requires straight, outward arms with reliable tracking on both sides', () => {
  const capture = new CalibrationCapture()
  const missing = frame(100)
  missing.left = null
  assert.equal(capture.push(missing, 100).phase, 'waiting')
  const limited = frame(200)
  limited.tracking.right.quality = 'limited'
  assert.equal(capture.push(limited, 200).progress, 0)
  const hanging = frame(300)
  hanging.left.upper.set(0, -1, 0)
  assert.match(capture.push(hanging, 300).message, /shoulder height/)
  const bent = frame(400)
  bent.left.upper.applyAxisAngle(new Vector3(0, 0, 1), 15 * Math.PI / 180)
  bent.left.lower.applyAxisAngle(new Vector3(0, 0, 1), -15 * Math.PI / 180)
  assert.match(capture.push(bent, 400).message, /elbows/)
})

test('visibility loss resets the hold instead of combining interrupted intervals', () => {
  const capture = new CalibrationCapture()
  for (let time = 0; time <= 1000; time += 100) capture.push(frame(time), time)
  assert.equal(capture.push(null, 1100).progress, 0)
  let result
  for (let time = 1200; time <= 2200; time += 100) result = capture.push(frame(time), time)
  assert.equal(result.phase, 'holding')
  assert.equal(result.progress, 0.5)
})

test('motion is compared with the starting pose so slow drift also restarts the hold', () => {
  const capture = new CalibrationCapture()
  for (let time = 0; time <= 700; time += 100) capture.push(frame(time, time / 100), time)
  const result = capture.push(frame(800, 10), 800)
  assert.equal(result.progress, 0)
  assert.match(result.message, /still/)
})

test('stale frames, duplicate frames, and long inference gaps cannot complete calibration', () => {
  const capture = new CalibrationCapture()
  capture.push(frame(0), 0)
  assert.equal(capture.push(frame(0), 50).progress, 0)
  assert.equal(capture.push(frame(0), 500).phase, 'waiting')
  assert.equal(capture.push(frame(600), 600).progress, 0)
  assert.equal(capture.push(frame(950), 950).progress, 0)
  assert.equal(capture.push(frame(1000), 999).phase, 'waiting')
})

test('reset discards partial samples and requires a fresh complete hold', () => {
  const capture = new CalibrationCapture()
  for (let time = 0; time <= 1000; time += 100) capture.push(frame(time), time)
  assert.equal(capture.reset().phase, 'waiting')
  assert.equal(capture.push(frame(1100), 1100).progress, 0)
})

test('captured corrections affect later arm rotations without changing raw input or visibility', () => {
  const capture = new CalibrationCapture()
  let result
  for (let time = 0; time <= 2000; time += 100) result = capture.push(frame(time, 8), time)
  const raw = frame(2100, 8)
  const rawCopy = raw.left.upper.clone()
  const corrected = applyCalibration(raw, result.profile)
  assert.ok(corrected.left.upper.distanceTo(new Vector3(-1, 0, 0)) < 1e-6)
  assert.ok(corrected.right.lower.distanceTo(new Vector3(1, 0, 0)) < 1e-6)
  assert.ok(raw.left.upper.equals(rawCopy))
  assert.equal(corrected.tracking, raw.tracking)
  raw.left = null
  assert.equal(applyCalibration(raw, result.profile).left, null)
  assert.equal(applyCalibration(raw, null), raw)
})

test('stable visible torso calibration zeros pitch, lateral lean, and shoulder tilt', () => {
  const capture = new CalibrationCapture()
  const torso = { pose: { pitch: 0.08, roll: -0.04, shoulderTilt: 0.02 }, tracking: { quality: 'reliable', confidence: 0.95, reason: 'Visible' } }
  let result
  for(let time=0;time<=2000;time+=100) result=capture.push({...frame(time),torso},time)
  assert.ok(result.profile.torso)
  const raw={...frame(2100),torso}
  const calibrated=applyCalibration(raw,result.profile)
  for (const value of Object.values(calibrated.torso.pose)) assert.ok(Math.abs(value)<1e-6)
  assert.equal(raw.torso.pose.pitch,0.08)
  assert.equal(calibrated.torso.tracking,raw.torso.tracking)
})

test('calibration still completes for arms when hips are hidden, without inventing a torso zero', () => {
  const capture=new CalibrationCapture()
  let result
  for(let time=0;time<=2000;time+=100) result=capture.push({...frame(time),torso:{pose:null,tracking:{quality:'missing',confidence:0,reason:'Show hips'}}},time)
  assert.equal(result.phase,'complete')
  assert.equal(result.profile.torso,undefined)
})

test('calibration guides an upright torso and restarts when body posture changes', () => {
  const capture=new CalibrationCapture()
  const posture=(time,pitch)=>({...frame(time),torso:{pose:{pitch,roll:0,shoulderTilt:0},tracking:{quality:'reliable',confidence:0.95,reason:'Visible'}}})
  assert.match(capture.push(posture(0,0.4),0).message,/upright/)
  for(let time=100;time<=800;time+=100) capture.push(posture(time,0),time)
  const moved=capture.push(posture(900,0.12),900)
  assert.equal(moved.progress,0)
  assert.match(moved.message,/still/)
})

test('head calibration handles quaternion signs and applies neutral alignment without mutating input', () => {
  const capture=new CalibrationCapture()
  const baseline=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),0.08)
  let result
  for(let time=0;time<=2000;time+=100) {
    const rotation=baseline.clone()
    if(time%200===0) rotation.set(-rotation.x,-rotation.y,-rotation.z,-rotation.w)
    result=capture.push({...frame(time),head:{timestamp:time,rotation,tracking:{quality:'reliable',reason:'Visible'}}},time)
  }
  assert.ok(result.profile.head.angleTo(baseline)<1e-6)
  const delta=new Quaternion().setFromAxisAngle(new Vector3(1,0,0),0.1)
  const rotation=baseline.clone().multiply(delta)
  const raw={...frame(2100),head:{timestamp:2100,rotation,tracking:{quality:'reliable',reason:'Visible'}}}
  const corrected=applyCalibration(raw,result.profile)
  assert.ok(corrected.head.rotation.angleTo(delta)<1e-6)
  assert.ok(raw.head.rotation.angleTo(baseline.clone().multiply(delta))<1e-6)
})

test('missing face tracking leaves arm calibration available without a head baseline', () => {
  const capture=new CalibrationCapture()
  let result
  for(let time=0;time<=2000;time+=100) result=capture.push({...frame(time),head:{timestamp:time,rotation:null,tracking:{quality:'missing',reason:'No face'}}},time)
  assert.equal(result.phase,'complete')
  assert.equal(result.profile.head,undefined)
})

test('head calibration requests a forward gaze and restarts after a head movement', () => {
  const capture=new CalibrationCapture()
  const withHead=(time,yaw)=>({...frame(time),head:{timestamp:time,rotation:new Quaternion().setFromAxisAngle(new Vector3(0,1,0),yaw),tracking:{quality:'reliable',reason:'Visible'}}})
  assert.match(capture.push(withHead(0,0.5),0).message,/straight/)
  for(let time=100;time<=800;time+=100) capture.push(withHead(time,0),time)
  const moved=capture.push(withHead(900,0.1),900)
  assert.equal(moved.progress,0)
  assert.match(moved.message,/still/)
})

test('a stable standing T-pose captures leg proportions and passes the baseline to animation', () => {
  const leg=side=>({pose:{hip:new Vector3(side*.14,0,0),knee:new Vector3(side*.14,-.45,0),ankle:new Vector3(side*.14,-.9,0),length:.9,footForward:new Vector3(0,0,1)},tracking:{quality:'reliable',confidence:.95,reason:'Visible'}})
  const legs={left:leg(-1),right:leg(1)}
  const capture=new CalibrationCapture()
  let result
  for(let time=0;time<=2000;time+=100) result=capture.push({...frame(time),legs},time)
  assert.ok(result.profile.legs)
  assert.ok(Math.abs(result.profile.legs.left.length-.9)<1e-6)
  const raw={...frame(2100),legs}
  const corrected=applyCalibration(raw,result.profile)
  assert.equal(corrected.legs.baseline,result.profile.legs)
  assert.equal(raw.legs.baseline,undefined)
})

test('missing legs leave upper-body calibration available without inventing floor alignment', () => {
  const capture=new CalibrationCapture()
  const missing={pose:null,tracking:{quality:'missing',confidence:0,reason:'Show ankles'}}
  let result
  for(let time=0;time<=2000;time+=100) result=capture.push({...frame(time),legs:{left:missing,right:missing}},time)
  assert.equal(result.phase,'complete')
  assert.equal(result.profile.legs,undefined)
})
