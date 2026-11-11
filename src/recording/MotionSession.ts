import { CAPTURE_FPS, MAX_DURATION_MS, MAX_FRAMES, parseMotionClip, sampleMotion } from './motionClip.ts'
import type { MotionClip } from './motionClip'
import type { MotionFrame, MotionRig } from './motionRig'

export interface MotionState {
  mode: 'live' | 'recording' | 'playing' | 'paused' | 'exporting'
  ready: boolean
  durationMs: number
  positionMs: number
  frameCount: number
  hasClip: boolean
  message: string
}

/** The render loop owns pose capture/application; React subscribes to its controls. */
export class MotionSession {
  private rig: MotionRig | null = null
  private clip: MotionClip | null = null
  private buffer: MotionFrame[] = []
  private startedAt = 0
  private anchorPosition = 0
  private anchorTime = 0
  private lastPublish = -Infinity
  private exportPosition = 0
  private restorePosition = 0
  private listeners = new Set<() => void>()
  private state: MotionState = { mode: 'live', ready: false, durationMs: 0, positionMs: 0, frameCount: 0, hasClip: false, message: 'Start the camera to record, or load a saved recording.' }
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  getSnapshot = () => this.state

  private publish(patch: Partial<MotionState>) {
    this.state = { ...this.state, ...patch }
    this.listeners.forEach((listener) => listener())
  }

  attach(rig: MotionRig, ready: boolean) {
    this.rig = rig
    if (this.clip && this.clip.character.id !== rig.id) this.clip = null
    this.publish({ ready, mode: 'live', hasClip: Boolean(this.clip), durationMs: this.clip?.durationMs ?? 0, positionMs: 0, frameCount: this.clip?.frames.length ?? 0 })
  }

  detach() { this.rig = null; this.publish({ ready: false }) }

  startRecording(now: number, cameraReady: boolean) {
    if (!this.rig || !this.state.ready || !cameraReady || !Number.isFinite(now)) return
    if (this.state.mode === 'recording' || this.state.mode === 'exporting') return
    if (this.state.mode !== 'live') this.rig.reset()
    this.startedAt = now
    this.buffer = []
    this.publish({ mode: 'recording', durationMs: 0, positionMs: 0, frameCount: 0, message: 'Recording body, hands, and face. Move naturally.' })
  }

  capture(now: number) {
    if (!this.rig || this.state.mode !== 'recording' || !Number.isFinite(now) || now < this.startedAt) return
    if (!this.buffer.length) { this.startedAt = now; this.buffer.push(this.rig.capture(0)); return }
    const elapsed = Math.min(MAX_DURATION_MS, now - this.startedAt)
    if (elapsed >= MAX_DURATION_MS || this.buffer.length >= MAX_FRAMES - 1) { this.stopRecording(this.startedAt + MAX_DURATION_MS, 'Two-minute limit reached. Recording ready.'); return }
    if (elapsed - this.buffer.at(-1)!.timeMs >= 1000 / CAPTURE_FPS) this.buffer.push(this.rig.capture(elapsed))
    if (now - this.lastPublish >= 100) {
      this.lastPublish = now
      this.publish({ durationMs: elapsed, positionMs: elapsed, frameCount: this.buffer.length })
    }
  }

  stopRecording(now: number, message = 'Recording ready. Press Play or drag the timeline.') {
    if (!this.rig || this.state.mode !== 'recording' || !Number.isFinite(now)) return
    const durationMs = Math.max(0, Math.min(MAX_DURATION_MS, now - this.startedAt))
    if (this.buffer.length && durationMs > this.buffer.at(-1)!.timeMs) this.buffer.push(this.rig.capture(durationMs))
    if (this.buffer.length >= 2 && durationMs > 0) {
      this.clip = { format: 'mimic-3d-motion', version: 1, createdAt: new Date().toISOString(), character: { id: this.rig.id, label: this.rig.label }, joints: [...this.rig.joints], durationMs, frames: this.buffer }
    } else message = 'Recording was too short. Record for a little longer.'
    this.buffer = []
    this.publish({ mode: this.clip ? 'paused' : 'live', hasClip: Boolean(this.clip), durationMs: this.clip?.durationMs ?? 0, positionMs: 0, frameCount: this.clip?.frames.length ?? 0, message })
  }

