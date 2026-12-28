# 从镜头意图到可复查的动画

每镜先确定观众在落点必须读懂的变化。记录动作起止帧、画面内的主体范围、文字保护区和停留帧。看第一帧、动作中段、落点前后和最后一帧，最后缩到手机宽度看一遍。代码只从当前时间算位置，避免播放顺序改变结果。

## 同一张时间表驱动动画和检查

在场景模块顶层导入 `code2film/motion.js`，按秒写各状态的入场和落点。

```js
import { sequence, progress } from 'code2film/motion.js'
const steps = sequence([
  { at: 0, label: 'Draft' },
  { at: .45, hit: 1.25, label: 'In review' },
  { at: 2, hit: 2.8, label: 'Approved' }
])
export const film = { width: 1280, height: 720, fps: 24, seconds: 4, marks: steps.marks }
```

在 draw(t) 中读 `steps.at(t)`。返回的 from 和 to 是起止行，index 是目标行下标，u 是插值进度，position 是连续的行下标。第一行从 0 秒起静止。后续行从 at 开始，hit 到达后停留，省略 hit 直接切换。同行内可指定 ease，默认 smooth。时间须递增，动作不能重叠。并行动作用各自的表，合并 marks 即可。

单段动画用 `progress(t, at, hit, ease)`。早于起点得到 0，到达落点后得到 1。相机或物体在任意帧都能直接求值。每次调整表后，check 自动复查起点、中段、落点和相邻帧。

## 光学组件拆解

编辑 [optics](../examples/optics/scene.html) 的 pieces，依次调整名称、半径、厚度、颜色、金属度、粗糙度与展开距离。单位保持一致，组装时各层贴合，展开后从最终相机角度检查间隙。名称也用于预览器选取零件。

- 左侧三分之一放标题，右侧放组件。相机沿短弧移动，保持零件在同一视觉轴上。0.4 秒开始，3 秒落稳，最后一秒用于阅读。运动起止速度为零。
- 用环境反射表现亮边，暖色主光勾出切面，铜色密封圈和蓝绿色前片承担辨识。检查最亮一帧，若金属和非金属都成纯白，先降低主光或提高粗糙度。
- 焦距随前片上移调整。确认前片轮廓与后侧卡口仍能分开，标题在独立平面保持清晰。景深是额外的全屏渲染，低配预览可把 blur 设成 0，交付前恢复并复核。它是示意动画，未模拟真实折射。

### 让相机与零件同时落稳

在起点键设置 `ease`，终点键设置 `arc: true` 走短弧。示例用 `shoot(s, shots, t)` 驱动相机，用 `motion.js` 的 `progress(t, start.at, end.at, start.ease)` 控制展开进度，起止秒数只写在相机表中。镜头外的进度限制在 0 和 1。

- 省略 `ease` 沿用跨键连续曲线。显式设置只控制到下一键的区间，位置、观察点、视角、画面偏移和焦点共用同一进度。与默认曲线混用时留意接点速度。
- `smooth` 两端速度为零，`linear` 匀速，`in` 加速，`out` 减速，`hold` 到下一键才换值。跟随物体时这些值仍按当前物体位置求解。切镜用 `cut`，手持记录按原时间回放。
- 运行 `node bin/code2film.mjs check examples/optics/scene.html --frames=10,41,72` 检查运动起止和中间帧。

### 从立体拆解切到平面标注

[diagram](../examples/optics/diagram.html) 可单独渲染，也可接在拆解镜头之后。保持五层的顺序、色彩和中心轴。左侧标签固定，右侧轮廓和对应编号一起亮起。前片、密封圈、外壳依次停留，另外两层只在移动中经过。

- 修改 parts 调整截面、标签与金属渐变。编号从上到下，scan 的 part 从 0 起算。
- 修改 scan 的 at、hit 调整强调节奏。film.marks 直接取自 scan，检查时包含移动中点及落点附近帧。
- 执行 `node bin/code2film.mjs check examples/optics/diagram.html --json`。该镜头为 6 秒、144 帧。接在拆解之后时，对比前镜最后一帧与本镜首帧，检查各层有没有换位、引线是否压住标签。

## 软件审批演示

编辑 [approval](../examples/approval/scene.html) 的 states 表，调整 label、detail、at 和 hit。固定镜头与三列位置，用同一张卡片说明状态流转。移动中轻微上提，落点停止，状态由文字和颜色共同表达。卡片离开后底栏保持可见。长译文先换行或缩短，避免压扁文字。界面用平面色块，状态字不加景深或运动模糊。

## 本地复查

在仓库根目录运行，拆解和审批场景均为 1280×720、24 fps、96 帧。替换路径中的 optics 即可查看 approval。

```sh
node bin/code2film.mjs preview examples/optics/scene.html
node bin/code2film.mjs check examples/optics/scene.html --frames=0,39,72,95 --json
node bin/code2film.mjs render examples/optics/scene.html -o /tmp/optics.mp4
```

检查报告只验证指定帧重绘时是否一致。还要观看导出视频，检查零件交叠、反光跳变、文字裁切和留白。示例使用自绘形状、系统字体与框架原有的 Three.js 舞台，无外部模型、图片或音乐。
