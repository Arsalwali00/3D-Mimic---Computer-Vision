export const VIDEO_WIDTH = 1280
export const VIDEO_HEIGHT = 960
export const VIDEO_FPS = 30
const MAX_VIDEO_BYTES = 128 * 1024 * 1024
const MIME_TYPES = ['video/mp4', 'video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm']

export function chooseVideoMime(supported: (type: string) => boolean): string | null {
  return MIME_TYPES.find(supported) ?? null
}

export function videoExportAvailable() {
  return typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function' && typeof HTMLCanvasElement !== 'undefined' && typeof HTMLCanvasElement.prototype.captureStream === 'function' && Boolean(chooseVideoMime((type) => MediaRecorder.isTypeSupported(type)))
}

export interface ExportVideo { blob: Blob; extension: 'mp4' | 'webm' }
interface Callbacks {
  finishing: () => void
  complete: (video: ExportVideo) => void
  cancelled: () => void
  failed: (message: string) => void
  release: () => void
}

/** Records only the dedicated avatar canvas. The caller renders each pose. */
export class VideoExporter {
  private recorder: MediaRecorder
  private stream: MediaStream
  private chunks: Blob[] = []
  private bytes = 0
  private startedAt: number | null = null
  private timer: ReturnType<typeof setTimeout> | null = null
  private watchdog: ReturnType<typeof setTimeout> | null = null
  private closing = false
  private settled = false
  private resultDuration: number
  private callbacks: Callbacks

  constructor(canvas: HTMLCanvasElement, durationMs: number, callbacks: Callbacks) {
    this.callbacks = callbacks
    if (!videoExportAvailable()) throw new Error('Video export is unavailable in this browser. Try current Chrome.')
    this.resultDuration = durationMs
    this.stream = canvas.captureStream(VIDEO_FPS)
    const track = this.stream.getVideoTracks()[0]
    if (!track || this.stream.getAudioTracks().length) { this.stream.getTracks().forEach((t) => t.stop()); throw new Error('Could not create an avatar video stream.') }
    try {
      // A support probe can succeed even when a codec cannot initialize. Try the
      // supported alternatives before reporting failure, retaining the container.
      let recorder: MediaRecorder | undefined
      for (const mimeType of MIME_TYPES.filter((type) => MediaRecorder.isTypeSupported(type))) {
        try { recorder = new MediaRecorder(this.stream, { mimeType, videoBitsPerSecond: 4_000_000 }); break } catch { /* Try the next supported container/codec. */ }
      }
      if (!recorder) throw new Error('Could not initialize video encoding. Try current Chrome.')
      this.recorder = recorder
      recorder.onstart = () => { this.startedAt = performance.now() }
      recorder.ondataavailable = (event) => {
        if (this.settled || !event.data.size) return
        this.bytes += event.data.size
        if (this.bytes > MAX_VIDEO_BYTES) { this.fail('The video is too large to export here. Try a shorter recording.'); return }
        this.chunks.push(event.data)
      }
      recorder.onerror = () => this.fail('Video encoding failed. Your motion recording is still available; try exporting again.')
      recorder.onstop = () => this.complete()
      track.onended = () => { if (!this.closing && !this.settled) this.fail('The video stream stopped. Try exporting again.') }
      recorder.start(1000)
      this.watchdog = setTimeout(() => this.fail('Video export stopped responding. Try exporting again.'), durationMs + 30_000)
    } catch (error) {
      this.settled = true
      this.stream.getTracks().forEach((t) => t.stop())
      throw error
    }
  }

  position(now: number) { return this.startedAt === null ? 0 : Math.max(0, Math.min(this.resultDuration, now - this.startedAt)) }

  afterFrame(now: number) {
    if (this.closing || this.settled || this.startedAt === null || this.position(now) < this.resultDuration) return
    this.closing = true
    this.callbacks.finishing()
    // Let captureStream deliver the last rendered pose before finalizing. The
    // extra fraction of a second is a held end pose, never a truncated take.
    this.timer = setTimeout(() => {
      if (!this.settled && this.recorder.state !== 'inactive') this.recorder.stop()
    }, 60)
  }

  cancel() {
    if (this.settled) return
    this.settled = true
    this.cleanup()
    this.callbacks.cancelled()
  }

  private fail(message: string) {
    if (this.settled) return
    this.settled = true
    this.cleanup()
    this.callbacks.failed(message)
  }

  private complete() {
    if (this.settled) return
    if (!this.closing) { this.fail('Video export ended early. Try exporting again.'); return }
    const type = this.recorder.mimeType
    const blob = new Blob(this.chunks, { type })
    if (!blob.size) { this.fail('The exported video was empty. Try exporting again.'); return }
    this.settled = true
    this.cleanup()
    this.callbacks.complete({ blob, extension: type.includes('mp4') ? 'mp4' : 'webm' })
  }

  private cleanup() {
    if (this.timer !== null) clearTimeout(this.timer)
    if (this.watchdog !== null) clearTimeout(this.watchdog)
    this.recorder.ondataavailable = null; this.recorder.onstop = null; this.recorder.onerror = null; this.recorder.onstart = null
    try { if (this.recorder.state !== 'inactive') this.recorder.stop() } catch { /* The browser may already have ended the encoder. */ }
    this.stream.getTracks().forEach((track) => { track.onended = null; track.stop() })
    this.chunks = []
    this.callbacks.release()
  }
}