  play(now: number) {
    if (!this.clip || !this.state.ready || this.state.mode === 'recording' || this.state.mode === 'exporting' || !Number.isFinite(now)) return
    const positionMs = this.state.positionMs >= this.clip.durationMs ? 0 : this.state.positionMs
    this.anchorPosition = positionMs; this.anchorTime = now
    this.publish({ mode: 'playing', positionMs, message: 'Playing saved movement.' })
  }

  pause(now: number) {
    if (this.state.mode !== 'playing') return
    const positionMs = this.positionAt(now)
    this.publish({ mode: 'paused', positionMs, message: 'Playback paused. Drag the timeline to inspect a pose.' })
  }

  seek(timeMs: number) {
    if (!this.clip || this.state.mode === 'recording' || this.state.mode === 'exporting' || !Number.isFinite(timeMs)) return
    this.publish({ mode: 'paused', positionMs: Math.max(0, Math.min(this.clip.durationMs, timeMs)), message: 'Playback paused. Press Play to continue.' })
  }

  live() {
    if (this.state.mode === 'recording' || this.state.mode === 'exporting') return
    this.rig?.reset()
    this.publish({ mode: 'live', positionMs: 0, message: 'Live movement. Your saved recording is ready to play.' })
  }

  private positionAt(now: number) { return Math.max(0, Math.min(this.clip!.durationMs, this.anchorPosition + Math.max(0, now - this.anchorTime))) }

  beginExport(now: number): boolean {
    if (!this.clip || !this.rig || !this.state.ready || this.state.mode === 'recording' || this.state.mode === 'exporting') return false
    this.restorePosition = this.state.mode === 'playing' ? this.positionAt(now) : this.state.positionMs
    this.exportPosition = 0
    this.publish({ mode: 'exporting', positionMs: 0, message: 'Exporting the full recording as video.' })
    return true
  }

  exportFrame(timeMs: number) {
    if (this.state.mode !== 'exporting' || !this.clip || !Number.isFinite(timeMs)) return
    this.exportPosition = Math.max(0, Math.min(this.clip.durationMs, timeMs))
    if (Math.abs(this.exportPosition - this.state.positionMs) >= 100 || this.exportPosition === this.clip.durationMs) this.publish({ positionMs: this.exportPosition })
  }

  finishExport(message: string) {
    if (this.state.mode !== 'exporting') return
    this.publish({ mode: 'paused', positionMs: this.restorePosition, message })
  }

  /** Returns true when playback owns the character, including paused poses. */
  renderPlayback(now: number): boolean {
    if (!this.rig || !this.clip || (this.state.mode !== 'playing' && this.state.mode !== 'paused' && this.state.mode !== 'exporting')) return false
    const positionMs = this.state.mode === 'exporting' ? this.exportPosition : this.state.mode === 'playing' ? this.positionAt(now) : this.state.positionMs
    const sample = sampleMotion(this.clip, positionMs)
    this.rig.apply(sample.a, sample.b, sample.alpha)
    if (this.state.mode === 'playing') {
      if (positionMs >= this.clip.durationMs) this.publish({ mode: 'paused', positionMs, message: 'Playback finished. Press Play to replay.' })
      else if (now - this.lastPublish >= 100) { this.lastPublish = now; this.publish({ positionMs }) }
    }
    return true
  }

  load(text: string) {
    if (!this.rig || !this.state.ready) throw new Error('Wait until the character is ready before loading a recording.')
    if (this.state.mode === 'recording') throw new Error('Stop recording before loading another recording.')
    if (this.state.mode === 'exporting') throw new Error('Finish or cancel video export before loading another recording.')
    const clip = parseMotionClip(text)
    if (clip.character.id !== this.rig.id || clip.joints.length !== this.rig.joints.length || clip.joints.some((name, index) => name !== this.rig!.joints[index])) throw new Error('This recording uses a different character. Choose a recording made with the current character.')
    this.clip = clip
    this.publish({ mode: 'paused', hasClip: true, durationMs: clip.durationMs, positionMs: 0, frameCount: clip.frames.length, message: 'Recording loaded. Press Play or drag the timeline.' })
  }

  serialize(): string {
    if (!this.clip || this.state.mode === 'recording') throw new Error('Stop recording before saving.')
    return JSON.stringify(this.clip)
  }
}
