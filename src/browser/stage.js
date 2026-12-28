// A stage: a renderer, a scene and a camera at the film's size, with the
// colour and the light settled once, and the scene's named objects open to
// whoever shows the scene (to list, pick and mark them).
//
//   import { stage } from 'code2film'
//   const s = stage(ctx, { canvas: document.getElementById('space') })
//   s.scene.add(model); s.camera.position.set(0, 1, 6); s.render()
//   s.focus({ distance, blur })   the film's camera in focus at a distance (metres), blur 0–1 how
//                                 shallow (shots.js sets it from the keys); null: all sharp
//
// An object is something with a name: give every object a person would
// point at a fixed name (`phone`, `screen`, `bead-03`). Its id is its path
// of names from the scene (`phone/screen`).

import * as THREE from 'three'
import { passOf, resolveSceneUrl, workedOn } from './core.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { BokehPass } from 'three/addons/postprocessing/BokehPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

export { THREE }

const MARK = 0xd9541e

// An object's kind: the first of three's flags it has (an instanced mesh is a mesh too, so it comes first)
const KINDS = [['isCamera', 'camera'], ['isLight', 'light'], ['isInstancedMesh', 'instances'], ['isMesh', 'mesh'], ['isPoints', 'points'], ['isLine', 'line']]
// The depth pass's surface: brightness by how far it is from the eye, on a log scale (as a depth
// video reads: nearer is brighter, each doubling of the distance a like step darker), white at
// NEAR metres and nearer, black at FAR and beyond
const NEAR = 1, FAR = 30
const DEPTH = new THREE.ShaderMaterial({
  uniforms: { near: { value: Math.log(NEAR) }, span: { value: Math.log(FAR / NEAR) } },
  // The point in the eye's space carried to each pixel and measured there (a distance carried
  // instead is wrong across a large surface: a floor's corners are all far)
  vertexShader: 'varying vec3 p; void main() { vec4 v = modelViewMatrix * vec4(position, 1.0); p = v.xyz; gl_Position = projectionMatrix * v; }',
  fragmentShader: 'uniform float near; uniform float span; varying vec3 p; void main() { float k = clamp(1.0 - (log(max(length(p), 0.001)) - near) / span, 0.0, 1.0); gl_FragColor = vec4(vec3(k), 1.0); }'
})
const BLACK = new THREE.Color(0)
const kindOf = o => KINDS.find(([flag]) => o[flag])?.[1] ?? 'group'

