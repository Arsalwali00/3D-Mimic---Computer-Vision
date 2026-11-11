import type { ArmPoseFrame, ArmTracking } from '../tracking/armPose'
import { legKneeBend } from '../tracking/legPose'
import type { LegBaseline, LegCalibration, LegMeasurement } from '../tracking/legPose'
import type { HandMeasurement } from '../tracking/handPose'
import type { FaceMeasurement } from '../tracking/faceExpressions'

function FaceIndicator({ face, cameraOff, stale }: { face?: FaceMeasurement; cameraOff: boolean; stale: boolean }) {
  const quality = cameraOff ? 'off' : stale ? 'missing' : face?.tracking.quality ?? 'missing'
  const active = quality === 'reliable' || quality === 'limited'
  return <div className={`tracking-indicator face-indicator quality-${quality}`} aria-label="Facial expressions tracking">
    <div className="tracking-title"><strong>Facial expressions</strong><span><i aria-hidden="true" />{quality === 'off' ? 'Camera off' : quality === 'missing' ? 'Not tracked' : quality === 'limited' ? 'Limited' : 'Following'}</span></div>
    <p>{cameraOff ? 'Start the camera, then blink, open your mouth, and smile' : stale ? 'Waiting for fresh camera frames' : face?.tracking.reason ?? 'Keep your eyes and mouth in view'}</p>
    {active && face?.pose && <div className="face-meters">
      {([['blinkLeft', 'Left eye closure'], ['blinkRight', 'Right eye closure'], ['mouthOpen', 'Mouth opening'], ['smile', 'Smile']] as const).map(([key, label]) => <label key={key}>{label}<meter aria-label={label} min="0" max="1" value={face.pose![key]} /></label>)}
    </div>}
  </div>
}

function HandIndicator({ title, hand, cameraOff, stale }: { title: string; hand?: HandMeasurement; cameraOff: boolean; stale: boolean }) {
  const quality = cameraOff ? 'off' : stale ? 'missing' : hand?.tracking.quality ?? 'missing'
  return <div className={`tracking-indicator quality-${quality}`} aria-label={`${title} tracking`}>
    <div className="tracking-title"><strong>{title}</strong><span><i aria-hidden="true" />{quality === 'off' ? 'Camera off' : quality === 'missing' ? 'Not tracked' : quality === 'limited' ? 'Limited' : 'Following'}</span></div>
    <p>{cameraOff ? 'Start the camera to track your wrist and fingers' : stale ? 'Waiting for fresh camera frames' : hand?.tracking.reason ?? 'Show your whole hand with fingers in view'}</p>
  </div>
}

function Indicator({ title, tracking, cameraOff, stale, torso = false, head = false }: { title: string; tracking?: Pick<ArmTracking, 'quality' | 'reason'> & { confidence?: number }; cameraOff: boolean; stale: boolean; torso?: boolean; head?: boolean }) {
  const quality = cameraOff ? 'off' : stale ? 'missing' : tracking?.quality ?? 'missing'
  const label = quality === 'off' ? 'Camera off' : quality === 'missing' ? 'Not tracked' : quality === 'limited' ? 'Limited' : head ? 'Tracked' : 'Reliable'
  const reason = cameraOff ? `Start the camera to track ${head ? 'your head' : torso ? 'your torso' : 'this arm'}` : stale ? 'Waiting for fresh camera frames' : tracking?.reason ?? (head ? 'Keep your face in view' : 'Show your shoulders and hips')
  return <div className={`tracking-indicator quality-${quality} ${torso ? 'torso-indicator' : ''}`} aria-label={`${title} tracking`}>
    <div className="tracking-title"><strong>{title}</strong><span><i aria-hidden="true" />{label}</span></div>
    <p>{reason}</p>
    {typeof tracking?.confidence === 'number' && !stale && <small>Tracking confidence {Math.round(tracking.confidence * 100)}%</small>}
  </div>
}

function LegIndicator({ side, measurement, baseline, cameraOff, stale }: { side: 'left' | 'right'; measurement?: LegMeasurement; baseline?: LegBaseline; cameraOff: boolean; stale: boolean }) {
  const title = `${side === 'left' ? 'Left' : 'Right'} leg`
  const quality = cameraOff ? 'off' : stale ? 'missing' : measurement?.tracking.quality ?? 'missing'
  const detected = quality === 'reliable' || quality === 'limited'
  const needsCalibration = detected && !baseline
  const label = quality === 'off' ? 'Camera off' : quality === 'missing' ? 'Not tracked' : needsCalibration ? 'Needs calibration' : quality === 'limited' ? 'Limited' : 'Following'
  const bend = measurement?.pose && baseline ? Math.max(0, Math.round(legKneeBend(measurement.pose) - (baseline.kneeBend ?? 0))) : null
  const reason = cameraOff ? 'Start the camera with both feet in view' : stale ? 'Waiting for fresh camera frames' : needsCalibration ? 'Joints detected. Click Calibrate legs to enable movement.' : measurement?.tracking.reason ?? 'Show your hip, knee, and ankle'
  return <div className={`tracking-indicator leg-${side} quality-${needsCalibration ? 'limited' : quality}`} aria-label={`${title} tracking`}>
    <div className="tracking-title"><strong>{title}</strong><span><i aria-hidden="true" />{label}</span></div>
    <p>{reason}</p>
    {detected && typeof measurement?.tracking.confidence === 'number' && <small>Joint visibility {Math.round(measurement.tracking.confidence * 100)}%{bend !== null ? ` · Knee bend ${bend}°` : ''}</small>}
  </div>
}

export function TrackingIndicators({ frame, stale, legBaseline }: { frame: ArmPoseFrame | null; stale: boolean; legBaseline: LegCalibration | null }) {
  return <div className="tracking-indicators" aria-label="Body tracking reliability">
    <LegIndicator side="left" measurement={frame?.legs?.left} baseline={legBaseline?.left} cameraOff={!frame} stale={stale} />
    <LegIndicator side="right" measurement={frame?.legs?.right} baseline={legBaseline?.right} cameraOff={!frame} stale={stale} />
    <HandIndicator title="Left hand" hand={frame?.hands?.left} cameraOff={!frame} stale={stale} />
    <HandIndicator title="Right hand" hand={frame?.hands?.right} cameraOff={!frame} stale={stale} />
    <FaceIndicator face={frame?.face} cameraOff={!frame} stale={stale} />
    <Indicator title="Left arm" tracking={frame?.tracking.left} cameraOff={!frame} stale={stale} />
    <Indicator title="Right arm" tracking={frame?.tracking.right} cameraOff={!frame} stale={stale} />
    <Indicator title="Torso" tracking={frame?.torso?.tracking} cameraOff={!frame} stale={stale} torso />
    <Indicator title="Head" tracking={frame?.head?.tracking} cameraOff={!frame} stale={stale} head />
    <p className="tracking-note">Blue = left leg. Gold = right leg. Sides match the mirrored preview. Visibility scores do not measure movement accuracy.</p>
  </div>
}
