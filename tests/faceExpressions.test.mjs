import test from 'node:test'
import assert from 'node:assert/strict'
import { Mesh } from 'three'
import { VRMExpression, VRMExpressionManager, VRMExpressionMorphTargetBind } from '@pixiv/three-vrm'
import { createFaceRig, missingFaceExpressions, readFaceExpressions, updateFaceRig } from '../src/tracking/faceExpressions.ts'
import { createVRMFace } from '../src/character/createVRMFace.ts'

function face(width=.24) {
  const points=Array.from({length:478},()=>({x:.5,y:.5,z:0}))
  points[33].x=.5-width/2;points[263].x=.5+width/2
  points[10].y=.3;points[152].y=.72
  return points
}
function scores(values={}) {
  return ['eyeBlinkLeft','eyeBlinkRight','jawOpen','mouthSmileLeft','mouthSmileRight'].map(categoryName=>({categoryName,score:values[categoryName]??0}))
}
const weights=(values={})=>({blinkLeft:0,blinkRight:0,mouthOpen:0,smile:0,...values})
function manager(names=['blink','blinkLeft','blinkRight','aa','happy','sad']) {
  const manager=new VRMExpressionManager(),mesh=new Mesh()
  mesh.morphTargetInfluences=Array(names.length).fill(0)
  for(const [index,name] of names.entries()) {
    const expression=new VRMExpression(name)
    expression.addBind(new VRMExpressionMorphTargetBind({primitives:[mesh],index,weight:1}))
    manager.registerExpression(expression)
  }
  return {manager,mesh,index:name=>names.indexOf(name)}
}

test('reads named blendshape strengths with independent eyes, mouth, and smile and no invented confidence',()=>{
  const input=scores({eyeBlinkLeft:.8,eyeBlinkRight:.08,jawOpen:.55,mouthSmileLeft:.65,mouthSmileRight:.65}).reverse()
  input.push({categoryName:'browDownLeft',score:.9})
  const result=readFaceExpressions(input,face(),100)
  assert.deepEqual(result.pose,weights({blinkLeft:1,mouthOpen:1,smile:1}))
  assert.equal(result.tracking.quality,'reliable')
  assert.equal(result.tracking.confidence,undefined)
  assert.deepEqual(readFaceExpressions(scores(),face(),0).pose,weights())
})

test('expression dead zones reduce idle flicker while scores are clamped to valid strengths',()=>{
  assert.deepEqual(readFaceExpressions(scores({eyeBlinkLeft:.05,jawOpen:.03,mouthSmileLeft:.04}),face(),0).pose,weights())
  const result=readFaceExpressions(scores({eyeBlinkLeft:4,eyeBlinkRight:-2,jawOpen:5}),face(),0)
  assert.equal(result.pose.blinkLeft,1);assert.equal(result.pose.blinkRight,0);assert.equal(result.pose.mouthOpen,1)
})

test('tiny, clipped, missing, and non-finite face landmarks give specific framing guidance',()=>{
  assert.match(readFaceExpressions(scores(),face(.04),0).tracking.reason,/Move closer/)
  assert.equal(readFaceExpressions(scores(),face(.1),0).tracking.quality,'limited')
  const clipped=face();clipped[291].x=1.1
  assert.match(readFaceExpressions(scores(),clipped,0).tracking.reason,/eyes and mouth fully inside/)
  const invalid=face();invalid[133].z=NaN
  assert.equal(readFaceExpressions(scores(),invalid,0).pose,null)
  assert.equal(readFaceExpressions(scores(),[],0).pose,null)
})

test('missing, duplicate, or non-finite required scores cannot become a tracked neutral expression',()=>{
  for(const categories of [undefined,[],scores().slice(1),[...scores(),{categoryName:'jawOpen',score:.2}],scores({jawOpen:NaN})]) assert.equal(readFaceExpressions(categories,face(),0).pose,null)
  assert.equal(readFaceExpressions(scores(),face(),NaN).pose,null)
})

test('blinks close quickly, mouth and smile smooth independently, and inputs are not mutated',()=>{
  let applied
  const rig=createFaceRig(value=>{applied={...value}}),pose=weights({blinkLeft:1,mouthOpen:1,smile:1})
  for(let time=0;time<=64;time+=16) updateFaceRig(rig,{timestamp:time,pose,tracking:{quality:'reliable',reason:'Visible'}},time,16)
  assert.ok(applied.blinkLeft>.9)
  assert.equal(applied.blinkRight,0)
  assert.ok(applied.blinkLeft>applied.mouthOpen&&applied.mouthOpen>applied.smile)
  assert.deepEqual(pose,weights({blinkLeft:1,mouthOpen:1,smile:1}))
})

