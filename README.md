# Mimic 3D

A browser-based starting point for a webcam-controlled 3D character.

## Start here

Use Node.js 22.12+ (an active LTS release is recommended), npm, and a modern browser with WebGL and camera support.

```sh
npm ci
npm run setup:assets
npm run dev
```

Open the localhost URL printed by Vite, normally http://localhost:5173. Wait for **VRM character ready**, then click **Start camera** and allow camera access. You should see your camera feed with body landmarks alongside the downloaded humanoid character. Keep both shoulders, elbows, and wrists in view; raise an arm or bend an elbow and the character should mirror it. Click **Stop camera** when finished.

## Calibrate your starting pose

1. Start the camera and move back until both arms fit in the preview.
2. Click **Calibrate**. Face the camera and stretch both arms sideways at shoulder height, with straight elbows, following the T-pose diagram.
3. Hold still while the progress bar fills for two seconds. Both arm indicators must say **Reliable**. A hidden joint, a bent arm, significant movement, or a gap in camera frames restarts the hold.
4. When **Starting pose calibrated** appears, lower your arms and move normally. Keep hips, knees, and ankles visible with straight, relaxed legs and level feet during the hold to also calibrate leg proportions. The success message lists the calibrated regions. Leg movement starts only after standing leg calibration succeeds.

Each segment's averaged starting direction is aligned to the character's horizontal T-pose, correcting small orientation offsets. Calibration requires at least 12 distinct samples spanning two seconds, accepts fresh frames only, and restarts after an inference gap over 250 ms or a direction change over 8 degrees from the starting sample. Both segments must point outward within 30 degrees of horizontal, with an elbow bend below 20 degrees. If the torso is tracked, stand upright and level your shoulders; a torso posture change over 6 degrees restarts the hold. Torso alignment is captured only if shoulders and hips stay reliable throughout. Arm calibration remains available with hidden hips.

Use **Recalibrate** after changing camera placement or standing position. **Cancel calibration** discards the current hold and keeps any previous successful calibration. **Reset calibration** returns to direct arm mapping. Calibration stays in memory for the current camera session and clears on camera stop, camera/tracker failure, or page reload.

The left/right indicators match the mirrored preview. **Reliable** means all three joints have tracking confidence >= 0.75; **Limited** means >= 0.55 and the arm can still animate, but calibration waits for a clearer view. **Not tracked** names the joint to bring back into view. If frames stop arriving, both indicators become unavailable and calibration waits for fresh input. These confidence values reflect model visibility estimates.

The first two commands need internet access. The asset script copies WASM files from the installed MediaPipe package and downloads Google's Pose Landmarker Lite and Face Landmarker models, both fixed revision 1. After setup, tracking assets are served locally. Run the asset script again after updating MediaPipe so its JS and WASM versions stay aligned.

## Stack

- React + TypeScript + Vite: interface, application code, development server.
- `@mediapipe/tasks-vision`: body landmarks from webcam frames.
- Three.js: WebGL scene and animation.
- `@pixiv/three-vrm`: loads the humanoid, exposes normalized bones, and updates skinning, constraints, and spring bones.

Camera frames are processed locally. This starter does not store or upload them. Camera access begins only when you click Start camera. The preview and landmark overlay are mirrored together.

## Commands

```sh
npm run dev          # Start the local development server
npm run typecheck    # Check TypeScript
npm test             # Verify coordinate mapping, hierarchy, confidence checks, and smoothing
npm run build        # Check types and create dist/
npm run preview      # Serve the production build locally
```

## Project layout

```text
src/components/CameraCheck.tsx   Camera lifecycle, pose overlay, and world landmark delivery
src/components/ScenePreview.tsx Robot rendering and arm animation
src/tracking/armPose.ts         Joint mapping, confidence checks, and bone rotations
src/tracking/calibration.ts     Stable T-pose capture and alignment corrections
src/tracking/torsoPose.ts       Shoulder/hip posture measurement and spine/chest animation
src/tracking/headPose.ts        Mirrored face-transform decoding and independent neck/head rotation
src/tracking/legPose.ts         Leg measurement, standing baseline, pelvis height, and foot-constrained IK
src/components/CalibrationPanel.tsx Guided starting pose and calibration controls
src/components/TrackingIndicators.tsx Per-arm visibility and confidence
src/character/createRobot.ts    Original robot with shoulder/elbow bone hierarchy
src/character/loadVRM.ts        VRM loading, rest-axis adapter, and mirrored arm assignment
src/App.tsx                     Starter interface
scripts/setup-assets.mjs        Download model and copy matching WASM
public/models/                  Local body/face models and the licensed VRM character
```

## How arm copying works

