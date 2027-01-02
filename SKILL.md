---
name: code2film
description: "Create seekable Canvas animations, timed explainers and deterministic 3D product shots, previs/blockout scenes and watertight .glb props/architectural sets with code2film: modeling with `code2film model`, loading .glb sets via `stage.load`, animating figures with `acts.js` and objects with `keys.js`, camera shots in `scene.json`, and verifying determinism with `code2film check` and `render`."
---

# code2film — Deterministic 3D Scenes & `.glb` Modeling

Every frame of a `code2film` scene is a pure function of time `t` (`scene.html` + `scene.json`), using right-handed **Y-up**, **metres**, **floor at `y = 0`**, **front `+z`**.

For text, images and graphic shapes, start with `examples/typography`. Re-export `setup, draw` from `code2film/composition.js` and put `elements` in the scene JSON in paint order. Each has a unique `id`, optional `text` or local `image`, `color`, `background`, `x,y,w,h` as stage fractions, `font,radius` as fractions of the shorter edge. Choose one start: `from` seconds, `beat` at scene `bpm`, or `after` an ID with finite `to`. Default start is index × scene `stagger`. Add `delay` seconds. `follow` offsets from another ID. `enter` and `exit` fade over `duration` with optional x/y offsets, scale and rotation (`rotate`, degrees). `keys` use local `at` seconds and x/y/scale/rotate/opacity. `loop` repeats keys every N seconds. Inspect `--track=elements/title`, patch with `{"id":"title","set":{"text":"New line"}}` inside ops. A null field removes it. Insert with `{"add":{"id":"unit","text":"km"},"before":"title"}` (omit before to append), remove with `{"remove":"unit"}`. Update dependent follow, after, avoid and layout ids in the same batch.

Use `layouts:[{ids:["photo","title"],axis:"auto",safe:true,avoidBand:true,gap:0.04}]` to fit a row or column inside the safe area. Optional x,y,w,h are relative to that area, gap to the shorter stage edge. Group align is start, center or end. The group can avoid a list of fixed element IDs. Its members' x/y are offsets. For moving labels use `avoid:"auto"` for foreground obstacles or `avoid:["hero"]` for explicit IDs, plus safe and avoidBand as needed. The subtitle band comes from the host. Check overflow, overlap, avoidance and flat-frame warnings at entry, hold and exit. Inspect transitions in motion too.

Set scene `frame:"aboveCaptions"` for a common safe coordinate system ending at the host subtitle band, or `"safe"` for the entire safe area. The scene `background` stays full bleed. A media grid can use `{id:"pair",ids:["left","right"],weights:[{beat:0,values:[2,1]},{beat:2,values:[1,2]}]}`. Use `fit:"cover",focus:[0.5,0.4]` for intentional image crops. Query `--track=layouts/pair` and patch via `{"layout":"pair","set":{"gap":0.03}}`. For compact element reads use `--ids=left,right --fields=image,focus`.

See `examples/weekly` for an editorial motion sequence. Set `effect` to `rise` for one masked headline line, `roll` for a numeric text string with stationary separators, or `bars` for a nonnegative `values` array whose maximum takes `accent`. Set `duration` in seconds, `tracking` in em. Verify labels and values agree when changing data.

## Product shots

Start from `examples/product/scene.html`. Import helpers from `code2film/product.js`.
Create the stage with `light: 'none', near: .005`, then call `softboxes(stage)` once.
Its return value releases the environment when replacing it. Rotate the reflections
with `stage.scene.environmentRotation.y` in draw.

- `beverageCan({map, random: ctx.rng(7), drops: 3000})` returns a centred 58 × 145 mm group. Use an sRGB full-wrap texture about 1.28 times as wide as high. Centre the front artwork horizontally and keep text off the tapered ends. Set drops to zero for a dry can.
- `turned([[radius,y], ...], material)` revolves a bottom-to-top profile in metres. The texture seam faces −Z. Height determines vertical UVs.
- `condensation({radius, height, random: ctx.rng(8), count: 1800})` covers a cylindrical section centred on local Y=0. Translate it to the straight wall of an opaque package. Refraction samples the rendered background. Use a separate seeded stream per object.

## 1. Build Static Props & Architectural Sets (`code2film model`)

Write a `.model` script (`set.model`) and compile it to a watertight manifold `.glb` + optional 4-view PNG preview:

```bash
npx @evolvecut/code2film model set.model -o set.glb --preview=preview.png
npx @evolvecut/code2film model spec   # full primitive & pipe-op reference
```

Key patterns:
- **Architectural rooms with real openings**: `room(w, h, d, wall=0.18) | opening(front, w=0.95, h=2.05, frame=0.05, frameMat=#2a2a2e) | window(right, frame=0.04, frameMat=#2a2a2e)` — hollowed manifold walls so figures walk through doorways without false collisions.
- **Hinged doors, shutters & auto-fitting**: `house/door = door(0.92, 2.02, side=left) | fit(house, front)` and `house/win_l = shutter | hinge(left) | fit(house, right, side=left)` bake the node origin onto the hinge edge and snap cleanly into the room's opening with `6 mm` clearance (`keys.js` `turn` swings them naturally).
- **Relational placement**: `on(base)`, `align(x|y|z, min|center|max, ref|val)`, `against(ref, front|back|left|right)`, `fit(room, face, side=center|left|right)` — avoid manual Y/Z arithmetic.
- **Surfaces & curves**: `loft([[y, [[x, z], ...]], ...])`, `sweep(profile2d, path3d)`, `tube(path3d, r=0.04)`, `bevel(width, edges=all|vertical|horizontal|top|bottom)`, `simplify(tol)`, `load("other.glb")`.
- **Anchors (`spot`)**: `car/seat-driver = spot(0, 0.05, 0.1)` creates an empty `Object3D` for `acts.js` `ride`/`reach`/`look` and `shots.js` `in`/`by`.

