import type { VRMExpressionManager } from '@pixiv/three-vrm'
import { createFaceRig } from '../tracking/faceExpressions.ts'

export function createVRMFace(manager: VRMExpressionManager | undefined) {
  const has = (name: string) => Boolean(manager?.getExpression(name))
  const separateEyes = has('blinkLeft') && has('blinkRight')
  const blink = separateEyes || has('blink')
  const mouth = has('aa'), smile = has('happy')
  const missing = [!blink && 'blinking', !mouth && 'mouth opening', !smile && 'smiling'].filter(Boolean)
  const support = missing.length ? `Character expressions unavailable: ${missing.join(', ')}` : separateEyes ? 'Blinking, mouth opening, and smiling ready' : 'Mouth and smile ready · this character supports both-eye blinking only'
  return createFaceRig((weights) => {
    if (separateEyes) {
      // Source sides are the user's sides in the mirrored preview. The avatar's
      // anatomical right eye is on preview-left, like its right arm and hand.
      manager!.setValue('blinkRight', weights.blinkLeft)
      manager!.setValue('blinkLeft', weights.blinkRight)
      if (has('blink')) manager!.setValue('blink', 0)
    } else if (has('blink')) manager!.setValue('blink', Math.min(weights.blinkLeft, weights.blinkRight))
    // The sample's happy preset can override blinking and mouth shapes. Fade it
    // as a blink or open mouth takes priority, retaining the author's overrides.
    if (smile) {
      const happy = manager!.getExpression('happy')!
      const blinking = Math.max(weights.blinkLeft, weights.blinkRight)
      const blocked = ((happy.overrideBlink === 'block' || happy.isBinary) && blinking > 0.05) || ((happy.overrideMouth === 'block' || happy.isBinary) && weights.mouthOpen > 0.05)
      manager!.setValue('happy', blocked ? 0 : weights.smile * (1 - blinking) * (1 - weights.mouthOpen))
    }
    if (mouth) manager!.setValue('aa', weights.mouthOpen)
  }, support)
}
