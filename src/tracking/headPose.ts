import { Euler, Matrix4, Object3D, Quaternion, Vector3 } from 'three'
import type { Landmark } from './armPose'

export interface HeadMeasurement {
  timestamp: number
  rotation: Quaternion | null
  tracking: { quality: 'reliable' | 'limited' | 'missing'; reason: string }
}

interface FaceMatrix { rows: number; columns: number; data: number[] }

export function missingHead(timestamp: number, reason = 'Keep your face in view'): HeadMeasurement {
  return { timestamp, rotation: null, tracking: { quality: 'missing', reason } }
}

export function readHeadPose(matrix: FaceMatrix | undefined, landmarks: readonly Landmark[], timestamp: number): HeadMeasurement {
  if (!Number.isFinite(timestamp) || !matrix || matrix.rows !== 4 || matrix.columns !== 4 || matrix.data.length !== 16 || !matrix.data.every(Number.isFinite)) return missingHead(timestamp)
  const points = [1, 10, 33, 152, 263].map((index) => landmarks[index])
  if (points.some((point) => !point || ![point.x, point.y, point.z].every(Number.isFinite))) return missingHead(timestamp)
  if (points.some((point) => point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1)) return missingHead(timestamp, 'Keep your whole face inside the camera view')
  const width = Math.max(...points.map((point) => point.x)) - Math.min(...points.map((point) => point.x))
  if (width < 0.03) return missingHead(timestamp, 'Move closer so your face is clearer')
  // MediaPipe's facial transform is column-major in a right-handed, Y-up camera
  // space. Discard translation and scale, then reflect rotation across camera X.
  const transform = new Matrix4().fromArray(matrix.data)
  const x = new Vector3().setFromMatrixColumn(transform, 0)
  const y = new Vector3().setFromMatrixColumn(transform, 1)
  const z = new Vector3().setFromMatrixColumn(transform, 2)
  const scales = [x.length(), y.length(), z.length()]
  if (Math.min(...scales) < 1e-6 || Math.max(...scales) / Math.min(...scales) > 1.15 || Math.abs(matrix.data[3]) > 1e-4 || Math.abs(matrix.data[7]) > 1e-4 || Math.abs(matrix.data[11]) > 1e-4 || Math.abs(matrix.data[15] - 1) > 1e-4) return missingHead(timestamp, 'Waiting for a stable face pose')
  x.normalize(); y.normalize(); z.normalize()
  if (Math.abs(x.dot(y)) > 0.03 || Math.abs(y.dot(z)) > 0.03 || Math.abs(z.dot(x)) > 0.03 || x.clone().cross(y).dot(z) < 0.95) return missingHead(timestamp, 'Waiting for a stable face pose')
  const rotation = new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, z)).normalize()
  rotation.set(rotation.x, -rotation.y, -rotation.z, rotation.w)
  const angles = new Euler().setFromQuaternion(rotation, 'YXZ')
  if (Math.abs(angles.y) > 85 * Math.PI / 180 || Math.abs(angles.x) > 75 * Math.PI / 180 || Math.abs(angles.z) > 65 * Math.PI / 180) return missingHead(timestamp, 'Turn back towards the camera')
  return { timestamp, rotation, tracking: { quality: width >= 0.08 ? 'reliable' : 'limited', reason: width >= 0.08 ? 'Face visible · head following' : 'Move closer for steadier head tracking' } }
}

export interface HeadRig {
  head: Object3D
  neck: Object3D | null
  target: Quaternion
  lastSeen: number
}

export function createHeadRig(head: Object3D, neck: Object3D | null = null): HeadRig {
  return { head, neck: neck && head.parent === neck ? neck : null, target: new Quaternion(), lastSeen: -Infinity }
}

export function updateHeadRig(rig: HeadRig, measurement: HeadMeasurement | undefined, now: number, deltaMs: number, smoothingMs: number) {
  if (measurement?.rotation && [measurement.rotation.x, measurement.rotation.y, measurement.rotation.z, measurement.rotation.w].every(Number.isFinite) && Number.isFinite(measurement.rotation.lengthSq()) && measurement.rotation.lengthSq() > 1e-8 && now >= measurement.timestamp && now - measurement.timestamp <= 300) {
    rig.target.copy(measurement.rotation).normalize()
    rig.lastSeen = measurement.timestamp
  }
  // A missing face relaxes to the current body's neutral head pose. A tracked
  // face supplies an absolute orientation, so torso lean isn't applied twice.
  const bodyParent = (rig.neck ?? rig.head).parent
  const bodyRotation = bodyParent?.getWorldQuaternion(new Quaternion()) ?? new Quaternion()
  const relative = now - rig.lastSeen > 450 ? new Quaternion() : bodyRotation.invert().multiply(rig.target)
  const angles = new Euler().setFromQuaternion(relative, 'YXZ')
  const limit = (value: number, degrees: number) => Math.max(-degrees * Math.PI / 180, Math.min(degrees * Math.PI / 180, value))
  angles.set(limit(angles.x, 35), limit(angles.y, 60), limit(angles.z, 30), 'YXZ')
  relative.setFromEuler(angles)
  const blend = 1 - Math.exp(-Math.max(0, Math.min(deltaMs, 50)) / Math.max(80, smoothingMs))
  if (rig.neck) rig.neck.quaternion.slerp(new Quaternion().slerp(relative, 0.35), blend)
  rig.head.quaternion.slerp(new Quaternion().slerp(relative, rig.neck ? 0.65 : 1), blend)
  const root = rig.neck ?? rig.head
  root.updateWorldMatrix(true, true)
}
