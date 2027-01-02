# code2film 架构

Code2Film 是独立的 Apache-2.0 项目。只依赖 Node、自己的模块与 package.json 声明的包。EvolveCut 使用浏览器运行时、动作搜索、场景数据编辑和模型编译四个入口。设计见 TECH.md，待办见 TODO.md。

## 1. 三个运行的地方

```
命令行（Node）                 预览页（人的浏览器）            场景的页面（iframe 或无头浏览器的一页）
bin/code2film.mjs            src/preview/                    src/browser/
  src/cli/serve.mjs   ──http──▶  preview.html / .js / .css       core.js、runtime.js  沙箱、时间、物体
  src/cli/preview.mjs            只通过 window.SF 驱动 ────────▶  stage.js 等          three.js 的台子
  src/cli/check.mjs   ──DevTools 协议────────────────────────▶   + 场景自己的 html 与模块
  src/cli/render.mjs  ──DevTools 协议────────────────────────▶
                                 （check 与 render 不经过预览页，直接开场景的页面）
  src/cli/model.mjs + src/model/ （纯 Node + WASM，无浏览器、无 GPU：造静态道具与建筑白模 .glb）
```

| 地方 | 文件 | 可以用 | 不可以 |
|---|---|---|---|
| 场景的页面 | `src/browser/`、场景的模块 | DOM、WebGL、three.js、场景旁边的文件 | 真实时钟、计时器、`requestAnimationFrame`、别的来源的网络 |
| 预览页 | `src/preview/` | 浏览器的一切（含时钟与 `requestAnimationFrame`：按住键连续移动相机靠它）；场景只经 `iframe.contentWindow.SF`；场景的数据只经服务的 `/__data` | 直接碰场景的 DOM 或 three 对象 |
| 命令行 | `src/cli/`、`bin/` | Node、机器上已有的浏览器与 ffmpeg | 下载任何东西；引 `src/browser/`（纯计算的 `shared/` 除外）、`src/preview/` 的代码（只当文件送出去） |

## 2. 模块

每个文件开头的注释写它的用法与数据的字段；这里只说它管什么。

