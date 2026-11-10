import { useCallback, useEffect, useRef, useState } from 'react'
import { DrawingUtils, FaceLandmarker, FilesetResolver, PoseLandmarker } from '@mediapipe/tasks-vision'
import type { FaceLandmarkerResult } from '@mediapipe/tasks-vision'
import { readArmPose } from '../tracking/armPose'
import { readTorsoPose } from '../tracking/torsoPose'
import type { ArmPoseFrame } from '../tracking/armPose'
import { missingHead, readHeadPose } from '../tracking/headPose'
import { readLowerBodyPose } from '../tracking/legPose'

export function CameraCheck({ onPose }: { onPose: (pose: ArmPoseFrame | null) => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const overlay = useRef<HTMLCanvasElement>(null)
  const stream = useRef<MediaStream | null>(null)
  const tracker = useRef<PoseLandmarker | null>(null)
  const faceTracker = useRef<FaceLandmarker | null>(null)
  const animation = useRef(0)
  const generation = useRef(0)
  const [status, setStatus] = useState('Camera is off')
  const [active, setActive] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const cleanup = useCallback(() => {
    cancelAnimationFrame(animation.current)
    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null
    try { tracker.current?.close() } catch { /* A failed task can already be disposed. */ }
    tracker.current = null
    try { faceTracker.current?.close() } catch { /* Always finish camera cleanup. */ }
    faceTracker.current = null
    if (video.current) video.current.srcObject = null
    const canvas = overlay.current
    canvas?.getContext('2d')?.clearRect(0, 0, canvas.width, canvas.height)
    onPose(null)
  }, [onPose])

  useEffect(() => () => { generation.current++; cleanup() }, [cleanup])

  async function start() {
    const session = ++generation.current
    setBusy(true)
    setError('')
    setStatus('Requesting camera access…')
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera access requires localhost or HTTPS.')
      const camera = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 480 }, audio: false })
      if (session !== generation.current) { camera.getTracks().forEach((track) => track.stop()); return }
      stream.current = camera
      const element = video.current!
      element.srcObject = camera
      await element.play()
      if (session !== generation.current) return
      setStatus('Loading body tracker…')
      const files = await FilesetResolver.forVisionTasks('/mediapipe/wasm')
      if (session !== generation.current) return
      const detector = await PoseLandmarker.createFromOptions(files, {
        baseOptions: { modelAssetPath: '/models/pose_landmarker_lite.task' },
        runningMode: 'VIDEO',
        numPoses: 1,
      })
      if (session !== generation.current) { detector.close(); return }
      tracker.current = detector
      let headFrame = missingHead(performance.now(), 'Face tracker unavailable. Run npm run setup:assets and restart the camera.')
      let facePoints: FaceLandmarkerResult['faceLandmarks'][number] = []
      setStatus('Loading face tracker…')
      try {
        const face = await FaceLandmarker.createFromOptions(files, {
          baseOptions: { modelAssetPath: '/models/face_landmarker.task' },
          runningMode: 'VIDEO',
          numFaces: 1,
          minFaceDetectionConfidence: 0.6,
          minFacePresenceConfidence: 0.6,
          minTrackingConfidence: 0.6,
          outputFacialTransformationMatrixes: true,
          outputFaceBlendshapes: false,
        })
        if (session !== generation.current) { face.close(); return }
        faceTracker.current = face
        headFrame = missingHead(performance.now())
      } catch {
        // Face setup is optional: a missing face asset must not disable body tracking.
        if (session !== generation.current) return
      }
      const canvas = overlay.current!
      const context = canvas.getContext('2d')!
      const drawing = new DrawingUtils(context)
      let previousTime = -1
      let previousInference = -Infinity
      setActive(true)

      const frame = () => {
        if (session !== generation.current) return
        try {
          const timestamp = performance.now()
          // Start with a modest inference rate. Move tracking into a worker when profiling warrants it.
          if (element.readyState >= 2 && element.currentTime !== previousTime && timestamp - previousInference >= 66) {
            previousTime = element.currentTime
            previousInference = timestamp
            canvas.width = element.videoWidth
            canvas.height = element.videoHeight
            const result = detector.detectForVideo(element, timestamp)
            const world = result.worldLandmarks[0] ?? []
            const image = result.landmarks[0] ?? []
            if (faceTracker.current) {
              try {
                const faces = faceTracker.current.detectForVideo(element, timestamp)
                facePoints = faces.faceLandmarks[0] ?? []
                headFrame = readHeadPose(faces.facialTransformationMatrixes[0], facePoints, timestamp)
              } catch {
                try { faceTracker.current.close() } catch { /* Body tracking remains available. */ }
                faceTracker.current = null
                facePoints = []
                headFrame = missingHead(timestamp, 'Face tracking stopped. Restart the camera to try again.')
              }
            }
            onPose({ ...readArmPose(world, image, timestamp), torso: readTorsoPose(world, image), head: headFrame, legs: readLowerBodyPose(world, image) })
            context.clearRect(0, 0, canvas.width, canvas.height)
            for (const landmarks of result.landmarks) {
              drawing.drawConnectors(landmarks, PoseLandmarker.POSE_CONNECTIONS, { color: '#a0e2ba', lineWidth: 3 })
              drawing.drawLandmarks(landmarks, { color: '#ffffff', radius: 3 })
            }
            if (facePoints.length) drawing.drawConnectors(facePoints, FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, { color: '#e6ce96', lineWidth: 1.5 })
            setStatus(result.landmarks.length ? 'Body detected · tracking active' : headFrame.rotation ? 'Face detected · head tracking active' : 'Tracking active · step into view')
          }
          animation.current = requestAnimationFrame(frame)
        } catch (cause) {
          cleanup()
          setActive(false)
          setStatus('Tracking stopped')
          setError(cause instanceof Error ? cause.message : 'Tracking failed. Try starting again.')
        }
      }
      frame()
    } catch (cause) {
      if (session !== generation.current) return
      cleanup()
      setActive(false)
      setStatus('Setup needs attention')
      setError(cause instanceof Error ? cause.message : 'Could not start the camera or tracker.')
    } finally {
      if (session === generation.current) setBusy(false)
    }
  }

  function stop() {
    generation.current++
    cleanup()
    setActive(false)
    setBusy(false)
    setStatus('Camera is off')
  }

  return <>
    <div className="camera-stage">
      <video ref={video} autoPlay muted playsInline />
      <canvas ref={overlay} />
      {!active && !busy && <p className="camera-hint">Start the camera to check body tracking</p>}
    </div>
    <div className="panel-footer">
      <p role="status">{status}</p>
      {active || busy
        ? <button onClick={stop}>{busy ? 'Cancel' : 'Stop camera'}</button>
        : <button onClick={() => void start()}>Start camera</button>}
    </div>
    {error && <p className="error" role="alert">{error} Check camera permissions and run <code>npm run setup:assets</code> if tracking assets are missing.</p>}
  </>
}