export function stage(ctx, { canvas, fov = 35, near = 0.1, far = 200, light = 'studio' } = {}) {
  const { width, height } = ctx.stage
  if (!canvas) {
    canvas = document.createElement('canvas')
    canvas.id = 'space'
    ctx.root.prepend(canvas)
  }
  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' })

  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true })
  renderer.setPixelRatio(1)
  renderer.setSize(width, height, false)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping

  const scene = new THREE.Scene()
  if (light === 'studio') scene.environment = new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture
  const camera = new THREE.PerspectiveCamera(fov, width / height, near, far)

  // --- Named objects ---------------------------------------------------------

  // id → object, rebuilt on each listing (a scene may add and remove)
  let byId = new Map()
  const ids = new Map()
  function list() {
    byId = new Map()
    ids.clear()
    const walk = (o, base) => {
      const out = []
      for (const c of o.children) {
        if (c.userData.code2filmMark) continue
        if (!c.name) { out.push(...walk(c, base)); continue }
        let id = base ? `${base}/${c.name}` : c.name
        for (let n = 2; byId.has(id); n++) id = `${base ? base + '/' : ''}${c.name}#${n}`
        byId.set(id, c)
        ids.set(c, id)
        out.push({ id, name: c.name, kind: kindOf(c), visible: c.visible, children: walk(c, id) })
      }
      return out
    }
    return walk(scene, '')
  }

  const ray = new THREE.Raycaster()
  function pick(x, y) {
    list()
    scene.updateMatrixWorld()
    ray.setFromCamera(new THREE.Vector2((x / width) * 2 - 1, -(y / height) * 2 + 1), view ? viewer : camera)
    for (const hit of ray.intersectObjects(scene.children, true)) {
      // The nearest named thing the hit belongs to
      for (let o = hit.object; o && o !== scene; o = o.parent) {
        if (o.userData.code2filmMark) break
        if (ids.has(o)) return ids.get(o)
      }
    }
    return null
  }

  const round = v => Math.round(v * 1000) / 1000
  const rounded = v => v.toArray().map(n => (Number.isFinite(n) ? round(n) : 0))
  // The box of what of an object shows: its visible meshes only
  function seenBox(o) {
    const box = new THREE.Box3()
    o.traverseVisible(m => { if (m.isMesh && !m.userData.code2filmMark) box.expandByObject(m) })
    return box.isEmpty() ? new THREE.Box3().setFromObject(o) : box
  }
  function describe(id) {
    list()
    const o = byId.get(id)
    if (!o) return null
    scene.updateMatrixWorld()
    return {
      id, name: o.name, kind: kindOf(o), visible: o.visible,
      // A camera mount's lens, degrees upright
      ...(o.isCamera ? { fov: round(o.fov) } : {}),
      position: rounded(o.getWorldPosition(new THREE.Vector3())),
      size: rounded(new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3())),
      // The middle of what of it shows, in the world (a figure's is at its chest, not its feet; a part
      // hidden in it, an empty, a mount, never pulls it aside)
      middle: rounded(seenBox(o).getCenter(new THREE.Vector3())),
      // The way it faces on the ground (its +z), radians from +z toward +x
      facing: round((d => Math.atan2(d.x, d.z))(new THREE.Vector3(0, 0, 1).applyQuaternion(o.getWorldQuaternion(new THREE.Quaternion())))),
      // Its turn in the world, a quaternion [x, y, z, w] (what a view inside it is turned by)
      turn: o.getWorldQuaternion(new THREE.Quaternion()).toArray().map(round)
    }
  }
  // The object of an id, or null (for what places things by an object: shots.js)
  function object(id) {
    list()
    return byId.get(id) ?? null
  }

  // --- The viewer's own view --------------------------------------------------
  // Whoever shows the scene may look at it from elsewhere than the scene's
  // camera: { about, yaw, pitch, roll, far, fov, within }, an eye `far` metres from `about`
  // (a point [x, y, z], or an object's id: the eye then travels with where
  // the object is, not with its box, which a moving figure's limbs would shake) at
  // two angles in radians. `within` an object's id: `about` and the angles are in
  // its own place and turn, so the view rides in it (a seat in a car). It is never part of the film: check and render
  // do not ask for it, and the scene's camera is left as the scene put it.
  let view = null
  const viewer = new THREE.PerspectiveCamera(fov, width / height, near, far)
  const about = new THREE.Vector3()
  const within = { at: new THREE.Vector3(), turn: new THREE.Quaternion() }
  function look(v) { view = v }
  // The camera this frame is drawn with
  function eye() {
    if (!view) return camera
    // Inside an object: its place and turn now (one that is gone: none)
    const host = view.within ? object(view.within) : null
    if (host) { host.getWorldPosition(within.at); host.getWorldQuaternion(within.turn) } else { within.at.set(0, 0, 0); within.turn.identity() }
    if (typeof view.about === 'string') {
      // An object that is gone leaves the eye where it last was
      object(view.about)?.getWorldPosition(about)
    } else about.fromArray(view.about).applyQuaternion(within.turn).add(within.at)
    const flat = Math.cos(view.pitch)
    viewer.position.set(Math.sin(view.yaw) * flat, Math.sin(view.pitch), Math.cos(view.yaw) * flat).multiplyScalar(view.far).applyQuaternion(within.turn).add(about)
    viewer.up.set(0, 1, 0).applyQuaternion(within.turn)
    viewer.fov = view.fov
    viewer.updateProjectionMatrix()
    viewer.lookAt(about)
    // Leant about its line of sight (a phone held at a slant: viewer.js held)
    if (view.roll) viewer.rotateZ(view.roll)
    return viewer
  }
  // Where the last frame was seen from: { eye, toward, fov }, and `about` when it is the viewer's own
  function seen() {
    const c = view ? viewer : camera
    c.updateMatrixWorld()
    return {
      eye: rounded(c.getWorldPosition(new THREE.Vector3())), toward: rounded(c.getWorldDirection(new THREE.Vector3())), fov: round(c.fov),
      about: view ? rounded(about) : null,
      // The film's camera's binding at this frame (shots.js: in an object, or following one)
      bound: view ? null : self.bound ?? null
    }
  }

  // The chosen object's box, drawn with the scene
  let mark = null
  function select(id) {
    if (mark) { scene.remove(mark); mark.dispose(); mark = null }
    list()
    const o = id && byId.get(id)
    // A camera mount has no box: its frame shows it
    if (!o || o.isCamera) return
    mark = new THREE.BoxHelper(o, MARK)
    mark.userData.code2filmMark = true
    mark.raycast = () => {}
    mark.material.depthTest = false
    mark.renderOrder = 999
    scene.add(mark)
  }

  // Plain: the film's own picture whatever the viewer has on (their view, the chosen object's box), for a picture of a frame
  // bare(true): the film's own picture (the scene's camera, nothing chosen boxed); bare('view'): the
  // viewer's camera, nothing boxed (a picture of an object, or of what a mount sees); bare(false): as shown
  let plain = false
  function bare(on) { plain = on }
  // Depth of field: where the film's camera is in focus and how shallow, drawn through a bokeh pass
  // (only with the film's own camera: the viewer's view and the depth pass stay sharp). The passes
  // are run by hand, not by an EffectComposer, whose clock reads the time a frame may not
  let lens = null, passes = null
  function focus(f) { lens = f && f.blur > 0 ? f : null }
  // How shallow at blur 1: the bokeh's aperture, and its most blur as a share of the frame
  const APERTURE = 0.03, MOST = 0.03
  // The scene's camera mounts (a named camera in it: a seat in a car, a bonnet), each drawn as a small
  // frame where it is and the way it looks, for whoever works the scene only: never in the film
  const mounts = new Map()
  const MOUNT = new THREE.LineBasicMaterial({ color: MARK })
  const MOUNT_SHAPE = (() => {
    const w = 0.12, h = 0.0675, d = 0.22, a = [0, 0, 0], c = [[-w, -h, -d], [w, -h, -d], [w, h, -d], [-w, h, -d]]
    const lines = [...c.flatMap(p => [a, p]), ...c.flatMap((p, i) => [p, c[(i + 1) % 4]]), [-w * 0.5, h, -d], [0, h * 1.8, -d], [0, h * 1.8, -d], [w * 0.5, h, -d]]
    return new THREE.BufferGeometry().setFromPoints(lines.map(p => new THREE.Vector3(...p)))
  })()
  function showMounts(on) {
    const seen = new Set()
    scene.traverse(o => {
      if (!o.isCamera || !o.name || o.userData.code2filmMark) return
      seen.add(o)
      let frame = mounts.get(o)
      if (!frame) {
        frame = new THREE.LineSegments(MOUNT_SHAPE, MOUNT)
        frame.userData.code2filmMark = true
        frame.raycast = () => {}
        frame.matrixAutoUpdate = false
        mounts.set(o, frame)
        scene.add(frame)
      }
      o.updateMatrixWorld()
      frame.matrix.copy(o.matrixWorld)
      // Not the one the view is locked onto: it would be drawn round the eye
      frame.visible = on && !(view?.within && object(view.within) === o)
    })
    for (const [o, frame] of mounts) if (!seen.has(o)) { scene.remove(frame); mounts.delete(o) }
  }
  function render() {
    mark?.update()
    if (mark) mark.visible = !plain
    // Mounts shown to whoever works the scene: not in the film, a picture of a frame or a depth pass
    showMounts(workedOn() && !plain && passOf() !== 'depth')
    const c = plain === true ? camera : eye()
    if (passOf() === 'depth') return renderDepth(c)
    if (!lens || c !== camera) return renderer.render(scene, c)
    if (!passes) {
      // Only geometry needs multisampling. Bokeh draws its own depth;
      // the full-screen colour conversion has no edges or depth to resolve.
      const drawn = new THREE.WebGLRenderTarget(width, height, {
        type: THREE.HalfFloatType, samples: 4, resolveDepthBuffer: false, storeMultisampledDepthBuffer: false
      })
      const shown = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, depthBuffer: false })
      const bokeh = new BokehPass(scene, camera, {}), out = new OutputPass()
      // Its alpha blurred as its colour is, not made solid: what the scene leaves clear (the sky
      // over a ground the clip paints behind it) stays clear
      bokeh.materialBokeh.fragmentShader = bokeh.materialBokeh.fragmentShader.replace('gl_FragColor.a = 1.0;', '')
      bokeh.materialBokeh.needsUpdate = true
      bokeh.setSize(width, height)
      out.setSize(width, height)
      bokeh.renderToScreen = true
      passes = { drawn, shown, bokeh, out }
    }
    const { drawn, shown, bokeh, out } = passes
    bokeh.uniforms.focus.value = lens.distance
    bokeh.uniforms.aperture.value = APERTURE * lens.blur
    bokeh.uniforms.maxblur.value = MOST * lens.blur
    // The scene into a picture, put in the film's colours, then blurred by its depth onto the canvas
    // (blurred after the colours, not before: an edge half clear would come out brighter than its alpha)
    renderer.setRenderTarget(drawn)
    renderer.clear()
    renderer.render(scene, camera)
    out.render(renderer, shown, drawn)
    bokeh.render(renderer, null, shown)
    renderer.setRenderTarget(null)
  }
  // The depth pass: every surface by its distance, on black, no fog or shadow; the scene left as it was
  function renderDepth(c) {
    const was = { override: scene.overrideMaterial, background: scene.background, fog: scene.fog, shadows: renderer.shadowMap.enabled }
    Object.assign(scene, { overrideMaterial: DEPTH, background: BLACK, fog: null })
    renderer.shadowMap.enabled = false
    renderer.render(scene, c)
    Object.assign(scene, { overrideMaterial: was.override, background: was.background, fog: was.fog })
    renderer.shadowMap.enabled = was.shadows
  }
  // What was just drawn, small (a data: URL), read before the browser shows it
  // One object alone (the rest of the scene hidden but its lights), or everything again (null)
  let hidden = []
  function solo(id) {
    for (const o of hidden) o.visible = true
    hidden = []
    if (!id) return
    let top = object(id)
    if (!top) return
    while (top.parent && top.parent !== scene) top = top.parent
    for (const c of scene.children) if (c !== top && c.visible && !c.isLight) { c.visible = false; hidden.push(c) }
  }
  function snap(high) {
    const small = document.createElement('canvas')
    small.height = high
    small.width = Math.round((high * width) / height)
    small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height)
    return small.toDataURL('image/webp', 0.8)
  }

  // The named object a point is inside (the film's camera when none is given), or null, but the
  // parts of `apart` (the figures) and the flat (a floor): a mesh whose own box (turned with it)
  // holds the point, and that a line straight up from it crosses an odd number of times (a
  // wedge's box holds the air over its slope; the line knows better)
  const upward = new THREE.Raycaster(), up = new THREE.Vector3(0, 1, 0)
  function inside(apart = [], point = null) {
    camera.updateMatrixWorld()
    const at = point ?? camera.getWorldPosition(new THREE.Vector3())
    let found = null
    scene.traverse(o => {
      if (found || !o.isMesh || !o.visible) return
      for (let p = o; p; p = p.parent) if (apart.includes(p)) return
      const geo = o.geometry
      if (!geo.boundingBox) geo.computeBoundingBox()
      const size = geo.boundingBox.getSize(new THREE.Vector3())
      if (Math.min(size.x, size.y, size.z) < 0.001) return
      if (!geo.boundingBox.containsPoint(o.worldToLocal(at.clone()))) return
      // Both its faces count for the line, for this one look
      const side = o.material.side
      o.material.side = THREE.DoubleSide
      upward.set(at, up)
      const crossings = upward.intersectObject(o, false).length
      o.material.side = side
      if (crossings % 2 === 1) found = o
    })
    if (!found) return null
    list()
    // Its id, or the id of the nearest named object it is part of
    for (let p = found; p; p = p.parent) if (ids.has(p)) return ids.get(p)
    return found.name || 'an unnamed mesh'
  }

  // Where an object shows on the picture as it is seen now (the viewer's view, else the film's camera):
  // [x, y], shares of the frame from its top left, at a camera mount's eye or over the top of a thing's
  // box; null when it is behind the eye or off the frame
  function spot(id) {
    const o = object(id)
    if (!o) return null
    const c = plain === true ? camera : eye()
    c.updateMatrixWorld()
    let at
    if (o.isCamera) at = o.getWorldPosition(new THREE.Vector3())
    else {
      const box = new THREE.Box3().setFromObject(o)
      if (box.isEmpty()) at = o.getWorldPosition(new THREE.Vector3())
      else at = new THREE.Vector3((box.min.x + box.max.x) / 2, box.max.y, (box.min.z + box.max.z) / 2)
    }
    const p = at.project(c)
    if (p.z > 1 || Math.abs(p.x) > 1 || Math.abs(p.y) > 1) return null
    return [round((p.x + 1) / 2), round((1 - p.y) / 2)]
  }

  // Drawn smaller while worked live (DRAFT of each side: a quarter of the pixels), at the film's size otherwise
  const DRAFT = 0.5
  function draft(on) {
    renderer.setSize(on ? Math.round(width * DRAFT) : width, on ? Math.round(height * DRAFT) : height, false)
    passes = null
  }

  function drawnWith() {
    const gl = renderer.getContext()
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
  }

  // Load a .glb/.gltf model onto the stage, preserving node names and shadow casting
  async function load(url, { name = '', shadow = true } = {}) {
    const got = await fetch(url)
    if (!got.ok) throw new Error(`${url}: ${got.status}`)
    const gltf = await new GLTFLoader().parseAsync(await got.arrayBuffer(), new URL('.', resolveSceneUrl(url)).href)
    gltf.scene.traverse(o => {
      if (o.userData.name) o.name = o.userData.name
      if (o.parent?.isGroup && !o.userData.name && /^mesh_\d+/.test(o.name)) o.name = ''
      if (o.isMesh) { o.castShadow = shadow; o.receiveShadow = shadow }
    })
    gltf.scene.name = name
    scene.add(gltf.scene)
    return gltf.scene
  }

  const self = { bound: null, renderer, scene, camera, render, focus, inside, draft, spot, load, objects: list, object, pick, describe, select, look, seen, bare, solo, snap, drawnWith }
  window.__sfStages?.push(self)
  return self
}