| 文件 | 管什么 |
|---|---|
| `src/browser/core.js` | 两个宿主共用的通用层（`docs/evolvecut/TECH.md` §16「运行时的通用层」）：用户代码的沙箱、带种子的 `Math.random`、动画从出生就停着、登记的时间线、一帧的顺序、`settled()`、台子的物体（`objects()`，即 `SF` 的大半）、动作表（`action(名字)` 问宿主）、画法（`configure({ pass })`，TECH §11）、量出来的 3D 毛病（`objects().staged`，TECH §9）、一个物体的小图（`glimpse`）。不认识宿主：code2film 的 `runtime.js` 与 EvolveCut 的 `scene/runtime.js` 都建在它上面，规则只改这一处 |
| `src/browser/runtime.js` | 场景的一面，只做宿主的事：服务给的页面、`film`、`/__data`、`/__action/`；加载场景的模块、调 `setup`、按帧调 `draw`；对外是 `window.SF` |
| `src/browser/viewer.js` | 看的人自己的视角，在页面里算（自由视角、跟随、装在物体里、机位、手持 `held` TECH §10、把视角写成关键帧 `keyAt`）。接手时继承这一刻成片相机的绑定（`in`/`by`）。code2film 的预览与 EvolveCut 的 3D 视口都只发命令 |
| `src/browser/stage.js` | `import { stage } from 'code2film'`。按片子的尺寸建 renderer、scene、camera，定色彩空间、tone mapping、棚拍环境光；`load(url)` 加载 `.glb` 场景与道具（保留节点树与投影）；物体的列出、点取、描述、画框；画看的人的视角、机位的小取景框、景深；把自己登记给 `core.js` |
| `src/browser/product.js` | `code2film/product.js`。商品棚拍的条形柔光箱环境、带环绕贴图的旋转体、圆柱表面凝露与易拉罐。用法见 `examples/product/scene.html` |
| `src/browser/figure.js` | `code2film/figure.js`。白模的人偶：VRM 人体骨骼的名字（`hips`、`leftUpperArm`…），左是 +x、面朝 +z、站在 y = 0，静止时骨骼不转、手臂下垂；记下与混合姿态。摆它的代码以后摆 VRM 角色也一样 |
| `src/browser/ik.js` | `code2film/ik.js`。四肢两节 IK（`reach`），够不着就伸直；`point`、`turnTo` 给重定向用 |
| `src/browser/mocap.js` | `code2film/mocap.js`。动捕重定向：BVH 或 glTF 的一段动作套到人偶上（TECH §8.8）；`action(名字, 人偶)` 取动作包里的动作。姿态只由问的时间定，不留状态 |
| `src/browser/acts.js` | `code2film/acts.js`。人做什么、机位、变速即数据（§3.5 `acts`、`mounts`、`speed`）：`cast` 在 setup 里装好，给回 `perform(t)`，draw 里最先调它。登记在通用层，宿主经 `objects().acts` 拿到算好时间的动作；也交出每一刻量得到的毛病（TECH §9）。拿起时手离物体太远、时刻找不到，抛出说清楚的错 |
| `src/browser/shared/clock.js` | 纯数学模块，供播放器和 CLI 共用。CLI 只可从浏览器目录引入此共享层，不能依赖页面环境。 |
| `src/scene/edit.mjs` | 纯数据入口，`inspectScene` 按轨道和片段时间查询，`editScene` 返回修改后的副本与复核时间。 |
| `src/cli/edit.mjs`、`data.mjs` | 命令行参数、动作时间解析与文件落盘。预览和命令行按同一版本校验并替换场景数据。 |
| `src/browser/motion.js` | 单段进度与状态序列。按秒取任意时刻，复用 keys.js 的曲线。场景通过 film.marks 把采样时间交给 check |
| `src/browser/keys.js` | 物体的关键帧（§3.5 `objects`），由 `perform(t)` 每帧最先摆 |
| `src/browser/shots.js` | `code2film/shots.js`。相机即数据（§3.5 `shots`）：`shoot(stage, shots, t)` 把相机放到 t 时该在的地方 |
| `src/cli/serve.mjs` | 只听 `127.0.0.1` 的小服务（路径表在文件开头）：场景的页面与内联模块、文件变化的通知、场景的数据、运行时与 three.js、动作包里的动作（只出包的 `motion/`）、预览页、场景所在文件夹的文件。每一处都不出自己的文件夹 |
| `src/cli/actions.mjs` | 本机一个文件夹里的动作包（EvolveCut 的包格式，`kind: "action"`，`docs/evolvecut/TECH.md` §12.1；`--packs` 或 `CODE2FILM_PACKS`，evolvecut-packs 的检出）：列出、按 `<包 id>:<段 id>` 给出、搜。`code2film actions search|show` 与 `/__action/` 用它 |
| `src/actions/search.mjs` | 按一句话搜动作的纯函数（不读文件）：code2film 的命令行与 EvolveCut 的引擎（`library/actions.mjs`）用同一份 |
| `src/cli/browser.mjs` | 找机器上的 Chrome / Chromium / Edge 与 ffmpeg；起无头浏览器，经 DevTools 协议开一页（`openScene`） |
| `src/cli/preview.mjs`、`check.mjs`、`render.mjs`、`model.mjs` | 四个命令（TECH §4、§5、§12）；`png.mjs` 读 PNG 的像素 |
| `src/model/` | 给 Agent 造静态道具与建筑白模的 `.glb` 生成器：`math.mjs`（坐标、矩阵与流形校验）、`shapes.mjs`（几何原语、`loft`/`sweep`/`tube`、建筑与 `door`）、`ops.mjs`（布尔、带框 `opening`/`window`、`bevel`、`simplify`、关系摆放、`hinge`）、`import-glb.mjs`（`.glb` 读入）、`parse.mjs` 与 `lang.mjs`（管道脚本语言与 `SPEC`）、`glb.mjs`（单 primitive + `COLOR_0` 写出）、`lint.mjs`（空间尺度检查）、`preview.mjs`（零 GPU 四视图 PNG）、`build.mjs`（统一编译入口） |
| `src/preview/` | 预览页：画面、播放与逐帧、看的人自己的相机、场景的镜头（关键帧的列表与每个的画面、记这一刻、硬切、删除、撤回与重做，都写回场景的数据）、物体树、选中物体的说明、报错。点一下选物体，拖动转视角 |

依赖只有 `three` 与 `manifold-3d`（固定版本，Apache-2.0，仅命令行建模用）。命令行没有别的 npm 依赖。

## 3. 契约