test('face loss and stale or future frames release expressions to neutral without sticking an eye shut',()=>{
  const rig=createFaceRig(()=>{}),pose=weights({blinkLeft:1,blinkRight:1,mouthOpen:1,smile:1})
  for(let time=0;time<1000;time+=16) updateFaceRig(rig,{timestamp:time,pose,tracking:{quality:'reliable',reason:'Visible'}},time,16)
  updateFaceRig(rig,missingFaceExpressions(1100),1100,16)
  assert.ok(rig.weights.blinkLeft>.9)
  for(let now=1300;now<4000;now+=16) updateFaceRig(rig,{timestamp:0,pose,tracking:{quality:'reliable',reason:'Visible'}},now,16)
  for(const value of Object.values(rig.weights)) assert.ok(value<1e-6)
  updateFaceRig(rig,{timestamp:5000,pose,tracking:{quality:'reliable',reason:'Visible'}},4000,16)
  assert.equal(rig.target.blinkLeft,0)
  updateFaceRig(rig,{timestamp:4000,pose:{...pose,smile:NaN},tracking:{quality:'reliable',reason:'Visible'}},4000,16)
  assert.equal(rig.target.smile,0)
})

test('expression smoothing has the same response across render rates',()=>{
  const run=delta=>{
    const rig=createFaceRig(()=>{})
    for(let time=0;time<1000;time+=delta) updateFaceRig(rig,{timestamp:time,pose:weights({blinkLeft:1,mouthOpen:.8,smile:.7}),tracking:{quality:'reliable',reason:'Visible'}},time,delta)
    return rig.weights
  }
  const a=run(10),b=run(20)
  for(const key of Object.keys(a)) assert.ok(Math.abs(a[key]-b[key])<1e-8)
})

test('VRM adapter mirrors single-eye blinks and updates actual morph binds without resetting unrelated expressions',()=>{
  const {manager:expressions,mesh,index}=manager(),rig=createVRMFace(expressions)
  expressions.setValue('sad',.3)
  rig.apply(weights({blinkLeft:1}));expressions.update()
  assert.equal(mesh.morphTargetInfluences[index('blinkRight')],1)
  assert.equal(mesh.morphTargetInfluences[index('blinkLeft')],0)
  assert.equal(mesh.morphTargetInfluences[index('blink')],0)
  assert.equal(expressions.getValue('sad'),.3)
  rig.apply(weights({blinkRight:1,mouthOpen:.8}));expressions.update()
  assert.equal(mesh.morphTargetInfluences[index('blinkLeft')],1)
  assert.equal(mesh.morphTargetInfluences[index('blinkRight')],0)
  assert.equal(mesh.morphTargetInfluences[index('aa')],.8)
})

test('smile mixing respects authored VRM overrides while allowing full blinks and mouth opening',()=>{
  const {manager:expressions,mesh,index}=manager(),rig=createVRMFace(expressions),happy=expressions.getExpression('happy')
  happy.overrideBlink='blend';happy.overrideMouth='blend'
  rig.apply(weights({smile:1}));expressions.update()
  assert.equal(mesh.morphTargetInfluences[index('happy')],1)
  rig.apply(weights({smile:1,blinkLeft:1,mouthOpen:1}));expressions.update()
  assert.equal(mesh.morphTargetInfluences[index('happy')],0)
  assert.equal(mesh.morphTargetInfluences[index('blinkRight')],1)
  assert.equal(mesh.morphTargetInfluences[index('aa')],1)
  assert.equal(happy.overrideBlink,'blend');assert.equal(happy.overrideMouth,'blend')
  happy.overrideBlink='block';happy.overrideMouth='block'
  rig.apply(weights({smile:1,blinkLeft:.3,mouthOpen:.2}));expressions.update()
  assert.equal(expressions.getValue('happy'),0)
  assert.equal(mesh.morphTargetInfluences[index('blinkRight')],.3)
  assert.equal(mesh.morphTargetInfluences[index('aa')],.2)
})

test('models with combined blink or missing facial expressions degrade without breaking animation',()=>{
  const {manager:expressions}=manager(['blink','aa']),rig=createVRMFace(expressions)
  assert.match(rig.support,/smiling/)
  rig.apply(weights({blinkLeft:1}));assert.equal(expressions.getValue('blink'),0)
  rig.apply(weights({blinkLeft:1,blinkRight:1,mouthOpen:.5}));assert.equal(expressions.getValue('blink'),1)
  assert.equal(expressions.getValue('aa'),.5)
  assert.doesNotThrow(()=>createVRMFace(undefined).apply(weights({smile:1})))
})
