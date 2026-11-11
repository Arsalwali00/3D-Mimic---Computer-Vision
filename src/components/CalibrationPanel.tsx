import type { CalibrationFeedback } from '../tracking/calibration'
import type { LegCalibrationFeedback } from '../tracking/legPose'

interface Props {
  cameraReady: boolean
  locked?: boolean
  capturing: boolean
  calibrated: boolean
  torsoCalibrated: boolean
  headCalibrated: boolean
  legsCalibrated: boolean
  feedback: CalibrationFeedback | null
  onStart: () => void
  onCancel: () => void
  onReset: () => void
  legCapturing: boolean
  legFeedback: LegCalibrationFeedback | null
  onStartLegs: () => void
  onCancelLegs: () => void
}

export function CalibrationPanel({ cameraReady, locked = false, capturing, calibrated, torsoCalibrated, headCalibrated, legsCalibrated, feedback, onStart, onCancel, onReset, legCapturing, legFeedback, onStartLegs, onCancelLegs }: Props) {
  const anyCalibrated = calibrated || legsCalibrated
  const active = capturing || legCapturing
  const current = legCapturing ? legFeedback : feedback
  const parts = [...(calibrated ? ['Arms'] : []), ...(torsoCalibrated ? ['torso'] : []), ...(headCalibrated ? ['head'] : []), ...(legsCalibrated ? [calibrated ? 'legs' : 'Legs'] : [])]
  const summary = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')}${parts.length > 2 ? ',' : ''} and ${parts.at(-1)}`
  return <section className={`calibration-card ${anyCalibrated ? 'is-calibrated' : ''}`} aria-labelledby="calibration-title">
    <svg className="t-pose" viewBox="0 0 130 105" aria-hidden="true">
      <circle cx="65" cy="17" r="10" />
      <path d={!capturing ? 'M65 31v37m-6-33-15 27m27-27 15 27M65 68l-13 27m13-27 13 27M42 97h17m12 0h17' : 'M65 31v37m-51-29h102M65 68l-16 27m16-27 16 27'} />
      {capturing && <><circle cx="14" cy="39" r="3" /><circle cx="116" cy="39" r="3" /><circle cx="38" cy="39" r="3" /><circle cx="92" cy="39" r="3" /></>}
    </svg>
    <div className="calibration-copy">
      <h2 id="calibration-title">{legCapturing ? 'Stand still to calibrate your legs' : capturing ? 'Hold your starting pose' : anyCalibrated ? 'Starting pose calibrated' : 'Set your starting pose'}</h2>
      <p>{legCapturing ? 'Stand normally with both feet flat on the floor. Keep your knees and ankles visible. Your arms can stay down.' : !cameraReady ? 'Start the camera with your whole body and both feet in view.' : anyCalibrated && !capturing ? 'Alignment is saved for this camera session. Recalibrate if you move the camera or change your position.' : 'Use Calibrate for the full T-pose, or Calibrate legs to set up only your legs while standing normally.'}</p>
      {active && <>
        <div className="calibration-progress-label"><span>{current?.phase === 'holding' ? 'Hold still' : legCapturing ? 'Waiting for both legs' : 'Waiting for a clear T-pose'}</span>{current?.phase === 'holding' && <span>{Math.max(1, Math.ceil(2 * (1 - current.progress)))} s remaining</span>}</div>
        <progress aria-label={legCapturing ? 'Leg calibration hold' : 'Calibration hold'} max="1" value={current?.progress ?? 0} />
        <p className="calibration-feedback" role="status">{current?.message ?? 'Hold the starting pose.'}</p>
      </>}
      {!active && anyCalibrated && <>
        <p className="calibration-feedback" role="status">{summary} calibrated. Move naturally.</p>
        {!legsCalibrated && <p>Click Calibrate legs and stand normally with both feet visible to enable leg movement.</p>}
        {legsCalibrated && <p>Both legs are ready. Lift one foot a few centimetres, then put it down.</p>}
        {calibrated && !headCalibrated && <p>Look straight ahead and recalibrate with a clear face view to align your head.</p>}
      </>}
    </div>
    <div className="calibration-actions">
      {active ? <button className="secondary" onClick={legCapturing ? onCancelLegs : onCancel}>Cancel calibration</button>
        : <><button onClick={onStartLegs} disabled={!cameraReady || locked}>Calibrate legs</button><button className="secondary" onClick={onStart} disabled={!cameraReady || locked}>{calibrated ? 'Recalibrate' : 'Calibrate'}</button></>}
      {anyCalibrated && !active && <button className="text-button" onClick={onReset} disabled={locked}>Reset calibration</button>}
    </div>
  </section>
}
