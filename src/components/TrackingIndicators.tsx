import type { ArmPoseFrame, ArmTracking } from '../tracking/armPose'

function Indicator({ title, tracking, cameraOff, stale, torso = false, head = false, leg = false }: { title: string; tracking?: Pick<ArmTracking, 'quality' | 'reason'> & { confidence?: number }; cameraOff: boolean; stale: boolean; torso?: boolean; head?: boolean; leg?: boolean }) {
  const quality = cameraOff ? 'off' : stale ? 'missing' : tracking?.quality ?? 'missing'
  const label = quality === 'off' ? 'Camera off' : quality === 'missing' ? 'Not tracked' : quality === 'limited' ? 'Limited' : head ? 'Tracked' : 'Reliable'
  const reason = cameraOff ? `Start the camera to track ${head ? 'your head' : torso ? 'your torso' : leg ? 'this leg' : 'this arm'}` : stale ? 'Waiting for fresh camera frames' : tracking?.reason ?? (head ? 'Keep your face in view' : leg ? 'Show your hips, knees, and ankles' : 'Show your shoulders and hips')
  return <div className={`tracking-indicator quality-${quality} ${torso ? 'torso-indicator' : ''}`} aria-label={`${title} tracking`}>
    <div className="tracking-title"><strong>{title}</strong><span><i aria-hidden="true" />{label}</span></div>
    <p>{reason}</p>
    {typeof tracking?.confidence === 'number' && !stale && <small>Tracking confidence {Math.round(tracking.confidence * 100)}%</small>}
  </div>
}

export function TrackingIndicators({ frame, stale }: { frame: ArmPoseFrame | null; stale: boolean }) {
  return <div className="tracking-indicators" aria-label="Body tracking reliability">
    <Indicator title="Left arm" tracking={frame?.tracking.left} cameraOff={!frame} stale={stale} />
    <Indicator title="Right arm" tracking={frame?.tracking.right} cameraOff={!frame} stale={stale} />
    <Indicator title="Torso" tracking={frame?.torso?.tracking} cameraOff={!frame} stale={stale} torso />
    <Indicator title="Head" tracking={frame?.head?.tracking} cameraOff={!frame} stale={stale} head />
    <Indicator title="Left leg" tracking={frame?.legs?.left.tracking} cameraOff={!frame} stale={stale} leg />
    <Indicator title="Right leg" tracking={frame?.legs?.right.tracking} cameraOff={!frame} stale={stale} leg />
    <p className="tracking-note">Sides match the mirrored preview. Confidence reflects joint visibility.</p>
  </div>
}