1. MediaPipe supplies estimated 3D world coordinates and image-space visibility for each body joint.
2. `readArmPose` uses shoulder → elbow and elbow → wrist directions. Joint indices are 11/13/15 for the left arm and 12/14/16 for the right arm.
3. Coordinates are converted to the mirrored scene: `(-x, -y, -z)`. The preview and the robot move on matching screen sides when viewed from the front.
4. `aimBone` rotates each bone's downward rest direction toward its measured direction, then removes the parent's world rotation to obtain the local joint rotation. This is important because the forearm inherits the upper arm's rotation.
5. Time-based quaternion interpolation smooths the result; the slider controls its response time, not measured end-to-end latency. A smaller value responds faster.

Only directions are transferred. The character keeps its own limb lengths. Torso movement shifts the shoulder anchors while arm rotations continue to follow world-space joint directions. Hands do not track individual fingers or palm rotation. An arm joint must be visible with confidence >= 0.55 and inside the image. Each arm is checked independently. An invalid arm holds its previous target for up to 450 ms from its last reliable frame, then gradually relaxes. Frames over 300 ms old cannot update targets.

The default character is now the downloaded `VRM1_Constraint_Twist_Sample`, copied unchanged to `public/models/character.vrm`. Its model-specific author/license details are in `public/models/CHARACTER-LICENSE.md` and remain embedded in the VRM. Copyright (c) 2022 pixiv Inc.; VRM Public License 1.0: https://vrm.dev/licenses/1.0/.

`loadVRMCharacter` loads the asset through GLTFLoader and VRMLoaderPlugin, fits it to the scene, and reads the actual rest axes from normalized shoulder/elbow/wrist nodes. The arm solver rotates those axes instead of assuming every bone points down. VRM's normalized-bone update transfers the rotations to the imported skeleton while retaining its original bind rotations and twist constraints. Character arms are assigned by shoulder position in the scene so the mirrored camera and character move on matching screen sides. Its anatomical right arm is on the left of the front-facing preview.

The original procedural robot is shown during loading and remains available if the VRM cannot load. Both characters support torso, head, and leg movement. The character-loading status explains which model is active. Loading or swapping characters does not request camera access. Fingers, wrist roll, and facial expressions are not driven by webcam pose in this version; VRM secondary animation may move hair or clothing.

## Torso movement

- Keep both shoulders and hips inside the camera view. Their minimum model visibility/presence must be at least 0.65; the torso indicator is Reliable from 0.75 upward.
- The hip-to-shoulder midpoint direction gives forward/backward pitch and sideways roll in the mirrored scene. Shoulder-line tilt is measured after removing that lean, so a level shoulder line is not counted twice.
- Lean is distributed 60% through the spine and 40% through the chest. Upper-chest rotation adds independent shoulder tilt. Lower-body tracking separately controls pelvis height and the leg bones.
- The character is limited to 35 degrees of forward/backward lean, 25 degrees sideways, and 15 degrees of shoulder tilt. Torso smoothing has a minimum response time of 130 ms.
- Torso animation runs before arm aiming. Arm rotations compensate for the current moving parent bones, and shirt clearance is computed in torso space.
- A hidden or unreliable hip disables torso updates without disabling arms. The last valid torso target is held for up to 450 ms, then the body gradually returns upright. Old frames cannot update targets.
- Calibration subtracts the averaged upright pitch, roll, and shoulder tilt. Without a visible, reliable torso throughout calibration, arm alignment is saved separately and the torso uses its camera-relative neutral direction.

Try a small lean left/right, a gentle forward/backward bend, then lift one shoulder. Keep the camera still and use modest movements; monocular depth and hip occlusion can make forward/backward estimates less stable.

## Knee bends, shallow squats, and leg lifts

1. Frame your entire body, including both feet. Start the camera and check that **Left leg** and **Right leg** say **Reliable**.
2. Calibrate in the standing T-pose with knees straight and feet level and still. The success message must include **legs**. If it does not, improve framing and recalibrate; upper-body calibration remains usable separately.
3. Try a shallow squat with both feet on the floor, then return to standing. Next lift one foot gently and place it back near its starting position.

- Leg joints are MediaPipe hip/knee/ankle indices 23/25/27 and 24/26/28, mirrored like the arms. Heel/toe pairs 29/31 and 30/32 optionally supply lifted-foot orientation. Missing heel/toe points keep feet level without disabling a visible leg.
- Hip, knee, and ankle visibility/presence must be at least 0.65; indicators are Reliable from 0.75. Standing calibration requires reliable legs throughout the existing two-second hold, straight knees within 15 degrees, approximately level ankles, stable leg lengths, and stable ankle offsets. A bent or hidden lower body cannot create a floor baseline.
- Calibration saves each source leg's length and standing hip-to-ankle offset. In-place movement is scaled to the character's actual leg lengths. MediaPipe world coordinates are hip-relative, so pelvis lowering is inferred from reduced ankle reach relative to the standing baseline, not from the hip origin's absolute height.
- A two-bone inverse-kinematics solver computes hip and knee rotations from ankle goals and a forward knee bend plane. The pelvis lowers by at most 28% of average avatar leg length. Ankle goals are bounded to reachable legs and a maximum foot lift of 50% of leg length.
- Planted feet retain their original floor anchors and flat orientation. Lift and landing thresholds are different (7.5% and 3.5% of leg length) to reduce contact flicker. New lifts require both legs visible and reliable lift input. Lifted foot goals are smoothed; foot pitch/yaw are bounded and fade out near the floor. Landing returns to the original stance anchor.
- A lost leg holds briefly and then returns towards its standing foot anchor. Pelvis height returns to standing when both-leg input is unavailable for over 450 ms. Head, arms, and torso remain independent. Resetting calibration or stopping the camera also returns the lower body to standing.

