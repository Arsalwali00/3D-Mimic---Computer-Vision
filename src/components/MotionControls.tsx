import { useRef, useState } from 'react'
import { MAX_FILE_BYTES } from '../recording/motionClip'
import type { MotionSession, MotionState } from '../recording/MotionSession'

export function formatMotionTime(timeMs: number) {
  const tenths = Math.floor(timeMs / 100 + 1e-7)
  return `${Math.floor(tenths / 600).toString().padStart(2, '0')}:${Math.floor(tenths / 10 % 60).toString().padStart(2, '0')}.${tenths % 10}`
}

export function MotionControls({ session, state, cameraReady, calibrating }: { session: MotionSession; state: MotionState; cameraReady: boolean; calibrating: boolean }) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const exporting = state.mode === 'exporting'
  const blocked = loading || exporting
  const recording = state.mode === 'recording', playing = state.mode === 'playing'
  const review = state.mode === 'playing' || state.mode === 'paused'
  async function load(file: File | undefined) {
    if (!file) return
    setError(''); setLoading(true)
    try {
      if (file.size > MAX_FILE_BYTES) throw new Error('Choose a recording smaller than 15 MB.')
      session.load(await file.text())
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not load this recording.') }
    finally { setLoading(false); if (fileInput.current) fileInput.current.value = '' }
  }
  function save() {
    setError('')
    try {
      const url = URL.createObjectURL(new Blob([session.serialize()], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url; link.download = `mimic-motion-${new Date().toISOString().replace(/[:.]/g, '-')}.json`
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not save this recording.') }
  }
  return <section className={`motion-controls ${recording ? 'is-recording' : ''}`} aria-labelledby="motion-title">
    <div className="motion-heading"><h2 id="motion-title">Record & replay</h2><span className="motion-source">{exporting ? 'Exporting video' : recording ? '● Recording' : review ? 'Saved movement' : 'Live movement'}</span></div>
    <div className="motion-buttons">
      <button disabled={!state.ready || blocked || calibrating || (!recording && !cameraReady)} onClick={() => { setError(''); if (recording) session.stopRecording(performance.now()); else session.startRecording(performance.now(), cameraReady) }}>{recording ? 'Stop recording' : 'Record'}</button>
      <button className="secondary" disabled={!state.hasClip || recording || blocked || !state.ready || calibrating} onClick={() => playing ? session.pause(performance.now()) : session.play(performance.now())}>{playing ? 'Pause' : 'Play'}</button>
      <button className="secondary" disabled={!review || blocked} onClick={() => session.live()}>Return to live</button>
      <button className="secondary" disabled={!state.hasClip || recording || blocked} onClick={save}>Save recording</button>
      <button className="secondary" disabled={!state.ready || recording || blocked || calibrating} onClick={() => fileInput.current?.click()}>{loading ? 'Loading…' : 'Load recording'}</button>
      <input ref={fileInput} aria-label="Load motion recording file" type="file" accept=".json,application/json" hidden onChange={(event) => void load(event.target.files?.[0])} />
    </div>
    <div className="motion-timeline-label"><label htmlFor="motion-timeline">{recording ? 'Recording duration' : 'Playback position'}</label><output htmlFor="motion-timeline" aria-label="Recording time">{formatMotionTime(state.positionMs)} / {formatMotionTime(state.durationMs)}</output></div>
    <input id="motion-timeline" aria-label="Playback position" aria-valuetext={`${formatMotionTime(state.positionMs)} of ${formatMotionTime(state.durationMs)}`} type="range" min="0" max={Math.max(1, state.durationMs)} step="1" value={state.positionMs} disabled={!state.hasClip || recording || blocked || calibrating} onChange={(event) => session.seek(Number(event.target.value))} />
    <p className="motion-message" role="status" aria-label="Recording status">{loading ? 'Loading recording…' : state.message}</p>
    {!cameraReady && !review && !recording && !exporting && <p>Start the camera to record. You can load and replay saved movement with the camera off.</p>}
    <p>Up to 2 minutes per recording. Save downloads motion data to your device; recordings stay in this page until you reload.</p>
    {error && <p className="motion-error" role="alert">{error}</p>}
  </section>
}
