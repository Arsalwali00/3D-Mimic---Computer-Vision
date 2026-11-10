import type { CalibrationFeedback } from '../tracking/calibration'

interface Props {
  cameraReady: boolean
  capturing: boolean
  calibrated: boolean
  torsoCalibrated: boolean
  headCalibrated: boolean
  legsCalibrated: boolean
  feedback: CalibrationFeedback | null
  onStart: () => void
  onCancel: () => void
  onReset: () => void
}

export function CalibrationPanel({ cameraReady, capturing, calibrated, torsoCalibrated, headCalibrated, legsCalibrated, feedback, onStart, onCancel, onReset }: Props) {
  const parts = ['Arms', ...(torsoCalibrated ? ['torso'] : []), ...(headCalibrated ? ['head'] : []), ...(legsCalibrated ? ['legs'] : [])]
  const summary = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')}${parts.length > 2 ? ',' : ''} and ${parts.at(-1)}`
  return <section className={`calibration-card ${calibrated ? 'is-calibrated' : ''}`} aria-labelledby="calibration-title">
    <svg className="t-pose" viewBox="0 0 130 105" aria-hidden="true">
      <circle cx="65" cy="17" r="10" />
      <path d="M65 31v37m-51-29h102M65 68l-16 27m16-27 16 27" />
      <circle cx="14" cy="39" r="3" /><circle cx="116" cy="39" r="3" />
      <circle cx="38" cy="39" r="3" /><circle cx="92" cy="39" r="3" />
    </svg>
    <div className="calibration-copy">
      <h2 id="calibration-title">{capturing ? 'Hold your starting pose' : calibrated ? 'Starting pose calibrated' : 'Set your starting pose'}</h2>
      <p>{!cameraReady ? 'Start the camera with your whole body and both feet in view.' : calibrated && !capturing ? 'Alignment is saved for this camera session. Recalibrate if you move the camera or change your position.' : 'Stand straight with level feet and relaxed, straight knees. Look at the camera and hold both arms sideways. Keep your ankles visible for leg calibration.'}</p>
      {capturing && <>
        <div className="calibration-progress-label"><span>{feedback?.phase === 'holding' ? 'Hold still' : 'Waiting for a clear T-pose'}</span>{feedback?.phase === 'holding' && <span>{Math.max(1, Math.ceil(2 * (1 - feedback.progress)))} s remaining</span>}</div>
        <progress aria-label="Calibration hold" max="1" value={feedback?.progress ?? 0} />
        <p className="calibration-feedback" role="status">{feedback?.message ?? 'Get into the T-pose shown here.'}</p>
      </>}
      {!capturing && calibrated && <>
        <p className="calibration-feedback" role="status">{summary} calibrated. Move naturally.</p>
        {!legsCalibrated && <p>For leg movement, stand straight with both feet visible and still, then recalibrate.</p>}
        {!headCalibrated && <p>Look straight ahead and recalibrate with a clear face view to align your head.</p>}
      </>}
    </div>
    <div className="calibration-actions">
      {capturing ? <button className="secondary" onClick={onCancel}>Cancel calibration</button>
        : <button onClick={onStart} disabled={!cameraReady}>{calibrated ? 'Recalibrate' : 'Calibrate'}</button>}
      {calibrated && !capturing && <button className="text-button" onClick={onReset}>Reset calibration</button>}
    </div>
  </section>
}