## 2. Scene Contract (`scene.html` + `scene.json`)

Code builds/loads the set once in `setup(ctx)`; time-varying data (`recorded`, `acts`, `objects`, `shots`, `mounts`, `speed`) lives in `scene.json` beside `scene.html`.

For existing scenes use `code2film inspect scene.html` for revision and lengths, then `--track=shots --start=2 --count=1` for just the needed rows (also `acts`, `objects/<id>`). Pipe `{"rev":"<latest rev>","ops":[["shots",2,{"fov":35}],["acts",1,{"from":4}]]}` to `code2film edit scene.html`. Indices are zero-based, applied in order. Null removes a field. Use `[track,index,deleteCount,...newRows]` to splice. On conflict reread affected rows. Use `--dry-run` for structural checks and `check` for the resulting scene.

For a data-only composition, pipe the successful element edit receipt into `code2film check scene.html --changed` to redraw just its old/new visibility intervals and those of layout peers, followers and avoiding labels. Use the full check after script, asset or mixed track changes, or if custom code reads unrelated fields.

For timing, `inspect scene.html --range=4,5` lists starts in clip seconds [4,5). One op `{"range":[4,5],"shift":0.2}` delays those rows and their numeric ends across tracks, including speed changes. Optional `"tracks":["shots","acts"]` limits scope. Use `{"range":[0,4],"shift":0.25,"ids":["title","unit"]}` for selected 2D elements. Beat, stagger and after relationships are preserved. Linked starts follow anchors. For overlaps, linked starts or inferred ends, add `--resolved` to inspect. This runs the scene and returns acts only as [index,clipStart,clipEnd,row], with null for an open end. Pass in-film receipt seconds to `check scene.html --seconds=4,4.2,...` (up to 12 old/new numeric boundaries sampled).

```html
<canvas id="space"></canvas>
<script type="module">
import { stage, THREE } from 'code2film'
import { mannequin } from 'code2film/figure.js'
import { cast } from 'code2film/acts.js'
import { shoot } from 'code2film/shots.js'

export const film = { width: 1920, height: 1080, fps: 30, seconds: 8 }
let s, perform
const hero = mannequin(new THREE.MeshStandardMaterial({ color: 0xd9541e, roughness: 0.75 }), 'hero')

export async function setup(ctx) {
  s = stage(ctx, { canvas: document.getElementById('space') })
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), new THREE.MeshStandardMaterial({ color: 0xcfcdc8, roughness: 1 }))
  floor.name = 'floor'; floor.position.y = -0.005; floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true
  s.scene.add(floor)
  await s.load('./set.glb')
  s.scene.add(hero.root)
  perform = await cast(s, ctx, [hero])
}

export function draw(t, ctx) {
  perform(t)
  shoot(s, ctx.data.shots, t)
  s.render()
}
</script>
```

Never read `Date.now`, `performance.now`, `setTimeout`, or `requestAnimationFrame` inside `scene.html`.

### Timing a demonstration

For an explainer or a parts breakdown, start with the visible change, its landing time and what must stay clear. Keep one table for the labels, timing and motion. See [shot design](docs/Shot-design.md) for a [Canvas walkthrough](examples/approval/scene.html) and a [Three.js camera move](examples/optics/scene.html).

Import `sequence` and `progress` from `code2film/motion.js`. Start a sequence with a state at zero. Give each following row an `at` and a `hit` in seconds, or omit `hit` to cut. Read `steps.at(t)` on every draw. Set `film.marks` to `steps.marks` so `check` includes the approach, landing and neighboring frames.

Use `channel([{at:0,value:0,ease:"linear"},{at:2,value:1}])` from `code2film/motion.js` for a scalar or equal-size vector. Call the returned function at t for CSS, Canvas or WebGL uniforms. Channel, element, camera and object keys use outgoing ease. A cubic Bézier is [x1,y1,x2,y2] in 0..1. For threes at 30 fps use `{"curve":"smooth","frames":3,"fps":30}`. The exact end always lands. Omit camera ease for its native spline.

Inspect the actual frames for collisions, clipped text and legibility at the intended viewing size. After changing a shot, check the same times and its boundaries again. Repeatable pixels alone cannot tell you whether a viewer can follow the action.

## 3. Actions, Check & Render

```bash
npx @evolvecut/code2film actions search "walk forward" --loop --packs=../evolvecut-packs
npx @evolvecut/code2film check scene.html --packs=../evolvecut-packs
npx @evolvecut/code2film render scene.html -o out.mp4 --packs=../evolvecut-packs
```
