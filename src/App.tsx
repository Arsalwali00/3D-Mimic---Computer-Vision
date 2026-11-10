import { useCallback, useEffect, useRef, useState } from 'react'
import { CameraCheck } from './components/CameraCheck'
import { ScenePreview } from './components/ScenePreview'
import { CalibrationPanel } from './components/CalibrationPanel'
import { TrackingIndicators } from './components/TrackingIndicators'
import { applyCalibration, CalibrationCapture } from './tracking/calibration'
import type { CalibrationFeedback, CalibrationProfile } from './tracking/calibration'
import type { ArmPoseFrame } from './tracking/armPose'

export function App() {
  const pose = useRef<ArmPoseFrame | null>(null)
  const rawPose = useRef<ArmPoseFrame | null>(null)
  const profile = useRef<CalibrationProfile | null>(null)
  const capture = useRef<CalibrationCapture | null>(null)
  const [trackingFrame, setTrackingFrame] = useState<ArmPoseFrame | null>(null)
  const [stale, setStale] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [calibrated, setCalibrated] = useState(false)
  const [torsoCalibrated, setTorsoCalibrated] = useState(false)
  const [headCalibrated, setHeadCalibrated] = useState(false)
  const [legsCalibrated, setLegsCalibrated] = useState(false)
  const [feedback, setFeedback] = useState<CalibrationFeedback | null>(null)
  const [armStatus, setArmStatus] = useState('Start the camera to connect your arms.')
  const [smoothingMs, setSmoothingMs] = useState(110)
  const onPose = useCallback((frame: ArmPoseFrame | null) => {
    rawPose.current = frame
    setTrackingFrame(frame)
    setStale(false)
    if (!frame) {
      capture.current = null
      profile.current = null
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
        capture.current = null
        setCapturing(false)
        setCalibrated(true)
        setTorsoCalibrated(Boolean(result.profile.torso))
        setHeadCalibrated(Boolean(result.profile.head))
        setLegsCalibrated(Boolean(result.profile.legs))
      }
    }
    pose.current = frame ? applyCalibration(frame, profile.current) : null
    const count = Number(Boolean(frame?.left)) + Number(Boolean(frame?.right))
    setArmStatus(!frame ? 'Start the camera to connect your arms.'
      : count === 2 ? 'Both arms connected · mirror mode'
      : count === 1 ? 'One arm connected · show both elbows and wrists'
      : 'Show your shoulders, elbows, and wrists to connect.')
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (rawPose.current && performance.now() - rawPose.current.timestamp > 300) {
        setStale(true)
        setArmStatus('Waiting for fresh camera frames…')
        if (capture.current) setFeedback(capture.current.reset('Waiting for fresh camera frames…'))
      }
    }, 150)
    return () => window.clearInterval(timer)
  }, [])

  function startCalibration() {
    if (!rawPose.current || performance.now() - rawPose.current.timestamp > 300) return
    capture.current = new CalibrationCapture()
    setFeedback(capture.current.reset())
    setCapturing(true)
  }

  function cancelCalibration() {
    capture.current = null
    setCapturing(false)
    setFeedback(null)
  }

  function resetCalibration() {
    cancelCalibration()
    profile.current = null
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
      <p className="intro">Move your arms, lean, bend your knees, or lift a leg. Keep your whole body and both feet in view. Calibrate standing straight before trying small squats and in-place leg lifts.</p>
    </header>
    <CalibrationPanel cameraReady={Boolean(trackingFrame) && !stale} capturing={capturing} calibrated={calibrated} torsoCalibrated={torsoCalibrated} headCalibrated={headCalibrated} legsCalibrated={legsCalibrated} feedback={feedback} onStart={startCalibration} onCancel={cancelCalibration} onReset={resetCalibration} />
    <div className="workspace">
      <section className="panel" aria-labelledby="camera-title">
        <div className="panel-heading"><span className="number">01</span><h2 id="camera-title">Camera & body tracking</h2></div>
        <CameraCheck onPose={onPose} />
        <TrackingIndicators frame={trackingFrame} stale={stale} />
      </section>
      <section className="panel" aria-labelledby="scene-title">
        <div className="panel-heading"><span className="number">02</span><h2 id="scene-title">Your movement, on the character</h2></div>
        <ScenePreview pose={pose} smoothingMs={smoothingMs} />
        <div className="panel-footer"><p role="status" aria-label="Arm connection">{armStatus}</p></div>
        <div className="scene-settings">
          <label htmlFor="smoothing">Movement smoothing <span>{smoothingMs} ms</span></label>
          <input id="smoothing" type="range" min="30" max="240" step="10" value={smoothingMs} onChange={(event) => setSmoothingMs(Number(event.target.value))} />
          <p>Lower responds faster. Higher reduces shaking. Drag the scene to orbit.</p>
        </div>
      </section>
    </div>
    <footer>
      <p>Camera frames are processed in your browser. This starter does not record or upload video.</p>
      <p>Tracking regions work independently. Planted feet stay anchored for in-place movement; missing leg tracking gradually returns to standing.</p>
      <p>Sample character © 2022 pixiv Inc. · <a href="https://vrm.dev/licenses/1.0/" target="_blank" rel="noreferrer">VRM Public License 1.0</a></p>
    </footer>
  </main>
}
