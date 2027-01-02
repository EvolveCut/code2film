# code2film

Build editable motion graphics and 3D scenes with JavaScript and JSON. Give
a title an ID, move it by a quarter of a second, then check just the frames
that could have changed. An agent can do this without reading the entire scene.

[Watch the example and compare frameworks](https://evolvecut.app/code2film/) ·
[Agent guide](SKILL.md) · [Examples](examples/) · [Apache-2.0](LICENSE)

## Get started

Install [@evolvecut/code2film](https://www.npmjs.com/package/@evolvecut/code2film) or run the CLI directly. Version 0.3.0 adds structured elements, responsive grids, revision-checked edits and targeted frame checks.

```sh
npm install @evolvecut/code2film@0.3.0
npx code2film preview node_modules/@evolvecut/code2film/examples/weekly/scene.html
```

Use Node.js 22 or newer and a local Chrome, Chromium or Edge. MP4 export
also requires FFmpeg with libx264. No model account or API key is required
for local preview, checks or rendering. Only run scenes you trust. They
contain executable JavaScript.

To work from a source checkout instead, run the following commands.

```sh
git clone https://github.com/EvolveCut/code2film.git
cd code2film
npm ci
node bin/code2film.mjs preview examples/weekly/scene.html
```

In a second terminal, from the repository root, try an edit on a copy
(macOS or Linux). The revision protects against stale writes.

```sh
work=$(mktemp -d)
cp examples/weekly/scene.* "$work/"
scene="$work/scene.html"
node bin/code2film.mjs inspect "$scene" --ids=question,verb --fields=text,color
node bin/code2film.mjs inspect "$scene" | node -e '
  const {rev} = JSON.parse(require("node:fs").readFileSync(0, "utf8"))
  console.log(JSON.stringify({rev, ops: [{id:"verb", set:{text:"骑行最远？",from:0.25,to:2.25}}]}))
' | node bin/code2film.mjs edit "$scene" > "$work/change.json"
node bin/code2film.mjs check "$scene" --changed < "$work/change.json"
node bin/code2film.mjs render "$scene" -o "$work/weekly.mp4"
```

Use `--browser=<path>` or `CODE2FILM_BROWSER` and `--ffmpeg=<path>` or
`CODE2FILM_FFMPEG` to select the executables. The CLI uses local tools.

## How scenes work

- **Describe the picture.** [Typography](examples/typography/) uses a four-line
  HTML entry point and a JSON file. Array order sets paint order. Edit text,
  image focus, position, colour and keyframes by ID.
- **Arrange the motion.** Use beats, staggered starts, relative timing,
  loops and followers. Layout groups reserve space for captions. Animated
  weights let one image expand while the others stay in view.
- **Choose a drawing method.** [Canvas](examples/approval/),
  [3D camera moves](examples/orbit/), [optics](examples/optics/),
  [product lighting](examples/product/) and [character blocking](examples/blockout/)
  share the same seekable clock. Use `channel(keys)(t)` for scalar or vector
  animation across CSS, Canvas, WebGL and three.js.
- **Review a change.** `check` redraws sample frames forward, backward and
  after reloading. It reports rendering errors, pixel differences and flat
  frames. Structured layouts also report overflow, possible occlusion and
  failed avoidance. Review warnings visually. For changes to scripts, assets
  or custom dependencies, run the full check.

## What we measured

Local macOS runs. These are **within-project comparisons**. HyperFrames and
Remotion were not benchmarked.

| Task | Baseline | Targeted workflow | Result |
| --- | ---: | ---: | --- |
| Edit an ad’s title, crop focus, grid gap and product timing | 7,554 text tokens | 513 text tokens | Same final scene, 3 tool calls per path |
| Recheck a title edit in the 7-second weekly chart | 210 frames | 68 frames | All 66 changed frames included |
| Check six examples for repeatability | 86 sampled frames | 3 draws per frame | No pixel mismatches in this run |

The first comparison uses the EvolveCut agent tools on the same scene.
Full-file read, rewrite and reread used 2,827 input and 4,727 output tokens.
Field selection, batch editing and rereading used 175 and 338. Counts use
`o200k_base` and exclude tool definitions, system prompts, images and model
reasoning. They measure tool traffic, not end-to-end cost. See
[measurement notes](docs/TECH.md#13-结构化动画和局部复核).

## code2film, HyperFrames and Remotion

| Workflow | code2film 0.3.0 | [HyperFrames](https://github.com/heygen-com/hyperframes) | [Remotion](https://www.remotion.dev/docs/) |
| --- | --- | --- | --- |
| Authoring | HTML module plus optional JSON elements | HTML compositions, CSS and JavaScript | React components and compositions |
| Timing | Seconds, beats, keyframes and `draw(t, ctx)` | [Timed HTML clips and seekable timelines](https://hyperframes.heygen.com/help) | [`useCurrentFrame()`](https://www.remotion.dev/docs/use-current-frame) and sequences |
| Change a title | Inspect its ID and submit a revision-checked patch | Edit the HTML or an exposed variable | Pass [input props](https://www.remotion.dev/docs/parametrized-rendering) to a component |
| Review | Preview and check affected intervals from an edit receipt | Lint, browser preview and snapshots | Studio, Player and [renderStill()](https://www.remotion.dev/docs/renderer/render-still) |

Choose code2film for data-driven edits and frame checks, HyperFrames for
an HTML-first editing workflow, or Remotion to reuse React components
and embed a player in a React app. These are typical workflows, not
exclusive capabilities.

## preview

A page opens with the scene, a transport (Play, one frame back and forward,
a slider; Space and the arrow keys do the same) and the scene's named
objects. Click an object in the picture or its name in the list to choose
it: its box is drawn and its position and size are shown. Save the scene's
file and the page reloads at the same frame with the same choice.

The camera can be taken by hand at any moment, while the film plays too:
drag the picture to turn about what is looked at, Shift-drag to slide, the
wheel for distance, W A S D Q E to move; every one of these also has a
button to hold down and a key. With an object chosen, Follow keeps the
camera on it as it moves. Free camera (C) gives the scene's own camera
back. The free camera is the viewer's: `check` and `render` never see it.

A scene that keeps its shots as data (below) has them listed, and shown
along the time as the film's picture at each key (click one to go there): Key here (N)
writes the view on the page into the scene's data as the key of this
moment (a view that follows an object is kept as one that follows it); a
key can be made a cut or removed; every writing can be undone (⌘Z) and
done again. The scene's file is written at once and the scene reloads.

## render

Every frame is drawn, captured as a PNG and encoded in order: H.264 in an
`.mp4`, tagged Rec. 709 (`--crf=16` by default). A frame that throws stops
the render and leaves no file. Use `check` to test frame repeatability on the rendering machine.

## A scene

One HTML file: markup and CSS as usual, and a module script that exports

```js
export const film = { width: 1920, height: 1080, fps: 30, seconds: 4 }
export async function setup(ctx) {}   // once; awaited (models, textures)
export function draw(t, ctx) {}       // each frame, t in seconds
```

`ctx` gives `root` (the stage element), `stage` (`width`, `height`), `d`
(seconds), `fps`, `seed` and `rng(n)` (a seeded stream of numbers).

A scene never reads a clock. `Date.now`, `performance.now`, timers,
`requestAnimationFrame` and other origins are closed; `fetch` reaches only
files beside the scene. `Math.random` is seeded and starts over with every
frame, so a library that calls it runs as it is. CSS animations and
`element.animate()` never run on their own: they are held from the page's
birth and set to `t` by the runtime.

## The stage

```js
import { stage, THREE } from 'code2film'
const s = stage(ctx, { canvas: document.getElementById('space'), fov: 32 })
s.scene.add(model)          // s.scene, s.camera, s.renderer are three.js's own
s.render()                  // in draw(t)
```

Give every object a person would point at a fixed `name`. An object's id is
its path of names (`phone/screen`); only named objects can be chosen.

## The scene's data, and the camera's shots

A scene's data is the `.json` of its name beside it (`scene.json` for
`scene.html`): one object, given to the scene as `ctx.data`. Code builds
things; the data says how they move, and a person or an AI changes the data,
not the code. The preview writes it; `check` and `render` read the same file.

```js
import { shoot } from 'code2film/shots.js'
export function draw(t, ctx) { /* move things */ shoot(s, ctx.data.shots, t); s.render() }
```

```json
"shots": [
  { "at": 0, "eye": [-8.5, 1.7, 9.5], "look": "hero/hips/spine/chest", "fov": 26 },
  { "at": 2.6, "cut": true, "by": "hero", "eye": [3.4, 1.2, 2.2], "look": "hero/hips/spine/chest", "fov": 40 }
]
```

`at` seconds; `eye` where the camera stands, in metres; `by` an object's id
the eye is counted from and travels with; `look` an object's id or a point;
`fov` degrees upright; `cut` the camera jumps here instead of moving here.

## A figure, IK and motion capture

```js
import { mannequin } from 'code2film/figure.js'
import { mocap } from 'code2film/mocap.js'
import { reach } from 'code2film/ik.js'

const hero = mannequin(material, 'hero')        // bones by VRM's names: hero.bones.leftUpperArm
s.scene.add(hero.root)
const walk = await mocap('./walk.bvh', hero)    // in setup; a BVH beside the scene
const wave = await mocap('./kaykit-everyday.glb', hero, { clip: 'Waving' })   // or one animation of a glTF
const yawn = await mocap('./56_02.bvh', hero, { from: 14.2, to: 18.6 })        // or a part of it, in seconds
walk.play(t)                                    // in draw: as recorded, from where hero.root is
walk.step(metres / walk.cycle.stride)           // or its walking cycle in place, to walk any path
reach(hero.bones.rightUpperArm, hero.bones.rightLowerArm, hero.bones.rightHand, place)
```

A recording fits whatever its skeleton's size and resting pose (a T-pose or
A-pose recording, an arms-down figure; CMU, 100STYLE, KayKit, Quaternius and
Mixamo bone names): the legs' lengths scale it, and each leg is
bent by IK so the ankle is where the recorded one is. `hero.pose()` keeps a
pose and `hero.toward(pose, k, only)` goes k of the way to it, to mix moves
(`only`: just some bones, a wave over legs that stand). `walk.cycle.together`
is where in the cycle the feet pass each other: begin and end a walk there.

### Actions from the action packs

The action packs (EvolveCut's, in a checkout of `evolvecut-packs`: KayKit, Quaternius,
100STYLE: 1,045 actions published; CMU's 2,716 made, held until its terms are confirmed; each with a sentence in English and
Chinese saying what it is, where it goes and what it needs) are looked up by
their words, and named `<pack id>:<clip id>`:

```bash
node bin/code2film.mjs actions search sit down chair --packs=../evolvecut-packs
node bin/code2film.mjs actions search 挥手 --loop --packs=../evolvecut-packs
node bin/code2film.mjs actions show evolvecut/kaykit-everyday:waving --packs=../evolvecut-packs
```

```js
import { action } from 'code2film/mocap.js'
const wave = await action('evolvecut/kaykit-everyday:waving', hero)   // as mocap(); its part of its file
```

### Acts: what the figures do, as data

```js
import { cast } from 'code2film/acts.js'
const perform = await cast(s, ctx, [hero])   // in setup: loads the actions the acts name
perform(t)                                   // in draw, before shoot
```

`ctx.data.recorded` names the actions (a file beside the scene, or an
action's name) and `ctx.data.acts` says what each figure does and when:
`walk` a path at the recorded pace, `clip` an action where it stands (or
`only: "upper"`), `leap`, `reach` an object by IK, `hold` an object in one
hand or both, `look` at one. A time is a second, or a moment of the walks:
`{ "near": "box", "plus": -0.3 }`, `{ "after": "in" }`. The whole list is at
the top of `src/browser/acts.js`.

A scene that names actions is previewed, checked and rendered with the same
`--packs=<folder>` (or `CODE2FILM_PACKS`). The blockout example's `recorded`
takes either: a file beside it, or an action's name. An AI writing a scene
looks actions up the same way and writes their names into the scene's data.

## Not there yet

- Sound, other containers and codecs, a transparent video, more than one
  page drawing at a time.
- The same pixels on another machine: a different graphics card may differ
  by a little.
- Camera moves written as moves (push, pan, orbit, focus pull), exportable on
  their own.
- VRM characters; feet held to the floor while a recorded motion is mixed
  with another; hands and fingers; a recorded walk bent round a tight corner.
- Readiness per frame, for content that settles after each camera move.
- A picture or a video's frame on a face of a model; a 3D point's place on
  the frame, for labels that follow it.
- Asking an AI on this machine to change the chosen object; nudging an
  object by hand.
- Gaussian splats as a second kind of content: each loaded model an object
  of its own, chosen like a mesh.

## License and integrations

The source code is licensed under Apache-2.0. The two BVH motion samples
in examples/blockout are third-party data, excluded from that license.
See [credits](examples/blockout/CREDITS.md) and the
[CMU terms](https://mocap.cs.cmu.edu/). Do not resell the motion data.

Run only scenes you trust. A scene contains executable JavaScript.
For MCP clients, see [EvolveCut CLI](https://github.com/EvolveCut/evolvecut-cli).
