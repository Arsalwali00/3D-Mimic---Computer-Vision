import { cp, mkdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = new URL('../', import.meta.url)
// Fixed model revision; npm lockfile pins the matching MediaPipe JS and WASM.
const models = [
  { file: 'pose_landmarker_lite.task', label: 'Pose Landmarker Lite', url: 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task' },
  { file: 'face_landmarker.task', label: 'Face Landmarker', url: 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task' },
  { file: 'hand_landmarker.task', label: 'Hand Landmarker', url: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task' },
]

await mkdir(new URL('public/models/', root), { recursive: true })
await mkdir(new URL('public/mediapipe/', root), { recursive: true })
await cp(new URL('node_modules/@mediapipe/tasks-vision/wasm/', root), new URL('public/mediapipe/wasm/', root), { recursive: true })

for (const model of models) {
  const modelPath = new URL(`public/models/${model.file}`, root)
  try {
    const existing = await stat(modelPath)
    if (existing.size < 1_000_000) throw new Error('Incomplete model')
    console.log(`${model.label} already available.`)
  } catch {
    console.log(`Downloading MediaPipe ${model.label} (model revision 1)...`)
    const response = await fetch(model.url, { signal: AbortSignal.timeout(120_000) })
    if (!response.ok) throw new Error(`Model download failed: HTTP ${response.status}`)
    const data = Buffer.from(await response.arrayBuffer())
    if (data.length < 1_000_000) throw new Error('Downloaded model is unexpectedly small')
    const temporary = new URL(`${modelPath.href}.download`)
    try {
      await writeFile(temporary, data)
      await rename(temporary, modelPath)
    } finally {
      await rm(temporary, { force: true })
    }
  }
}

console.log(`Tracking assets ready in ${fileURLToPath(new URL('public/', root))}`)
