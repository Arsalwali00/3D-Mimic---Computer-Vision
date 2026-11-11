import test from 'node:test'
import assert from 'node:assert/strict'
import { chooseVideoMime, VideoExporter, videoExportAvailable, VIDEO_WIDTH, VIDEO_HEIGHT, VIDEO_FPS } from '../src/recording/VideoExporter.ts'

test('chooses a supported MP4 or WebM container and identifies unavailable encoders',()=>{
  assert.equal(chooseVideoMime(()=>true),'video/mp4')
  assert.equal(chooseVideoMime(type=>type.includes('vp8')),'video/webm;codecs=vp8')
  assert.equal(chooseVideoMime(()=>false),null)
  assert.equal(videoExportAvailable(),false)
  assert.equal(VIDEO_WIDTH/VIDEO_HEIGHT,4/3);assert.equal(VIDEO_FPS,30)
})

function environment() {
  const original={MediaRecorder:globalThis.MediaRecorder,HTMLCanvasElement:globalThis.HTMLCanvasElement}
  const tracks=[{stopped:false,onended:null,stop(){this.stopped=true}}]
  const stream={getVideoTracks:()=>tracks,getAudioTracks:()=>[],getTracks:()=>tracks}
  class Canvas { captureStream(rate) { assert.equal(rate,30);return stream } }
  class Recorder {
    static instances=[]
    static supported=()=>true
    static rejectFirst=false
    static isTypeSupported(type){return this.supported(type)}
    constructor(input,options){assert.equal(input,stream);if(Recorder.rejectFirst&&options.mimeType==='video/mp4')throw new Error('Encoder cannot initialize');this.mimeType=options.mimeType;this.state='inactive';Recorder.instances.push(this)}
    start(){this.state='recording';queueMicrotask(()=>this.onstart?.())}
    stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['video bytes'],{type:this.mimeType})});this.onstop?.()}
  }
  globalThis.MediaRecorder=Recorder;globalThis.HTMLCanvasElement=Canvas
  const events=[],callbacks={finishing:()=>events.push('finishing'),complete:video=>events.push(video),cancelled:()=>events.push('cancelled'),failed:message=>events.push(message),release:()=>events.push('released')}
  return {Canvas,Recorder,events,callbacks,tracks,restore:()=>{globalThis.MediaRecorder=original.MediaRecorder;globalThis.HTMLCanvasElement=original.HTMLCanvasElement}}
}

test('collects final recorder data before producing a playable-container blob and releases resources',async()=>{
  const env=environment()
  try {
    const exporter=new VideoExporter(new env.Canvas(),100,env.callbacks)
    assert.equal(exporter.position(100000),0)
    await Promise.resolve()
    exporter.afterFrame(performance.now()+200)
    assert.deepEqual(env.events,['finishing'])
    await new Promise(resolve=>setTimeout(resolve,90))
    assert.equal(env.events[1],'released')
    assert.equal(env.events[2].extension,'mp4')
    assert.ok(env.events[2].blob.size>0)
    assert.equal(env.tracks[0].stopped,true)
  } finally {env.restore()}
})

test('cancellation discards video chunks, releases the stream, and never produces a download',async()=>{
  const env=environment()
  try {
    const exporter=new VideoExporter(new env.Canvas(),100,env.callbacks);await Promise.resolve()
    env.Recorder.instances[0].ondataavailable({data:new Blob(['partial'])})
    exporter.afterFrame(performance.now()+200);exporter.cancel();exporter.cancel()
    await new Promise(resolve=>setTimeout(resolve,90))
    assert.deepEqual(env.events,['finishing','released','cancelled'])
    assert.equal(env.tracks[0].stopped,true)
  } finally {env.restore()}
})

test('encoding errors and premature stops preserve a clear failure and clean up once',async()=>{
  for(const kind of ['error','stop']) {
    const env=environment()
    try {
      const exporter=new VideoExporter(new env.Canvas(),500,env.callbacks);await Promise.resolve()
      if(kind==='error') env.Recorder.instances[0].onerror()
      else env.Recorder.instances[0].stop()
      exporter.cancel()
      assert.equal(env.events[0],'released')
      assert.match(env.events[1],kind==='error'?/encoding failed/:/ended early/)
      assert.equal(env.events.length,2);assert.equal(env.tracks[0].stopped,true)
    } finally {env.restore()}
  }
})

test('a codec initialization failure falls back while retaining the actual file extension',async()=>{
  const env=environment()
  try {
    env.Recorder.rejectFirst=true
    const exporter=new VideoExporter(new env.Canvas(),100,env.callbacks);await Promise.resolve()
    exporter.afterFrame(performance.now()+200)
    await new Promise(resolve=>setTimeout(resolve,90))
    assert.equal(env.events.at(-1).extension,'webm')
    assert.match(env.events.at(-1).blob.type,/webm/)
  } finally {env.restore()}
})
