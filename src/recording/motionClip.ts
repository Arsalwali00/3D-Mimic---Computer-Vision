import type { MotionFrame } from './motionRig'

export const MAX_DURATION_MS = 120_000
export const CAPTURE_FPS = 30
export const MAX_FRAMES = CAPTURE_FPS * MAX_DURATION_MS / 1000 + 2
export const MAX_FILE_BYTES = 15 * 1024 * 1024
export interface MotionClip {
  format: 'mimic-3d-motion'
  version: 1
  createdAt: string
  character: { id: string; label: string }
  joints: string[]
  durationMs: number
  frames: MotionFrame[]
}

const fail = (message: string): never => { throw new Error(message) }
const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const tuple = (value: unknown, count: number, bound: number): value is number[] => Array.isArray(value) && value.length === count && value.every((n) => finite(n) && Math.abs(n) <= bound)

/** Validate untrusted files and copy only the fields used by playback. */
export function parseMotionClip(text: string): MotionClip {
  if (new TextEncoder().encode(text).length > MAX_FILE_BYTES) fail('Choose a recording smaller than 15 MB.')
  let value: unknown
  try { value = JSON.parse(text) } catch { return fail('This file is not valid JSON. Choose a saved Mimic 3D recording.') }
  if (!record(value) || value.format !== 'mimic-3d-motion' || value.version !== 1) fail('Unsupported recording format. Choose a Mimic 3D motion recording (version 1).')
  const data = value as Record<string, unknown>
  if (typeof data.createdAt !== 'string' || data.createdAt.length > 40 || !Number.isFinite(Date.parse(data.createdAt))) fail('The recording date is invalid.')
  if (!record(data.character) || typeof data.character.id !== 'string' || !/^(vrm|robot)-[a-f0-9]{1,8}$/.test(data.character.id) || typeof data.character.label !== 'string' || data.character.label.length > 80) fail('The recording character is invalid.')
  if (!Array.isArray(data.joints) || data.joints.length < 1 || data.joints.length > 80 || data.joints.some((name) => typeof name !== 'string' || !/^[A-Za-z][A-Za-z0-9]{0,39}$/.test(name)) || new Set(data.joints).size !== data.joints.length) fail('The recording joints are invalid.')
  if (!finite(data.durationMs) || data.durationMs <= 0 || data.durationMs > MAX_DURATION_MS) fail('Recording duration must be between zero and two minutes.')
  if (!Array.isArray(data.frames) || data.frames.length < 2 || data.frames.length > MAX_FRAMES) fail('The recording has an invalid number of frames.')
  const joints = data.joints as string[], durationMs = data.durationMs as number
  let previous = -1
  const frames: MotionFrame[] = (data.frames as unknown[]).map((raw) => {
    if (!record(raw) || !finite(raw.timeMs) || raw.timeMs <= previous || raw.timeMs < 0 || raw.timeMs > durationMs) return fail('Recording frame times must increase within the duration.')
    const timeMs = raw.timeMs
    previous = timeMs
    if (!Array.isArray(raw.rotations) || raw.rotations.length !== joints.length || raw.rotations.some((q) => !tuple(q, 4, 1.001) || Math.abs(Math.hypot(...q) - 1) > 0.01)) return fail('The recording contains an invalid joint rotation.')
    if (!tuple(raw.pelvis, 3, 10) || !tuple(raw.face, 4, 1) || raw.face.some((n) => n < 0)) return fail('The recording contains an invalid body position or facial expression.')
    return { timeMs, rotations: raw.rotations.map((q: number[]) => {
      const length = Math.hypot(...q)
      return q.map((n) => n / length) as MotionFrame['rotations'][number]
    }), pelvis: [...raw.pelvis] as MotionFrame['pelvis'], face: [...raw.face] as MotionFrame['face'] }
  })
  if (frames[0].timeMs !== 0 || frames.at(-1)!.timeMs !== durationMs) fail('The recording must include its start and end frames.')
  const character = data.character as { id: string; label: string }
  return { format: 'mimic-3d-motion', version: 1, createdAt: data.createdAt as string, character: { id: character.id, label: character.label }, joints: [...joints], durationMs, frames }
}

export function sampleMotion(clip: MotionClip, timeMs: number) {
  const time = Math.max(0, Math.min(clip.durationMs, timeMs))
  let low = 0, high = clip.frames.length - 1
  while (low + 1 < high) {
    const middle = (low + high) >>> 1
    if (clip.frames[middle].timeMs <= time) low = middle
    else high = middle
  }
  const a = clip.frames[low], b = clip.frames[high]
  return { a, b, alpha: (time - a.timeMs) / (b.timeMs - a.timeMs) }
}
