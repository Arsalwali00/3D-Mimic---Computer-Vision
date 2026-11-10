import { useEffect, useRef, useState } from 'react'
import type { RefObject } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { createRobot } from '../character/createRobot'
import { loadVRMCharacter } from '../character/loadVRM'
import { VRMUtils } from '@pixiv/three-vrm'
import { updateArmRig } from '../tracking/armPose'
import type { ArmPoseFrame, ArmRig } from '../tracking/armPose'
import { updateTorsoRig } from '../tracking/torsoPose'
import type { TorsoRig } from '../tracking/torsoPose'
import { updateHeadRig } from '../tracking/headPose'
import type { HeadRig } from '../tracking/headPose'
import { updateLowerBodyRig } from '../tracking/legPose'
import type { LowerBodyRig } from '../tracking/legPose'

export function ScenePreview({ pose, smoothingMs }: { pose: RefObject<ArmPoseFrame | null>, smoothingMs: number }) {
  const host = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  const [modelStatus, setModelStatus] = useState('Loading VRM character…')
  const [modelError, setModelError] = useState(false)
  const smoothing = useRef(smoothingMs)
  useEffect(() => { smoothing.current = smoothingMs }, [smoothingMs])

  useEffect(() => {
    const container = host.current!
    let disposed = false
    setModelStatus('Loading VRM character…')
    setModelError(false)
    let renderer: THREE.WebGLRenderer
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true })
    } catch {
      setError('Could not start WebGL. Enable hardware acceleration or try another browser.')
      return
    }
    const scene = new THREE.Scene()
    scene.background = new THREE.Color('#141f2b')
    const camera = new THREE.PerspectiveCamera(43, 1, 0.1, 100)
    camera.position.set(0, 1.65, 4.7)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
    container.appendChild(renderer.domElement)
    const controls = new OrbitControls(camera, renderer.domElement)
    controls.target.set(0, 1.35, 0)
    controls.enableDamping = true
    controls.enablePan = false
    controls.minDistance = 2.8
    controls.maxDistance = 8
    controls.maxPolarAngle = Math.PI / 2
    scene.add(new THREE.HemisphereLight(0xffffff, 0x354458, 3))
    const key = new THREE.DirectionalLight(0xffffff, 2.5)
    key.position.set(2, 4, 3)
    scene.add(key)
    scene.add(new THREE.GridHelper(10, 20, 0x527467, 0x293849))
    const robot = createRobot()
    let character: { root: THREE.Object3D; arms: { left: ArmRig; right: ArmRig }; torso: TorsoRig; head: HeadRig; legs: LowerBodyRig; update: (seconds: number) => void } = { ...robot, update: () => {} }
    scene.add(character.root)
    void loadVRMCharacter().then((loaded) => {
      if (disposed) { VRMUtils.deepDispose(loaded.root); return }
      scene.remove(character.root)
      VRMUtils.deepDispose(character.root)
      character = loaded
      scene.add(character.root)
      setModelStatus('VRM character ready')
    }).catch((cause) => {
      if (disposed) return
      setModelError(true)
      setModelStatus(`Could not load the VRM character. Using the robot. ${cause instanceof Error ? cause.message : ''}`)
    })
    const resize = new ResizeObserver(() => {
      const width = container.clientWidth
      const height = container.clientHeight
      camera.aspect = width / Math.max(height, 1)
      camera.updateProjectionMatrix()
      renderer.setSize(width, height)
    })
    resize.observe(container)
    let previousTime: number | null = null
    renderer.setAnimationLoop((time) => {
      const delta = previousTime === null ? 16 : time - previousTime
      previousTime = time
      const frame = pose.current
      updateLowerBodyRig(character.legs, frame?.legs, frame?.timestamp ?? -Infinity, time, delta, smoothing.current)
      updateTorsoRig(character.torso, frame?.torso?.pose ?? null, frame?.timestamp ?? -Infinity, time, delta, smoothing.current)
      updateHeadRig(character.head, frame?.head, time, delta, smoothing.current)
      for (const side of ['left', 'right'] as const) {
        updateArmRig(character.arms[side], frame?.[side] ?? null, frame?.timestamp ?? -Infinity, time, delta, smoothing.current)
      }
      character.update(delta / 1000)
      controls.update()
      renderer.render(scene, camera)
    })
    return () => {
      disposed = true
      resize.disconnect()
      renderer.setAnimationLoop(null)
      controls.dispose()
      VRMUtils.deepDispose(scene)
      renderer.dispose()
      renderer.domElement.remove()
    }
  }, [pose])

  return <>
    <div className="scene" ref={host}>{error && <p className="scene-error" role="alert">{error}</p>}</div>
    {!error && <p className={`model-status ${modelError ? 'model-error' : ''}`} role={modelError ? 'alert' : 'status'} aria-label="Character loading">{modelStatus}</p>}
  </>
}
