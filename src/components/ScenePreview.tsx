import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { RefObject } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createRobot } from '../character/createRobot'
import { loadVRMCharacter } from '../character/loadVRM'
import { VRMUtils } from '@pixiv/three-vrm'
import { updateArmRig } from '../tracking/armPose'
import type { ArmPoseFrame } from '../tracking/armPose'
import { updateTorsoRig } from '../tracking/torsoPose'
import { updateHeadRig } from '../tracking/headPose'
import { updateLowerBodyRig } from '../tracking/legPose'
import { updateHandRig } from '../tracking/handPose'
import { updateFaceRig } from '../tracking/faceExpressions'
import { createMotionRig } from '../recording/motionRig'
import type { MotionCharacter } from '../recording/motionRig'
import type { MotionSession } from '../recording/MotionSession'
import { VideoExporter, videoExportAvailable, VIDEO_WIDTH, VIDEO_HEIGHT } from '../recording/VideoExporter'
import { formatMotionTime } from './MotionControls'

export function ScenePreview({ pose, smoothingMs, motion, calibrating }: { pose: RefObject<ArmPoseFrame | null>, smoothingMs: number; motion: MotionSession; calibrating: boolean }) {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  const [modelStatus, setModelStatus] = useState('Loading VRM character…')
  const [modelError, setModelError] = useState(false)
  const [faceSupport, setFaceSupport] = useState('')
  const [faceCloseup, setFaceCloseup] = useState(false)
  const closeup = useRef(false)
  const changeView = useRef<(close: boolean) => void>(() => {})
  const startExport = useRef<() => void>(() => {})
  const exporter = useRef<VideoExporter | null>(null)
  const state = useSyncExternalStore(motion.subscribe, motion.getSnapshot)
  const [exportPhase, setExportPhase] = useState<'idle' | 'exporting' | 'finishing'>('idle')
  const [exportError, setExportError] = useState('')
  const [video, setVideo] = useState<{ url: string; name: string } | null>(null)
  const exportSupported = videoExportAvailable()
  useEffect(() => () => { if (video) URL.revokeObjectURL(video.url) }, [video])
  const smoothing = useRef(smoothingMs)
  useEffect(() => { smoothing.current = smoothingMs }, [smoothingMs])

  useEffect(() => {
    const container = host.current!
    let disposed = false
    setModelStatus('Loading VRM character…')
    setModelError(false)
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true })
    } catch {
      setError('Could not start WebGL. Enable hardware acceleration or try another browser.')
      return
    }
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#141f2b')
    const camera = new THREE.PerspectiveCamera(43, 1, 0.1, 100)
    camera.position.set(0, 1.65, 4.7)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    container.appendChild(renderer.domElement)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(0, 1.35, 0)
    controls.enableDamping = true
    controls.enablePan = false
    controls.minDistance = 2.8
    controls.maxDistance = 8
    controls.maxPolarAngle = Math.PI / 2
    scene.add(new THREE.HemisphereLight(0xffffff, 0x354458, 3))
    const key = new THREE.DirectionalLight(0xffffff, 2.5)
    key.position.set(2, 4, 3)
    scene.add(key)
    scene.add(new THREE.GridHelper(10, 20, 0x527467, 0x293849))
    const robot = createRobot()
    let character: MotionCharacter & { update: (seconds: number) => void } = { ...robot, update: () => {} }
    let exportView: { renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; followFace: boolean; lastTarget: THREE.Vector3; lastFrameAt: number } | null = null
    const robotMotion = createMotionRig(character, 'robot')
    motion.attach(robotMotion, false)
    scene.add(character.root)
    const faceTarget = () => character.head.head.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, 0.08, 0))
    changeView.current = (close) => {
      controls.minDistance = close ? 0.55 : 2.8
      controls.target.copy(close ? faceTarget() : new THREE.Vector3(0, 1.35, 0))
      camera.position.copy(controls.target).add(close ? new THREE.Vector3(0, 0.02, 1) : new THREE.Vector3(0, 0.3, 4.7))
      controls.update()
    }
    const releaseExport = () => {
      exportView?.renderer.dispose()
      exportView?.renderer.forceContextLoss()
      exportView = null
      exporter.current = null
      controls.enabled = true
    }
    startExport.current = () => {
      if (!motion.beginExport(performance.now())) return
      setExportError(''); setExportPhase('exporting'); controls.enabled = false
      try {
        motion.exportFrame(0); motion.renderPlayback(performance.now()); character.update(0)
        const exportRenderer = new THREE.WebGLRenderer({ antialias: true })
        const exportCamera = camera.clone()
        const target = faceTarget()
        exportView = { renderer: exportRenderer, camera: exportCamera, followFace: closeup.current, lastTarget: target, lastFrameAt: performance.now() }
        exportRenderer.setPixelRatio(1)
        exportRenderer.setSize(VIDEO_WIDTH, VIDEO_HEIGHT, false)
        exportCamera.aspect = VIDEO_WIDTH / VIDEO_HEIGHT
        exportCamera.updateProjectionMatrix()
        if (closeup.current) exportCamera.position.add(target.clone().sub(controls.target))
        exportRenderer.render(scene, exportCamera)
        exporter.current = new VideoExporter(exportRenderer.domElement, motion.getSnapshot().durationMs, {
          finishing: () => { if (!disposed) setExportPhase('finishing') },
          release: releaseExport,
          complete: ({ blob, extension }) => {
            motion.finishExport('Video ready. Download it below the character.')
            if (!disposed) {
              setExportPhase('idle')
              setVideo({ url: URL.createObjectURL(blob), name: `mimic-animation-${new Date().toISOString().replace(/[:.]/g, '-')}.${extension}` })
            }
          },
          cancelled: () => {
            motion.finishExport('Video export cancelled. Your motion recording is still available.')
            if (!disposed) setExportPhase('idle')
          },
          failed: (message) => {
            motion.finishExport('Video export failed. Your motion recording is still available.')
            if (!disposed) { setExportPhase('idle'); setExportError(message) }
          },
        })
        if (exportView) exportView.lastFrameAt = performance.now()
      } catch (cause) {
        releaseExport()
        motion.finishExport('Video export failed. Your motion recording is still available.')
        setExportPhase('idle'); setExportError(cause instanceof Error ? cause.message : 'Could not start video export.')
      }
    }
    const onVisibility = () => {
      if (document.hidden && exporter.current) {
        exporter.current.cancel()
        setExportError('Export was cancelled when this page was hidden. Keep this page visible and try again.')
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    void loadVRMCharacter().then((loaded) => {
      if (disposed) { VRMUtils.deepDispose(loaded.root); return }
      scene.remove(character.root)
      VRMUtils.deepDispose(character.root)
      character = loaded
      motion.attach(createMotionRig(character, 'vrm'), true)
      scene.add(character.root)
      setModelStatus('VRM character ready')
      setFaceSupport(character.face.support)
      changeView.current(closeup.current)
    }).catch((cause) => {
      if (disposed) return
      setModelError(true)
      motion.attach(robotMotion, true)
      setModelStatus(`Could not load the VRM character. Using the robot. ${cause instanceof Error ? cause.message : ''}`)
      setFaceSupport(character.face.support)
    })
    const resize = new ResizeObserver(() => {
      const width = container.clientWidth
      const height = container.clientHeight
      camera.aspect = width / Math.max(height, 1)
      camera.updateProjectionMatrix()
      renderer.setSize(width, height)
    })
    resize.observe(container)
    let previousTime: number | null = null
    renderer.setAnimationLoop((time) => {
      const delta = previousTime === null ? 16 : time - previousTime
      previousTime = time
      const frame = pose.current
      if (exporter.current && exportView) {
        if (time - exportView.lastFrameAt > 1000) {
          exporter.current.cancel()
          setExportError('Export was interrupted by a long pause. Keep this page visible and try again.')
        } else {
          exportView.lastFrameAt = time
          motion.exportFrame(exporter.current.position(time))
        }
      }
      if (!motion.renderPlayback(time)) {
        updateLowerBodyRig(character.legs, frame?.legs, frame?.timestamp ?? -Infinity, time, delta, smoothing.current)
        updateTorsoRig(character.torso, frame?.torso?.pose ?? null, frame?.timestamp ?? -Infinity, time, delta, smoothing.current)
        updateHeadRig(character.head, frame?.head, time, delta, smoothing.current)
        updateFaceRig(character.face, frame?.face, time, delta)
        for (const side of ['left', 'right'] as const) {
          updateArmRig(character.arms[side], frame?.[side] ?? null, frame?.timestamp ?? -Infinity, time, delta, smoothing.current)
          updateHandRig(character.hands[side], frame?.hands?.[side], frame?.hands?.timestamp ?? -Infinity, time, delta, smoothing.current)
        }
        motion.capture(time)
      }
      character.update(delta / 1000)
      if (closeup.current) {
        const target = faceTarget()
        camera.position.add(target.clone().sub(controls.target))
        controls.target.copy(target)
      }
      controls.update()
      renderer.render(scene, camera)
      if (exporter.current && exportView) {
        if (exportView.followFace) {
          const target = faceTarget()
          exportView.camera.position.add(target.clone().sub(exportView.lastTarget))
          exportView.lastTarget.copy(target)
        }
        exportView.renderer.render(scene, exportView.camera)
        exporter.current.afterFrame(time)
      }
    })
    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', onVisibility)
      exporter.current?.cancel()
      startExport.current = () => {}
      motion.detach()
      changeView.current = () => {}
      resize.disconnect()
      renderer.setAnimationLoop(null)
      controls.dispose()
      VRMUtils.deepDispose(scene)
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [pose, motion])

  return <>
    <div className="scene" ref={host}>{error && <p className="scene-error" role="alert">{error}</p>}</div>
    {!error && <p className={`model-status ${modelError ? 'model-error' : ''}`} role={modelError ? 'alert' : 'status'} aria-label="Character loading">{modelStatus}</p>}
    {!error && faceSupport && <p className="model-status" aria-label="Character expressions">{faceSupport}</p>}
    {!error && <div className="scene-views" role="group" aria-label="Character view">
      <button className={faceCloseup ? 'secondary' : ''} disabled={state.mode === 'exporting'} aria-pressed={!faceCloseup} onClick={() => { closeup.current = false; setFaceCloseup(false); changeView.current(false) }}>Full body</button>
      <button className={faceCloseup ? '' : 'secondary'} disabled={state.mode === 'exporting'} aria-pressed={faceCloseup} onClick={() => { closeup.current = true; setFaceCloseup(true); changeView.current(true) }}>Face close-up</button>
    </div>}
    {!error && <section className="video-export" aria-label="Video export">
      <div className="motion-buttons">
        {exportPhase === 'idle' ? <button disabled={!state.ready || !state.hasClip || state.mode === 'recording' || calibrating || !exportSupported} onClick={() => startExport.current()}>Export video</button> : <button className="secondary" onClick={() => exporter.current?.cancel()}>Cancel export</button>}
        {video && exportPhase === 'idle' && <a className="download-video" href={video.url} download={video.name}>Download video</a>}
      </div>
      {exportPhase !== 'idle' ? <>
        <p role="status" aria-label="Video export status">{exportPhase === 'finishing' ? 'Finishing video…' : `Exporting ${Math.floor(100 * state.positionMs / Math.max(1, state.durationMs))}% · ${formatMotionTime(state.positionMs)} / ${formatMotionTime(state.durationMs)}`}</p>
        <progress aria-label="Video export progress" max={Math.max(1, state.durationMs)} value={state.positionMs} />
      </> : <p role="status" aria-label="Video export status">{video ? 'Video ready. Download it to keep a copy.' : 'Export the full recording in the selected view.'}</p>}
      <p>{exportSupported ? '1280 × 960 video · avatar scene only. Export takes about as long as your recording. Keep this page visible.' : 'Video export is unavailable in this browser. Try current Chrome.'}</p>
      {exportError && <p className="motion-error" role="alert">{exportError}</p>}
    </section>}
  </>
}
