import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { CameraCheck } from './components/CameraCheck'
import { ScenePreview } from './components/ScenePreview'
import { CalibrationPanel } from './components/CalibrationPanel'
import { TrackingIndicators } from './components/TrackingIndicators'
import { applyCalibration, CalibrationCapture } from './tracking/calibration'
import type { CalibrationFeedback, CalibrationProfile } from './tracking/calibration'
import type { ArmPoseFrame } from './tracking/armPose'
import { LegCalibrationCapture } from './tracking/legPose'
import type { LegCalibration, LegCalibrationFeedback } from './tracking/legPose'
import { MotionSession } from './recording/MotionSession'
import { MotionControls } from './components/MotionControls'

export function App() {
  const pose = useRef<ArmPoseFrame | null>(null)
  const [motion] = useState(() => new MotionSession())
  const motionState = useSyncExternalStore(motion.subscribe, motion.getSnapshot)
  const rawPose = useRef<ArmPoseFrame | null>(null)
  const profile = useRef<CalibrationProfile | null>(null)
  const capture = useRef<CalibrationCapture | null>(null)
  const legProfile = useRef<LegCalibration | null>(null)
  const legCapture = useRef<LegCalibrationCapture | null>(null)
  const [trackingFrame, setTrackingFrame] = useState<ArmPoseFrame | null>(null)
  const [stale, setStale] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [calibrated, setCalibrated] = useState(false)
  const [torsoCalibrated, setTorsoCalibrated] = useState(false)
  const [headCalibrated, setHeadCalibrated] = useState(false)
  const [legsCalibrated, setLegsCalibrated] = useState(false)
  const [legCapturing, setLegCapturing] = useState(false)
  const [legFeedback, setLegFeedback] = useState<LegCalibrationFeedback | null>(null)
  const [feedback, setFeedback] = useState<CalibrationFeedback | null>(null)
  const [armStatus, setArmStatus] = useState('Start the camera to connect your arms.')
  const [smoothingMs, setSmoothingMs] = useState(110)
  const applyCurrentPose = useCallback((frame: ArmPoseFrame | null) => {
    if (!frame) return null
    const result = applyCalibration(frame, profile.current)
    return frame.legs && legProfile.current ? { ...result, legs: { ...frame.legs, baseline: legProfile.current } } : result
  }, [])
  const onPose = useCallback((frame: ArmPoseFrame | null) => {
    rawPose.current = frame
    setTrackingFrame(frame)
    setStale(false)
    if (!frame) {
      motion.stopRecording(performance.now(), 'Camera stopped. Recording ready to replay.')
      capture.current = null
      profile.current = null
      legProfile.current = null
      legCapture.current = null
      setLegCapturing(false)
      setLegFeedback(null)
      setCapturing(false)
      setCalibrated(false)
      setTorsoCalibrated(false)
      setHeadCalibrated(false)
      setLegsCalibrated(false)
      setFeedback(null)
    } else if (capture.current) {
      const result = capture.current.push(frame, performance.now())
      setFeedback(result)
      if (result.profile) {
        profile.current = result.profile
        legProfile.current = result.profile.legs ?? null
        capture.current = null
        setCapturing(false)
        setCalibrated(true)
        setTorsoCalibrated(Boolean(result.profile.torso))
        setHeadCalibrated(Boolean(result.profile.head))
        setLegsCalibrated(Boolean(result.profile.legs))
      }
    }
    if (frame && legCapture.current) {
      const result = legCapture.current.push(frame.legs, frame.timestamp, performance.now())
      setLegFeedback(result)
      if (result.baseline) {
        legProfile.current = result.baseline
        legCapture.current = null
        setLegCapturing(false)
        setLegsCalibrated(true)
      }
    }
    pose.current = applyCurrentPose(frame)
    const count = Number(Boolean(frame?.left)) + Number(Boolean(frame?.right))
    setArmStatus(!frame ? 'Start the camera to connect your arms.'
      : count === 2 ? 'Both arms connected · mirror mode'
      : count === 1 ? 'One arm connected · show both elbows and wrists'
      : 'Show your shoulders, elbows, and wrists to connect.')
  }, [applyCurrentPose, motion])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (rawPose.current && performance.now() - rawPose.current.timestamp > 300) {
        setStale(true)
        motion.stopRecording(performance.now(), 'Camera frames paused. Recording ready to replay.')
        setArmStatus('Waiting for fresh camera frames…')
        if (capture.current) setFeedback(capture.current.reset('Waiting for fresh camera frames…'))
        if (legCapture.current) setLegFeedback(legCapture.current.reset('Waiting for fresh camera frames…'))
      }
    }, 150)
    return () => window.clearInterval(timer)
  }, [motion])

  function startCalibration() {
    if (!rawPose.current || performance.now() - rawPose.current.timestamp > 300) return
    capture.current = new CalibrationCapture()
    legCapture.current = null
    setLegCapturing(false)
    setLegFeedback(null)
    setFeedback(capture.current.reset())
    setCapturing(true)
  }

  function cancelCalibration() {
    capture.current = null
    setCapturing(false)
    setFeedback(null)
  }

  function startLegCalibration() {
    if (!rawPose.current || performance.now() - rawPose.current.timestamp > 300) return
    cancelCalibration()
    legCapture.current = new LegCalibrationCapture()
    setLegFeedback(legCapture.current.reset())
    setLegCapturing(true)
  }

  function cancelLegCalibration() {
    legCapture.current = null
    setLegCapturing(false)
    setLegFeedback(null)
  }

  function resetCalibration() {
    cancelCalibration()
    cancelLegCalibration()
    profile.current = null
    legProfile.current = null
    pose.current = rawPose.current
    setCalibrated(false)
    setTorsoCalibrated(false)
    setHeadCalibrated(false)
    setLegsCalibrated(false)
  }
  return <main>
    <header>
      <p className="eyebrow">MIMIC 3D / FULL BODY MIRRORING</p>
      <h1>Bring your movement to life.</h1>
      <p className="intro">Keep your whole body and both feet in view. Click Calibrate legs and stand still for two seconds, then lift one foot a little or bend your knees. Use Calibrate for arm alignment in a T-pose.</p>
    </header>
    <CalibrationPanel cameraReady={Boolean(trackingFrame) && !stale} locked={motionState.mode !== 'live'} capturing={capturing} calibrated={calibrated} torsoCalibrated={torsoCalibrated} headCalibrated={headCalibrated} legsCalibrated={legsCalibrated} feedback={feedback} onStart={startCalibration} onCancel={cancelCalibration} onReset={resetCalibration} legCapturing={legCapturing} legFeedback={legFeedback} onStartLegs={startLegCalibration} onCancelLegs={cancelLegCalibration} />
    <div className="workspace">
      <section className="panel" aria-labelledby="camera-title">
        <div className="panel-heading"><span className="number">01</span><h2 id="camera-title">Camera & body tracking</h2></div>
        <CameraCheck onPose={onPose} />
        <TrackingIndicators frame={trackingFrame} stale={stale} legBaseline={legProfile.current} />
      </section>
      <section className="panel" aria-labelledby="scene-title">
        <div className="panel-heading"><span className="number">02</span><h2 id="scene-title">Your movement, on the character</h2></div>
        <ScenePreview pose={pose} smoothingMs={smoothingMs} motion={motion} calibrating={capturing || legCapturing} />
        <MotionControls session={motion} state={motionState} cameraReady={Boolean(trackingFrame) && !stale} calibrating={capturing || legCapturing} />
        <div className="panel-footer"><p role="status" aria-label="Arm connection">{motionState.mode === 'exporting' ? 'Exporting saved character movement' : motionState.mode === 'playing' ? 'Playing saved character movement' : motionState.mode === 'paused' ? 'Saved character pose · playback paused' : armStatus}</p></div>
        <div className="scene-settings">
          <label htmlFor="smoothing">Movement smoothing <span>{smoothingMs} ms</span></label>
          <input id="smoothing" type="range" min="30" max="240" step="10" value={smoothingMs} disabled={motionState.mode === 'playing' || motionState.mode === 'paused' || motionState.mode === 'exporting'} onChange={(event) => setSmoothingMs(Number(event.target.value))} />
          <p>Lower responds faster. Higher reduces shaking. Drag the scene to orbit.</p>
          <p>For fingers, hold your hands at chest height, bring them closer to the camera, and slowly open and close them. Hand tracking starts automatically; no extra calibration is needed.</p>
          <p>For your face, move closer and look towards the camera. Blink, open your mouth, then smile. Facial expressions start automatically and work independently of body calibration.</p>
        </div>
      </section>
    </div>
    <footer>
      <p>Camera frames are processed in your browser. Motion recordings and avatar videos save locally. Webcam video and audio are never recorded or uploaded.</p>
      <p>Tracking regions work independently. Planted feet stay anchored for in-place movement; missing leg tracking gradually returns to standing.</p>
      <p>Sample character © 2022 pixiv Inc. · <a href="https://vrm.dev/licenses/1.0/" target="_blank" rel="noreferrer">VRM Public License 1.0</a></p>
    </footer>
  </main>
}