### 3.1 场景（对外最久的契约：写出去的场景都靠它）

一个 html 文件：普通的标记与 CSS，加一个模块脚本，导出

```js
export const film = { width, height, fps, seconds, seed }   // 都可省
export async function setup(ctx) {}   // 一次；等它完成（模型、贴图）
export function draw(t, ctx) {}       // 每帧，t 是从场景开头算起的秒
```

`ctx`：`root`、`stage`、`d`、`fps`、`seed`、`rng(n)`（第 n 条带种子的数列）、`data`（场景的数据，§3.5）。

规矩：同一个 t（与同一份数据）永远是同一张画，任意顺序都行。不读时钟、不用计时器与 `requestAnimationFrame`；`fetch` 只取场景旁边的文件；`Math.random` 带种子、每帧从头开始（给库用，场景自己用 `ctx.rng`）；CSS 动画与 `element.animate()` 由运行时定到 t。

与 EvolveCut 片段的契约（`docs/evolvecut/TECH.md` §3）是同一个，多一个 `film`：单独用时没有 `evolvecut.json`。

### 3.2 物体

一个物体就是 three.js 里有 `name` 的东西。id 是从场景往下的名字路径（`phone/screen`）；同一层重名的后面加 `#2`。没有名字的不是物体：列不出、选不中，它下面有名字的算到最近的有名字的祖先下。3DGS 点云按模型加载，一个模型是一个物体。

### 3.3 `window.SF`（场景的页面给驱动它的一方）

`ready`（加载并 `setup` 完的 promise）、`film`（加 `frames`）、`frame(f)`、`settled()`（这一帧要的都在页面上了，截帧的一方等它）、`errors`；其余是 `core.js` `objects()` 与 `viewer.js` 给的（各自开头有表）：物体树、点取、描述、选中、片子里的一帧（`picture`）、物体的小图（`glimpse`）、看的人的视角与它的命令、量出来的毛病、谁在画。看的人的视角不是片子的一部分：`check` 与 `render` 不调它，场景的相机不被改动。

预览页、`check`、`render` 与 EvolveCut 的 3D 视口都只用这一张表。

### 3.4 命令行

`preview <scene.html> [--port=4400] [--no-open]`、`check <scene.html> [--json]`、`render <scene.html> -o <file.mp4> [--crf=16]`、`model <file.model | -> -o <file.glb> [--preview=<file.png>] [--json]`、`model spec`、`actions search|show`；`--browser=` / `CODE2FILM_BROWSER`、`--ffmpeg=` / `CODE2FILM_FFMPEG`。出错时退出码 1，原因一句话写到 stderr。

`inspect` 返回版本和轨道长度。指定 `--ids=title,price --fields=text,color` 可按 ID 读取属性，`--track=layouts/pair` 读取布局。动作的 `--resolved` 会启动浏览器计算实际起止时间。`edit` 从标准输入读取 `{rev,ops}`，`--dry-run` 只验证。纯元素编辑成功后可将回执传给 `check --changed`，只重绘修改前后受影响的帧。混合轨道、绘制代码或资源变化应重新完整检查。

### 3.5 场景的数据

场景旁边、与场景同名的 `.json`（`scene.html` 的是 `scene.json`），一个对象；没有这个文件就是 `{}`。运行时在 `setup` 之前读它，交给场景作 `ctx.data`。代码建东西，数据定它们怎么动：人与 AI 改的是这份数据，不是代码。下面的键归 code2film 管，字段写在各文件开头：