This is an in-place, front-facing prototype with approximate floor/contact inference from a single webcam. It does not copy walking, jumping, deep squats, travelling, or pelvis yaw. Ground constraints apply to ankle targets and flat planted feet; there is no full mesh collision or physical balance simulation. Keep movements gentle and verify the live camera before collecting measurements.

## Head movement

- The dedicated Face Landmarker runs locally alongside pose detection, with one face, detection/presence/tracking thresholds of 0.6, facial transformation matrices enabled, and expression blendshapes disabled. Combined inference is synchronous and capped near 15 calls per second; actual rate depends on the device.
- Head rotation comes from the column-major facial matrix. Translation and scale are removed; yaw and roll are reflected to match the mirrored camera. Invalid, reflected, highly distorted matrices and clipped/tiny faces are rejected.
- The Head indicator says **Tracked**, **Limited**, or **Not tracked**. Face size and framing affect this label; it does not display an invented face-confidence percentage, since the face-transform result supplies no per-face score.
- Look straight ahead with a level head during the two-second T-pose hold to also calibrate head alignment. The head needs a clear, stable face throughout the hold. Missing face tracking still permits arm and torso calibration; the success message lists what was calibrated.
- The absolute face orientation is converted into rotation relative to the current torso, preventing body lean from being counted twice. Rotation is distributed 35% to the neck and 65% to the head (or entirely to the head when no neck node is available).
- Motion is limited relative to the torso to 60 degrees of yaw, 35 degrees of nod, and 30 degrees of tilt, with a minimum smoothing response of 80 ms. Face loss briefly holds the last orientation, then relaxes to the body's neutral head pose after 450 ms. Frames older than 300 ms cannot update head targets.
- If the face model is missing or face inference fails, body tracking continues. The Head indicator explains how to retry. Restart the camera after restoring assets with `npm run setup:assets`.

Try turning gently left/right, nodding, and tilting towards each shoulder. Then lean your torso while keeping your gaze level. Head motion can work while hips or arms are outside the camera view. Keep the face large enough in the image for stable estimates.

### Standing pose and clothing clearance

This sample's shoulder pivots sit inside its loose shirt. Sending both segments straight down hides the elbows and hands inside the torso. The VRM adapter enables a small outward clearance for nearly vertical arms: the idle pose opens each arm by 15 degrees, and the same rule applies to a tracked standing pose. It fades out with forward/backward reach and leaves sideways, raised, and extended-arm elbow bends unchanged. Targets are still smoothed normally.

This is an approximate, model-specific clothing clearance rather than full mesh collision detection. It adjusts rendered arm directions near the torso; raw landmarks and calibration samples stay unchanged. Account for this correction when measuring copy error. The procedural fallback robot uses its original direct mapping.

### Try these movements

- Face the camera and keep your upper body and both hands in view.
- Raise one arm, then the other: the robot should move on the same screen side as the mirrored preview.
- Extend an arm sideways, bend the elbow, then reach forward.
- Hide a wrist: only that arm should stop following and eventually relax.
- Stop the camera: the robot should settle into its resting pose.

Webcam depth is an estimate; occlusion and foreshortening can make forward/backward motion less stable. Tracking uses synchronous CPU inference, capped near 15 calls per second; this is not a performance guarantee. Profile it before adding a worker or changing the model.

## Next practical steps

1. Test calibration and both arm directions on the physical webcam; tune smoothing.
2. Validate torso lean and shoulder tilt with visible hips.
3. Test head turning, nodding, and tilt with the live camera.
4. Validate shallow squats, in-place leg lifts, and foot stability with full-body framing.

## Troubleshooting

- Camera blocked: allow access in the browser and in macOS System Settings → Privacy & Security → Camera. Close other apps using the webcam if necessary.
- Missing model/WASM: run `npm run setup:assets`, then reload.
- Camera unavailable: use localhost or HTTPS rather than opening `index.html` directly.
- Blank 3D panel: check WebGL/hardware acceleration and the browser console.
- Another machine/phone: localhost refers to that device. Access from another device requires a separate HTTPS/network setup.

## Documentation

- [Vite](https://vite.dev/guide/)
- [MediaPipe Pose Landmarker for web](https://developers.google.com/edge/mediapipe/solutions/vision/pose_landmarker/web_js)
- [Three.js](https://threejs.org/manual/)
- [three-vrm](https://pixiv.github.io/three-vrm/docs/modules/three-vrm)