- **`elements`**（`composition.js`、`shared/elements.js`）：数组顺序为绘制顺序。用稳定 ID 指定文字、图像、图形和效果。`from`、`beat` 或前一个元素的结束时间 `after` 决定起点，省略时按序号乘 `stagger`。加 `delay` 后进入，`to` 为不含末端的绝对时间。局部关键帧可循环。位置跟随、先后顺序和避让按依赖求值，循环引用会报错。
- **`layouts`**（`shared/layout.js`、`shared/grid.js`）：自适应行列、按拍点或时间分配媒体格宽高、固定障碍和动态标注避让。场景 `frame` 可选 stage、safe 或 aboveCaptions。宿主提供安全区与字幕带；独立预览无字幕带时使用安全区。绘制后 `inspect-layout.js` 复核实际边界。
- **`shots`**（`shots.js`）：相机的关键帧，按时间排。`by` 一个物体：眼跟着它的位置走，不跟转向；`in` 一个物体：眼与看点在它自己的坐标里，随它走随它转（车里、电梯里、头上），两者不同写。两次硬切（`cut`）之间是一个镜头，相机连续穿过其中的关键帧，只在头尾起步、停下。另有构图（看几个的中点、`fit`、`frame`）、`arc`、`stop`、`roll`、`shake`、焦点与景深（只在画片子的相机时）、手录的朝向 `take`（`viewer.js` 录，TECH §10）。
- **`acts`** 与 **`recorded`**（`acts.js`）：`recorded` 是短名 → 动作包里的动作或场景旁边的文件；`acts` 是人做什么（走、演一段、离地、伸手、拿住、看向、坐在物体里）或物体自己沿路线 `move`。`from`/`to` 可以是秒，或走路中的时刻（走到离某物体最近时、某个动作结束时），由 `cast` 算一次。
- **`objects`**（`keys.js`）：物体 id → 它在父级里的关键帧（位置、旋转、缩放、可见、到下一个怎么走）；同一个物体不能又有关键帧又被 `move`、`hold`。
- **`mounts`**（`acts.js`）：人在预览或 Studio 里放的机位，`cast` 照它造出有名字的相机挂在那个物体下面，同场景代码自己放的机位；数据换了（宿主不重载页面就换数据时：EvolveCut 的 `SL.data`）每帧开头重造。删掉一个机位时，`viewer.js` `rebase` 把在它那里的关键帧换算到它所在的物体里，画面不变。机位的小取景框只给做片子的人看（`objects().work(true)`）：成片、截图、深度都不画。
- **`speed`**（`acts.js`）：变速。`acts`、`objects` 走场景自己的时间（慢动作里人与物都慢），相机照片段的秒（镜头照常动）；`acts.js` 给出的动作时间换回片段的秒。
- 别的键是场景自己的。
- **写**：命令行和预览共用版本校验与临时文件替换。预览页经服务的 `PUT /__data`（整份数据）。服务只认自己页面发来的请求（看 `Origin`），只写这一个文件，先写到旁边再换上去；写成一个列表里每项一行，方便人与 AI 改一行。文件一变，预览重载场景。撤回与重做在预览页里，只管这次打开预览以来的。
- `check` 与 `render` 读同一份数据。

## 4. 三条主流程

- **预览**：`serve.mjs` 起服务，预览页把 `/__frame` 放进 iframe，等 `SF.ready`，播放时调 `SF.frame(f)`；视角的操作经 `SF` 的命令；「Key here」把视角写进 `shots`。文件夹里有文件变了，服务经 `/__events` 说一声，预览页重开 iframe，回到原来的帧与选中。
- **检查**、**出片**：服务 + `openScene`，直接驱动场景的页面（TECH §4、§5）。

## 5. 与 EvolveCut 的界线

- code2film 的预览只管**一个场景**：看、逐帧、选中物体、叫本机的 AI 改、手动微调。EvolveCut 管多轨时间线、声音、配音、字幕、滤镜、转场与成片。
- 运行时的通用层与选中 3D 物体的机制只在 `core.js` 写一次；EvolveCut 的片段运行时建在它上面，只留自己专有的（挂片段的配置、安全区、字幕带、字体、产品截图、图层量 DOM 元素、画面的动作）（`docs/evolvecut/TECH.md` §16）。
- EvolveCut 的 3D 片段就是用这里的台子、人偶、动捕与镜头写的代码片段，场景数据是它旁边的 `clip.json`。动作在 EvolveCut 里拷进项目的 `assets/actions/`，挂片段时引擎把用到的动作查成表交给通用层；在这里由服务的 `/__action/` 从动作包的文件夹给。
- 动漫引擎（TECH §8，还没做）的分法：**开源的是能力，留着的是审美**。code2film（开源）有运行时、场景数据、关键帧、姿态与 IK、视口、通道、卡通着色与描边的机制、模拟的烘焙，带一套能用、不出彩的默认样子；调好的样子（色阶、描边的线宽与抖动、上墨与漫画化滤镜的成品）是官方包，放在 `evolvecut-official-packs`（收费）或 EvolveCut 里；`3d` 片段接进时间线与缓存、播放器里的 3D 编辑、Agent 的工具与 Skill、短剧的分镜到白模流程在 EvolveCut。
