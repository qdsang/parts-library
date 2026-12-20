<script setup>
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'

/**
 * 3D 视图：直接用 three.js 渲染，不再用 <model-viewer>。
 *
 * 换掉 model-viewer 的原因只有一个：尺寸标注要画在场景里。
 * model-viewer 不暴露自己的 scene，标注只能做成叠在上面的 SVG，
 * 一拖动相机，SVG 和模型就错位了（标注得重新按像素反算，永远慢半拍）。
 * 自己管 three 场景之后，标注线/标注文字就是场景里的对象，
 * 和模型同一套相机变换 —— 拖动、自转都天然跟着走。
 *
 * 依赖 three 走动态 import，Vite 会切成单独的 chunk，
 * 不进首屏包；`three/addons/*` 由 three 的 exports 映射到 examples/jsm。
 */

const props = defineProps({
  src: { type: String, default: null },
  modelStatus: { type: String, default: '' },
  // 下载文件名用零件 id，别让用户下载到一堆 board.glb
  name: { type: String, default: 'part' },
  // 厂商 STEP 原件（dir/url），没有就是空
  stepSrc: { type: String, default: '' },
  // 标称尺寸：{ length, width, height, note }，单位 mm
  dimensions: { type: Object, default: () => ({}) },
  // 机械真值：有这层就说明板框和孔位是照图建的，标题栏的措辞跟着换
  mech: { type: Object, default: null },
  // 引脚列表：用来把 30 个排针孔对回具体是哪个脚
  pins: { type: Array, default: () => [] },
  // 与引脚表联动：表里悬停某脚，3D 里对应孔位亮一下
  activePin: { type: String, default: null },
})

const emit = defineEmits(['hover-pin'])

const surveyed = computed(() => props.mech?.grade === 'surveyed')
const vendorCad = computed(() => props.mech?.grade === 'cad')

const holder = ref(null)
const stage = ref(null)

const loading = ref(true)
const ready = ref(false)
const failed = ref(false)
const noWebGL = ref(false)

/* 标注默认打开：看 3D 时最想知道的第一个信息就是"它多大" */
const showDims = ref(true)
// 实物是"排针不焊"的版本，3D 默认只留孔；焊上再看针
const showHeaders = ref(false)
// 引脚标注：每个脚一颗彩色标签，颜色按功能分类（电源/地/ADC/SPI/UART/数字）
const showPinLabels = ref(true)
/** 图例点选：'' = 全部显示，否则只高亮这一类 */
const pinFilter = ref('')
// 没有排针的零件（电机、模块…）不显示这个开关
const hasHeaders = ref(false)
const docHidden = ref(false)
const inView = ref(true)

const dimLabel = computed(() => {
  const d = props.dimensions || {}
  const f = (v) => (typeof v === 'number' && v > 0 ? (Number.isInteger(v) ? v : +v.toFixed(1)) : '—')
  return { length: f(d.length), width: f(d.width), height: f(d.height) }
})

const hasDims = computed(() => {
  const d = props.dimensions || {}
  return [d.length, d.width, d.height].every((v) => typeof v === 'number' && v > 0)
})

/* ------------------------------------------------------------------ *
 * 视角、全屏、孔位悬停
 * ------------------------------------------------------------------ */
const maximized = ref(false)
// 默认顶视：看板子第一眼要的是"哪个脚在哪"，不是立体感。自转去掉了，
// 需要立体感点一下"等轴"，拖一下也能转。
const viewName = ref('top')
const hoverPin = ref(null)
const hoverPos = ref({ x: 0, y: 0 })
const flying = ref(false)
let flyToken = 0

/**
 * 排针孔的模型坐标。
 *
 * 和 scripts/build-assets.mjs 的 mechToModel 是同一套换算：
 * 图纸原点在左下角，模型原点在板心，X = 长、Z = 宽、Y = 高。
 * 这里只算排针孔（悬停要用），安装孔没有脚可对，不用参与。
 */
const pinAnchors = computed(() => {
  const m = props.mech
  const hd = m?.headers
  // 焊盘件（降压/升压这类只有 4 个焊盘、没有排针网格）：拿 mount_holes 当锚点。
  // 孔在 yaml 里是按四角顺序写的，这里按 x 分成左右两组、组内按 y 升序，
  // 再和 pinmap 的 side a / side b 顺序配对——不然 4 个脚一个标签都出不来。
  if (!hd?.count && m?.outline && m?.mount_holes?.length && props.pins?.length === m.mount_holes.length) {
    const halfL0 = m.outline.length_mm / 2
    const halfW0 = m.outline.width_mm / 2
    const top0 = (m.thickness_mm ?? 1.6) / 2
    const xs = [...new Set(m.mount_holes.map((h) => +h.x.toFixed(2)))].sort((p, q) => p - q)
    const midX = xs.length > 1 ? (xs[0] + xs[xs.length - 1]) / 2 : xs[0]
    const colA = m.mount_holes.filter((h) => h.x <= midX).sort((p, q) => p.y - q.y)
    const colB = m.mount_holes.filter((h) => h.x > midX).sort((p, q) => p.y - q.y)
    const sideA = props.pins.filter((p) => p.side === 'a' || p.side === 'left')
    const sideB = props.pins.filter((p) => p.side === 'b' || p.side === 'right')
    const usePins = sideA.length === colA.length && sideB.length === colB.length
      ? [...sideA, ...sideB]
      : props.pins
    return [...colA, ...colB]
      .map((h, i) => (usePins[i] ? { pin: usePins[i], x: h.x - halfL0, y: top0, z: h.y - halfW0 } : null))
      .filter(Boolean)
  }
  if (!hd?.count || !m?.outline || !props.pins?.length) return []
  const halfL = m.outline.length_mm / 2
  const halfW = m.outline.width_mm / 2
  const top = (m.thickness_mm ?? 1.6) / 2
  // side a 在图纸的哪一排、引脚是不是倒着排：由 import-dxf 拿丝印和 pinmap 对齐后写进 mechanical
  // （不同厂商画图方向不一样，写死"y 大的那排是 a"迟早镜像）
  const order = hd.pin_order ?? {}
  const aHigh = order.side_a_row !== 'low'
  // 两列的方向可以各不一样：XIAO 的 pinmap 一边从电源脚数、一边从 D0 数，
  // 一个 flag 盖不住，所以允许 side_b_reversed 单独覆盖（不写就跟 side a 一致）。
  const revA = !!order.side_a_reversed
  const revB = order.side_b_reversed != null ? !!order.side_b_reversed : revA
  const out = []
  // 三种摆法（与 scripts/build-assets.mjs 的 mechToModel 一一对应，改一处必须改另一处）：
  //   along: x（默认）脚沿板长排、两排分在宽度两侧；along: z 脚沿板宽排、两排分在长度两侧；
  //   rows: 1 是单排贴边，位置由 first_y（along x）或 first_x（along z）给。
  // axis: y 是更早的写法（Pico/Nano），等价于"along x + 单排起点 first_y"。
  const alongZ = hd.along === 'z'
  const single = (hd.rows ?? 2) === 1
  const extras = hd.extra_groups ?? []
  const extraIds = new Set(extras.map((g) => g.id).filter(Boolean))
  const place = (g, i, high, rows, gi) => {
    const az = g.along === 'z'
    const one = rows === 1
    const t = (az ? g.first_z_mm ?? 0 : g.first_x_mm ?? 0) + i * g.pitch_mm
    if (az) {
      return {
        x: one
          ? (g.first_x_mm ?? halfL) - halfL
          : (g.group_offset_mm ?? 0) + (high ? (g.row_gap_mm ?? 2.54) / 2 : -(g.row_gap_mm ?? 2.54) / 2),
        z: t - halfW,
      }
    }
    return {
      x: t - halfL,
      z: one
        ? (g.first_y_mm ?? halfW) - halfW
        : rows > 2
          ? (g.first_y_mm ?? halfW) - halfW
          : g.axis === 'y'
            ? (g.first_y_mm ?? 0) + (high ? g.row_gap_mm ?? 2.54 : 0) - halfW
            : (g.group_offset_mm ?? 0) + (high ? (g.row_gap_mm ?? 2.54) / 2 : -(g.row_gap_mm ?? 2.54) / 2),
    }
  }
  for (let r = 0; r < (hd.rows ?? 2); r++) {
    // 单排件（继电器、BH1750、HC-SR501 这类）的 pinmap 可能把脚全挂在 side b 上，
    // 这时用 single_side 指定单排取哪一侧的脚，否则一个标签都出不来。
    const side = single ? hd.single_side ?? 'a' : r === 0 ? 'a' : 'b'
    const high = r === 0 ? aHigh : !aHigh
    const reverse = side === 'a' ? revA : revB
    // 早期样板件的 pinmap 用 left/right 记两侧（引脚图靠这个判断标签左右），这里映射成 a/b
    const want = side
    const sidePins = props.pins.filter((p) =>
      (want === 'a' ? p.side === 'a' || p.side === 'left' : p.side === 'b' || p.side === 'right') &&
      !extraIds.has(p.group)
    )
    for (let i = 0; i < hd.count; i++) {
      const pin = sidePins[reverse ? hd.count - 1 - i : i]
      if (!pin) continue
      out.push({ pin, y: top, ...place(hd, i, high, hd.rows ?? 2, 0) })
    }
  }
  // 附加排针组（只给 pinmap 里挂了 group 的脚出标签）
  for (const [gi, g] of extras.entries()) {
    const gid = g.id ?? `g${gi + 1}`
    const gRows = g.rows ?? 1
    const gPins = props.pins.filter((p) => p.group === gid)
    if (gPins.length !== gRows * g.count) continue
    const rev = !!g.reverse
    for (let r = 0; r < gRows; r++) {
      const high = r === 0 ? g.side_a_row !== 'low' : false
      for (let i = 0; i < g.count; i++) {
        const pin = gPins[rev ? g.count - 1 - i : i + r * g.count]
        if (!pin) continue
        out.push({ pin, y: top, ...place(g, i, high, gRows, 1) })
      }
    }
  }
  return out
})

const VIEWS = [
  { id: 'top', label: '顶', dir: [0, 1, 0] },
  { id: 'iso', label: '等轴', dir: [0.62, 0.42, 0.75] },
  { id: 'front', label: '前', dir: [0.02, 0.08, 1] },
  { id: 'side', label: '侧', dir: [1, 0.08, 0.02] },
  { id: 'bottom', label: '底', dir: [0, -1, 0] },
]

/** 引脚详情文案：只说数据里有的，没有就不写 */
const hoverDetail = computed(() => {
  const p = hoverPin.value
  if (!p) return null
  const fns = (p.functions ?? []).slice(0, 4).join(' · ')
  return {
    title: p.id,
    gpio: p.gpio != null ? `GPIO${p.gpio}` : '非 GPIO',
    fns: fns || '库里的数据只到这一步',
    sub: p.sub ?? '',
  }
})

/* ------------------------------------------------------------------ *
 * three 场景
 * ------------------------------------------------------------------ */
let THREE = null
let renderer = null
let envRT = null
let scene = null
// 板子、脚标、尺寸标注、悬停环都挂在这个组里：左右转 90° 是转它，相机和 up 一律不动。
// 只转 camera.up 的话，脚间距方向会转过去而标签的排布不跟着转，8 个脚的能力块会挤成一团。
let spinGroup = null
// 板子横放（转过 90°/270°）时标签改成竖排：屏幕上脚间距只剩 2.54 的水平空间，
// 横排文字有 6~8mm 宽，八个脚的能力块会糊成一片；竖排块宽只有一个字高 1.68mm，正好塞得下。
let labelVertical = false
let camera = null
let controls = null
// OrbitControls 是动态 import 进来的，只活在 init 里；makeControls 在模块作用域，
// 得先把它存下来，否则"换 up 重建 controls"时会 ReferenceError，整个初始化中断（标签也一起没了）
let OrbitCtor = null
let modelGroup = null
let dimGroup = null
let raf = 0
let disposed = false
let ro = null
let io = null
let modelOffset = null // GLB 被平移到板心，锚点也要减掉同一个偏移
let ringMesh = null
let shadowPlane = null
let pinGroup = null
let tmpVec = null

const ACCENT = 0xff8a3d

function hasWebGL() {
  try {
    const c = document.createElement('canvas')
    const gl = c.getContext('webgl2') || c.getContext('webgl')
    if (!gl) return false
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return true
  } catch {
    return false
  }
}

/** 一帧都别浪费：只在不转的时候停循环，拖动时靠 controls 的 change 事件补渲染 */
/**
 * 标注文字按屏幕像素定字号。
 * Sprite 的 scale 是世界单位，直接按零件尺寸给会被相机距离放大缩小 ——
 * 70mm 的电机上刚好，5mm 的 LED 就糊满屏幕。所以每帧按相机距离反算：
 * 世界单位/像素 = 2·d·tan(fov/2) / 画布高，乘上想要的像素高即可。
 */
function updateLabelScale() {
  const labels = dimGroup?.userData?.labels
  if (!labels || !renderer || !camera) return
  const h = renderer.domElement.clientHeight
  if (!h || h < 40) return // 画布还没量到尺寸，算出来是几千毫米的字
  const k = (2 * Math.tan((camera.fov * Math.PI) / 360)) / h
  const TARGET_PX = 18
  for (const sp of labels) {
    const d = camera.position.distanceTo(sp.position)
    const hh = k * d * TARGET_PX
    sp.scale.set(hh * sp.userData.aspect, hh, 1)
  }
}

/** 明暗判断：给一个材质，决定它的描边用深线还是浅线 */
function addEdges(mesh, mat) {
  if (!mat || !mesh.geometry) return
  const col = mat.color
  if (!col) return
  // 材质色已是线性值，直接算感知亮度
  const lum = 0.2126 * col.r + 0.7152 * col.g + 0.0722 * col.b
  const dark = lum < 0.06 // 黑件：浅色描边
  const light = lum > 0.5 // 白/浅件（舵机壳、白排针塑壳）：深描边压重一点，不然贴在白底上看不出边
  const geo = new THREE.EdgesGeometry(mesh.geometry, 38)
  const line = new THREE.LineSegments(
    geo,
    new THREE.LineBasicMaterial({
      color: dark ? 0xc6d0de : 0x10141a,
      transparent: true,
      opacity: dark ? 0.42 : light ? 0.5 : 0.34,
      depthWrite: false,
    })
  )
  line.name = '__edges'
  line.raycast = () => {}
  mesh.add(line)
}

function renderOnce() {
  if (!renderer || !scene || !camera) return
  // 相机转到板子下方时把地面投影收掉，否则它会盖在模型前面
  if (shadowPlane) shadowPlane.visible = camera.position.y > shadowPlane.position.y + 0.01
  updateLabelScale()
  orientChips()
  renderer.render(scene, camera)
  positionOverlay()
}

/**
 * 脚标的朝向：
 * 视线接近垂直板面 → 躺平（就是参考图那种印刷效果，正着读最舒服）；
 * 真的斜过来 → 改成正对相机，不然字被压扁成一条。
 * 判断用相机方向和板面法线的夹角，不看"按过哪个视角按钮"：
 * 原来按 viewName 判，顶视里轻轻拖一下就整排跳成正对相机 + 缩到 0.72，
 * 看着就像"一拖标签就变小"。
 */
function orientChips() {
  const chips = pinGroup?.userData?.chips
  if (!chips?.length || !camera) return
  const dir = new THREE.Vector3()
  camera.getWorldDirection(dir)
  const flat = Math.abs(dir.y) > 0.985
  const q = camera.quaternion
  // 脚标挂在 spinGroup 下面，转过 90° 后父组带旋转：世界朝向要换成局部四元数再写回去
  const pq = new THREE.Quaternion()
  const toLocal = (m, qw) => {
    if (!m.parent) return qw.clone()
    m.parent.getWorldQuaternion(pq)
    return qw.clone().premultiply(pq.invert())
  }
  if (flat) {
    // 躺平但要顺着屏幕读：顶视的 up 从 -Z 换成了 -X，如果继续用固定的
    // Euler(-90°,0,0)，字会躺成竖排。改成按"相机的右方向"铺文字。
    const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0)
    right.y = 0
    if (right.lengthSq() < 1e-6) right.set(0, 0, 1)
    right.normalize()
    const n = new THREE.Vector3(0, 1, 0)
    const fwd = new THREE.Vector3().crossVectors(n, right)
    const mtx = new THREE.Matrix4().makeBasis(right, fwd, n)
    const qw = new THREE.Quaternion().setFromRotationMatrix(mtx)
    for (const m of chips) {
      m.quaternion.copy(toLocal(m, qw))
      m.scale.setScalar(1)
      m.visible = true
      // 外扩方向可能是 X（脚沿板宽排的件），这里按建的时候记下来的轴复位
      const ax = m.userData.outAxis ?? 'z'
      if (m.userData.out != null) m.position[ax] = m.userData.out
    }
    return
  }
  // 斜视时只转朝向、不改大小也不挪位置：缩小和往外推都会让整排在拖动过程中"缩一下"，
  // 而且每个脚的能力块是用户要看的信息，藏掉就白标了。
  for (const m of chips) {
    m.quaternion.copy(toLocal(m, q))
    m.scale.setScalar(1)
    m.visible = true
    const ax = m.userData.outAxis ?? 'z'
    if (m.userData.out != null) m.position[ax] = m.userData.out
  }
}

/**
 * 拖动时指针必然扫过一排孔，不掐掉悬停就会一路弹提示，所以有个 dragging 闸
 */
let dragging = false

function clearHover() {
  if (!hoverPin.value) return
  hoverPin.value = null
  emit('hover-pin', null)
  renderOnce()
}

/**
 * 孔位悬停：不做射线求交，直接把孔心投影到屏幕上找最近的一个。
 *
 * 通孔在网格里是"缺口"，射线打上去会漏过去；孔心投影则永远稳定，
 * 代价是要自己判个距离阈值。30 个点的距离计算，比一次 raycast 还便宜。
 */
function projectAnchor(a, rect) {
  tmpVec.set(a.x - modelOffset.x, a.y - modelOffset.y + 0.06, a.z - modelOffset.z)
  // 左右转过 90° 之后模型坐标和屏幕对不上，先用组的矩阵把它摆到世界
  if (spinGroup) {
    spinGroup.updateMatrixWorld()
    tmpVec.applyMatrix4(spinGroup.matrixWorld)
  }
  tmpVec.project(camera)
  return {
    x: (tmpVec.x * 0.5 + 0.5) * rect.width,
    y: (-tmpVec.y * 0.5 + 0.5) * rect.height,
    visible: tmpVec.z < 1,
  }
}

function positionOverlay() {
  if (!ringMesh || !camera || !modelOffset) return
  const a = hoverPin.value ? pinAnchors.value.find((x) => x.pin.id === hoverPin.value.id) : null
  ringMesh.visible = !!a
  if (!a) return
  // 有排针时要抬到塑胶条上面，否则环会被挡在针座里看不见
      const ringLift = showHeaders.value ? 2.7 : 0.35
      ringMesh.position.set(a.x - modelOffset.x, a.y - modelOffset.y + ringLift, a.z - modelOffset.z)
  // 提示框跟着孔走：从表里悬停进来的也要有位置
  const rect = renderer.domElement.getBoundingClientRect()
  const s = projectAnchor(a, rect)
  hoverPos.value = { x: s.x, y: s.y }
}

function onPointerMove(e) {
  if (dragging || !ready.value || !camera || !modelOffset) return
  const rect = renderer.domElement.getBoundingClientRect()
  const mx = e.clientX - rect.left
  const my = e.clientY - rect.top
  let best = null
  let bestD = 16 // 像素阈值：太大就抢相邻脚了
  for (const a of pinAnchors.value) {
    const s = projectAnchor(a, rect)
    if (!s.visible) continue
    const d = Math.hypot(s.x - mx, s.y - my)
    if (d < bestD) {
      bestD = d
      best = { a, s }
    }
  }
  if (best) {
    hoverPos.value = { x: best.s.x, y: best.s.y }
    if (hoverPin.value?.id !== best.a.pin.id) {
      // 画布接管：来源不记成 table，否则移开时会被当成"表里的悬停"清不掉
      pinnedBy.value = null
      hoverPin.value = best.a.pin
      emit('hover-pin', best.a.pin.id)
      renderOnce()
    }
  } else if (pinnedBy.value !== 'table') {
    clearHover()
  }
}

/** 悬停来源：表里来的和画布来的不能互相清掉 */
const pinnedBy = ref(null)

function onPointerLeave() {
  if (pinnedBy.value === 'table') return
  clearHover()
}

/**
 * 缩放手感：鼠标滚轮一格 delta 约 100，触摸板双指一扫能到 300 以上，
 * 内置缩放按 delta 直接乘系数，触摸板一滑就冲到尽头。
 * 这里把各种 delta 归一成一个步长（每步最多 ±30%），pinch（ctrlKey）再放细。
 */
function onWheel(e) {
  if (!ready.value || !camera || !controls) return
  e.preventDefault()
  const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1
  const raw = e.deltaY * unit
  const step = Math.max(-0.3, Math.min(0.3, raw * (e.ctrlKey ? 0.0035 : 0.0016)))
  const from = controls.target
  const dir = camera.position.clone().sub(from)
  const dist = dir.length()
  const next = Math.min(Math.max(dist * (1 + step), controls.minDistance), controls.maxDistance)
  if (Math.abs(next - dist) < 1e-4) return
  dir.setLength(next)
  camera.position.copy(from).add(dir)
  viewName.value = ''
  renderOnce()
}

/** OrbitControls 的构造：up 一变就得按新 up 重来一遍，所以参数化 */
function makeControls(target) {
  if (!OrbitCtor) return null
  const c = new OrbitCtor(camera, renderer.domElement)
  c.enableDamping = false
  c.enablePan = false
  // 触摸板轻滑就是一次拖动，灵敏度 1 容易一甩就转飞
  c.rotateSpeed = 0.8
  // 缩放自己接管（onWheel）：内置的按 wheel delta 直接乘，触摸板一步到底
  c.enableZoom = false
  c.autoRotateSpeed = 1.6
  c.minDistance = 1
  c.maxDistance = 5000
  c.target.copy(target ?? new THREE.Vector3())
  c.addEventListener('change', () => {
    renderOnce()
  })
  // 手动拖过就不再算"顶视"了：按钮高亮取消，脚标改成正对相机（躺着看会被压扁）
  c.addEventListener('start', () => {
    dragging = true
    if (pinnedBy.value !== 'table') clearHover()
    viewName.value = ''
  })
  c.addEventListener('end', () => {
    dragging = false
  })
  c.update()
  return c
}

/**
 * 换 camera.up 之后必须重建 controls。
 *
 * OrbitControls 内部把 up 压到 Y 轴算球坐标（那个四元数在构造时算一次、没有 setter）。
 * 顶/底视图把 up 换成 ±X 之后，相机视线正好沿着构造时的 up，极角锁死在 0/180，
 * 表现就是"鼠标怎么拖都转不动"。重建一次把基准对齐到新 up，代价可以忽略。
 */
function rebuildControls() {
  const tgt = controls ? controls.target.clone() : new THREE.Vector3()
  if (controls) controls.dispose()
  controls = makeControls(tgt)
}

/**
 * 左右各转 90°：转的是整块板（连同脚标、尺寸标注），相机和 up 一动不动。
 *
 * 不能只转 camera.up —— 那样屏幕上的"脚间距方向"转过去了，而标签的排布还按模型轴铺，
 * 8 个脚的能力块会挤成一团。整组转之后，脚间距方向和标签铺开方向在屏幕上的关系没变，
 * 块宽 1.68mm 仍然小于 2.54 的间距，排得开；文字由 orientChips 按世界朝向重排，仍然正读。
 */
function turn90(sign) {
  if (!spinGroup || !camera || !controls) return
  spinGroup.rotation.y += (sign * Math.PI) / 2
  spinGroup.updateMatrixWorld(true)
  // 90°/270° 时板子长边横过来，脚间距方向在屏幕上只剩 2.54，必须换竖排才排得开
  const quarter = Math.round(spinGroup.rotation.y / (Math.PI / 2))
  const sideways = Math.abs(quarter % 2) === 1
  if (sideways !== labelVertical) {
    labelVertical = sideways
    buildPinLabels()
  }
  orientChips()
  // 板子在屏幕上转过来，包围盒的长宽互换，重新收一次景免得标被切掉
  refit(fitFactor())
  renderOnce()
}

/** 视角切换：把相机沿指定方向推到同样的距离，380ms 缓动，不做瞬移 */
function setView(id) {
  const v = VIEWS.find((x) => x.id === id)
  if (!v || !camera || !controls) return
  viewName.value = id
  // 顶/底视图：视线必须严格垂直，否则只能靠微小偏移凑，板子在屏幕上就是歪的。
  // 视线和 up 共线会算出退化矩阵，所以顶/底把 up 换成 ±X：板子长边竖起来、
  // USB 口朝上，跟实物照片摆的一个方向。
  const flat = id === 'top' || id === 'bottom'
  applyDimView()
  camera.up.set(flat ? (id === 'top' ? -1 : 1) : 0, flat ? 0 : 1, 0)
  // 顶/底把 up 换成 ±X，而 OrbitControls 的球坐标基准是构造时按旧 up 算死的私有 quat：
  // 顶视时视线正好和旧 up 共线，极角卡在 0，鼠标怎么拖都不动。有 setter 能改就不用了。
  rebuildControls()
  controls.update()

  const dist = camera.position.distanceTo(controls.target)
  const dir = new THREE.Vector3(...v.dir).normalize()
  const from = camera.position.clone()
  const to = dir.multiplyScalar(dist).add(controls.target)
  const t0 = performance.now()
  const dur = 380
  flying.value = true
  const tok = ++flyToken
  const step = () => {
    if (tok !== flyToken) return
    const k = Math.min(1, (performance.now() - t0) / dur)
    const e = k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k)
    camera.position.lerpVectors(from, to, e)
    camera.lookAt(controls.target)
    renderOnce()
    if (k < 1) requestAnimationFrame(step)
    else {
      flying.value = false
      controls.update()
      // 换视角后重新取景：斜视的包围盒比顶视宽一圈，沿用顶视的距离会显得又小又空
      refit(fitFactor())
      renderOnce()
    }
  }
  step()
}

function toggleMax() {
  maximized.value = !maximized.value
  // 容器尺寸变了，ResizeObserver 会跟上；这里补一次取景，让最大化后真的铺满
  nextTick(() => {
    setTimeout(() => {
      resize()
      refit(maximized.value ? 1.3 : 1.75)
      renderOnce()
    }, 30)
  })
}

function onKey(e) {
  if (e.key === 'Escape' && maximized.value) toggleMax()
}

/** 把当前画面存成 PNG：写文档、发群里报问题时比截图干净 */
function saveShot() {
  if (!renderer) return
  renderOnce()
  const a = document.createElement('a')
  a.href = renderer.domElement.toDataURL('image/png')
  a.download = `${props.name}-3d.png`
  a.click()
}

// 排针与塑胶条属于"焊上去的"，裸板状态就整组藏掉，只留板上通孔
function applyHeaderVisibility() {
  if (!modelGroup) return
  let found = false
  modelGroup.traverse((o) => {
    if (!o.name || !o.name.startsWith('header-')) return
    found = true
    o.visible = showHeaders.value
  })
  hasHeaders.value = found
}

watch(showHeaders, () => {
  applyHeaderVisibility()
  renderOnce()
})

watch(showPinLabels, () => {
  if (pinGroup) pinGroup.visible = showPinLabels.value
  renderOnce()
})

async function init() {
  if (!props.src) {
    loading.value = false
    return
  }
  if (!hasWebGL()) {
    noWebGL.value = true
    failed.value = true
    loading.value = false
    return
  }
  try {
    THREE = await import('three')
    const [{ GLTFLoader }, { OrbitControls }] = await Promise.all([
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/controls/OrbitControls.js'),
    ])
    if (disposed) return

    await nextTick()
    const el = stage.value
    if (!el) return

    scene = new THREE.Scene()
    spinGroup = new THREE.Group()
    scene.add(spinGroup)

    camera = new THREE.PerspectiveCamera(35, 1, 0.1, 4000)
    camera.position.set(60, 45, 75)

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
    renderer.outputColorSpace = THREE.SRGBColorSpace
    // 线性色调映射：零件配色是照着实物色板定的（GLB 里已按 sRGB→线性写入）。
    // ACES 会把红板压成粉、把深色洗灰，整屏"发虚"；模型本身没有过曝高光，
    // 用线性映射，颜色基本所见即所得。
    renderer.toneMapping = THREE.LinearToneMapping
    renderer.toneMappingExposure = 1.0
    el.appendChild(renderer.domElement)

    // 光照：房间环境贴图给缝隙/孔壁一点漫反射，主光给方向感和金属高光，
    // 侧逆光把器件边缘勾出来（暗色 PCB 上的黑芯片靠这条边才分得开），底部补光托住朝下的面
    const roomEnv = await import('three/addons/environments/RoomEnvironment.js')
    const pmrem = new THREE.PMREMGenerator(renderer)
    envRT = pmrem.fromScene(new roomEnv.RoomEnvironment(), 0.04)
    scene.environment = envRT.texture
    scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9a9a, 0.85))
    const key = new THREE.DirectionalLight(0xffffff, 2.1)
    key.position.set(60, 90, 70)
    scene.add(key)
    const fill = new THREE.DirectionalLight(0xffffff, 0.7)
    fill.position.set(-70, 40, -50)
    scene.add(fill)
    const rim = new THREE.DirectionalLight(0xffffff, 0.9)
    rim.position.set(-40, 55, 85)
    scene.add(rim)
    const bounce = new THREE.DirectionalLight(0xffffff, 0.45)
    bounce.position.set(10, -80, 30)
    scene.add(bounce)

    OrbitCtor = OrbitControls
    controls = makeControls(new THREE.Vector3())

    const loader = new GLTFLoader()
    const gltf = await new Promise((resolve, reject) =>
      loader.load(props.src, resolve, undefined, reject)
    )
    if (disposed) return

    modelGroup = new THREE.Group()
    modelGroup.add(gltf.scene)
    spinGroup.add(modelGroup)

    applyHeaderVisibility()
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return
      const mats = Array.isArray(o.material) ? o.material : [o.material]
      for (const m of mats) {
        if (m) m.envMapIntensity = (m.metalness ?? 0) > 0.35 ? 0.55 : 0.35
      }
      // 轮廓描边：同色系器件挨在一起时（黑芯片贴黑 PCB）只靠明暗分不开，
      // 沿几何折边描一条极细的线，把每个件的边界勾出来
      addEdges(o, mats[0])
    })

    // 把模型挪到原点，标注线才有对称的参考
    const raw = new THREE.Box3().setFromObject(gltf.scene)
    const center = raw.getCenter(new THREE.Vector3())
    gltf.scene.position.sub(center)
    modelOffset = center
    tmpVec = new THREE.Vector3()

    // 地面柔和投影：没有它模型像贴在白纸上飘着；用径向渐变贴图，不占渲染通道
    {
      const size3 = raw.getSize(new THREE.Vector3())
      const foot = Math.max(size3.x, size3.z, size3.y * 0.7)
      const sc = document.createElement('canvas')
      sc.width = sc.height = 256
      const g = sc.getContext('2d')
      const grd = g.createRadialGradient(128, 128, 8, 128, 128, 128)
      grd.addColorStop(0, 'rgba(25,30,42,0.26)')
      grd.addColorStop(0.5, 'rgba(25,30,42,0.11)')
      grd.addColorStop(1, 'rgba(25,30,42,0)')
      g.fillStyle = grd
      g.fillRect(0, 0, 256, 256)
      const stex = new THREE.CanvasTexture(sc)
      stex.colorSpace = THREE.SRGBColorSpace
      shadowPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(foot * 1.85, foot * 1.85),
        new THREE.MeshBasicMaterial({ map: stex, transparent: true, depthWrite: false })
      )
      shadowPlane.rotation.x = -Math.PI / 2
      shadowPlane.position.set(0, raw.min.y - center.y - 0.3, 0)
      shadowPlane.renderOrder = -1
      scene.add(shadowPlane)
    }

    // 悬停高亮环：画在孔上的一圈橙色，比改材质省事，也不用碰 GLB 的部件
    ringMesh = new THREE.Mesh(
      new THREE.TorusGeometry(1.15, 0.11, 8, 28),
      new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.9 })
    )
    ringMesh.rotation.x = -Math.PI / 2
    ringMesh.visible = false
    spinGroup.add(ringMesh)

    renderer.domElement.addEventListener('pointermove', onPointerMove)
    renderer.domElement.addEventListener('pointerleave', onPointerLeave)
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false })
    window.addEventListener('keydown', onKey)

    // 先按真实画布尺寸把 aspect 定下来，再取景。反过来的话 refit 用旧 aspect 算距离，
    // 宽高比一变两侧就被切掉（标签正好在两侧外沿，最先被切）。
    resize()
    fitCamera()
    // 先出脚标再出尺寸：标注线要躲到标签外侧，得先知道标签伸到哪儿
    buildPinLabels()
    buildDims()
    // 标签会伸到板子外面，取景要按"模型 + 标签"的整体来收
    refit(fitFactor())

    ro = new ResizeObserver(resize)
    ro.observe(el)

    ready.value = true
    loading.value = false
    renderOnce()
  } catch (e) {
    console.warn('[3D] 初始化失败', e)
    failed.value = true
    loading.value = false
  }
}

function fitCamera() {
  const box = new THREE.Box3().setFromObject(modelGroup)
  const sphere = box.getBoundingSphere(new THREE.Sphere())
  const size = box.getSize(new THREE.Vector3())
  const M = Math.max(size.x, size.y, size.z) || 1
  // 1.55：留出标注线和数字占的边，不然标在右侧的高度数字会被画布切掉
  const dist = (sphere.radius / Math.sin((camera.fov * Math.PI) / 360)) * 1.15
  // 默认顶视：先按顶视的方向摆相机（up 换成 -X，长边竖起来、USB 朝上），再交给 refit 收紧
  const v = VIEWS.find((x) => x.id === viewName.value) ?? VIEWS[0]
  const flat = viewName.value === 'top' || viewName.value === 'bottom'
  camera.up.set(flat ? (viewName.value === 'top' ? -1 : 1) : 0, flat ? 0 : 1, 0)
  // up 换了，旧 controls 的球坐标基准就作废了，不重建的话顶视根本拖不动
  rebuildControls()
  camera.position.copy(new THREE.Vector3(...v.dir).normalize().multiplyScalar(dist))
  camera.near = Math.max(dist / 200, 0.01)
  camera.far = dist * 40
  camera.updateProjectionMatrix()
  // 视线中心往下一档：长/宽两条标注线画在模型下方，居中到模型上会让它们被底部工具条盖住
  controls.target.set(0, M * 0.02, 0)
  controls.update()
}

/** 取景用的包围盒：模型 + 引脚标签 + 尺寸标注，不然标到板外的那圈会被画布切掉 */
function sceneBox() {
  const box = new THREE.Box3().setFromObject(modelGroup)
  if (pinGroup && pinGroup.visible && pinGroup.children.length) box.union(new THREE.Box3().setFromObject(pinGroup))
  // Sprite 的 scale 是"按相机距离反算像素高度"来的，帧还没跑起来时可能是上一个相机距离留下的
  // 巨大值，直接并进包围盒会把相机推到几百米外。这里只算线，字就跟着线走。
  if (dimGroup && dimGroup.visible) {
    for (const c of dimGroup.children) {
      if (c.isSprite) {
        // 字本身不进盒（scale 是动态的），但位置要算上，留 1.5mm 给字高
        box.expandByPoint(c.position).expandByScalar(1.5)
        continue
      }
      box.union(new THREE.Box3().setFromObject(c))
    }
  }
  return box
}

/**
 * 取景余量：旧值 1.1 / 1.0 太保守，模型只占画布中间一小团，四周全是空白，
 * 看着又小又糊。收近一档，标注线/文字仍留得出边。
 */
function fitFactor() {
  return viewName.value === 'top' || viewName.value === 'bottom' ? 0.94 : 0.84
}

/**
 * 只改距离、不改方向地重新取景。
 *
 * 最大化后画布变大，透视相机的张角没变，模型在画面里还是原来那么"小"，
 * 四周一圈空白就白占了。这里按当前视角方向缩进去一点，把细节铺开。
 */
function refit(factor) {
  if (!camera || !controls || !modelGroup) return
  flyToken++ // 打断还在飞的视角动画，不然它结束后会把距离改回去
  flying.value = false
  // 用包围盒八个角投到相机平面上算，比"包围球 + 竖直角"贴合得多：
  // 球在斜视角下会被对角线撑大，模型就缩成一小团
  const box = sceneBox()
  // 先把视线中心挪到"模型 + 标注"整体的中心，再算距离：
  // 否则标签只往一侧长，画面整体偏一边，另一侧白空一片
  const center = box.getCenter(new THREE.Vector3())
  const delta = center.clone().sub(controls.target)
  controls.target.add(delta)
  camera.position.add(delta)
  const target = controls.target.clone()
  const dir = camera.position.clone().sub(target).normalize()
  const right = new THREE.Vector3().crossVectors(camera.up, dir).normalize()
  const up = new THREE.Vector3().crossVectors(dir, right).normalize()
  let halfW = 0
  let halfH = 0
  let depth = 0
  const v = new THREE.Vector3()
  for (let i = 0; i < 8; i++) {
    v.set(
      i & 1 ? box.max.x : box.min.x,
      i & 2 ? box.max.y : box.min.y,
      i & 4 ? box.max.z : box.min.z
    ).sub(target)
    halfW = Math.max(halfW, Math.abs(v.dot(right)))
    halfH = Math.max(halfH, Math.abs(v.dot(up)))
    depth = Math.max(depth, -v.dot(dir))
  }
  const fovV = (camera.fov * Math.PI) / 180
  const fovH = 2 * Math.atan(Math.tan(fovV / 2) * camera.aspect)
  // 画布上下各压着一条浮层（上面图例、下面工具条），取景只按中间那块可用区算，
  // 不然板子的头尾正好被浮层盖住 —— 之前 51mm 线头、底部的宽标注都是这么被吃的。
  // ready 还是 false 时舞台是 display:none，量出来是 0；这时不能拿它算比例，否则整块图会飞掉
  const fullH = (stage.value?.clientHeight ?? 0) > 80 ? stage.value.clientHeight : 460
  const PAD_TOP = 46
  const PAD_BOT = 64
  // 只有正俯视/正仰视会被浮层夹住上下；斜视的图形是扁的，本来就落不到那两条上
  const flatView = viewName.value === 'top' || viewName.value === 'bottom'
  const usable = flatView ? Math.max(0.55, (fullH - PAD_TOP - PAD_BOT) / fullH) : 1
  const dist =
    Math.max(halfH / (Math.tan(fovV / 2) * usable), halfW / Math.tan(fovH / 2)) * factor + depth
  camera.position.copy(dir.multiplyScalar(dist).add(target))
  // 可用区的中心比画布中心低 (PAD_BOT - PAD_TOP)/2，视线中心跟着往下挪同样的量
  const shift = ((PAD_BOT - PAD_TOP) / 2 / fullH) * 2 * dist * Math.tan(fovV / 2)
  // 往上抬视线 = 内容在画面里往下走，所以这里取负，让板子落到可用区中间
  camera.position.addScaledVector(up, -shift)
  controls.target.addScaledVector(up, -shift)
  camera.near = Math.max(dist / 200, 0.01)
  camera.far = dist * 40
  camera.updateProjectionMatrix()
  controls.update()
}

function resize() {
  const el = stage.value
  if (!el || !renderer || !camera) return
  const w = el.clientWidth
  const h = el.clientHeight
  if (!w || !h) return
  renderer.setSize(w, h, false)
  renderer.domElement.style.width = '100%'
  renderer.domElement.style.height = '100%'
  camera.aspect = w / h
  camera.updateProjectionMatrix()
  renderOnce()
}

/* ------------------------------------------------------------------ *
 * 引脚标注：每个脚一颗彩色标签 + 一根引线，画在板面上、躺在板平面里
 *
 * 为什么是"躺平"的平面而不是 Sprite：默认顶视，标签要和板子共面（像丝印），
 * 屏幕上就是一张正视图。Sprite 永远正对相机，一转就飘在板子外面，读起来更乱。
 * 颜色按功能分类，和引脚图用的是同一套语义（电源红 / GND 黑 / ADC 绿 / SPI 紫 / UART 灰 / 数字蓝）。
 * ------------------------------------------------------------------ */
const PIN_CATS = {
  power: { text: '电源', color: '#e5484d' },
  ground: { text: 'GND', color: '#25262b' },
  analog: { text: 'ADC', color: '#2f9e44' },
  spi: { text: 'SPI', color: '#7c5cff' },
  i2c: { text: 'I2C', color: '#0f9b8e' },
  uart: { text: 'UART', color: '#5b6472' },
  digital: { text: '数字', color: '#2f6feb' },
  pwm: { text: 'PWM', color: '#8b5cf6' },
  touch: { text: '触摸', color: '#d6336c' },
  strap: { text: '启动', color: '#c2410c' },
  reset: { text: '复位', color: '#8a6d3b' },
  nc: { text: '空脚', color: '#9aa0a6' },
}
// 有多个功能时按这个顺序取"最该标"的那个：地 > 电源 > 通信 > ADC > PWM > 数字
const CAT_ORDER = [
  'ground', 'power', 'uart', 'spi', 'i2c', 'analog', 'pwm', 'digital', 'touch', 'strap', 'reset', 'nc',
]
/** pinmap 的 functions 同义写法归到同一类（adc 与 analog 是同一件事） */
const FN_TO_CAT = {
  power: 'power',
  ground: 'ground',
  analog: 'analog',
  adc: 'analog',
  uart: 'uart',
  spi: 'spi',
  i2c: 'i2c',
  digital: 'digital',
  pwm: 'pwm',
  touch: 'touch',
  strap: 'strap',
  strapping: 'strap',
  reset: 'reset',
  nc: 'nc',
  // 这几个不值得单开一类：中断/32K 晶振本质还是数字脚，RGB 走的是 PWM，USB 的 D± 也是数字脚
  interrupt: 'digital',
  xtal32k: 'digital',
  rgb: 'pwm',
  usb: 'digital',
}
function fnToCat(f) {
  const s = String(f ?? '').toLowerCase()
  if (FN_TO_CAT[s]) return FN_TO_CAT[s]
  // 早期 pinmap 里写过 "i2c-candidate" 这种带后缀的能力名，取前缀归类，别让整排都退化成"数字"
  const hit = Object.keys(FN_TO_CAT).find((k) => s.startsWith(k))
  return hit ? FN_TO_CAT[hit] : null
}
function catOf(pin) {
  // 走一遍 fnToCat：functions 里可能写的是 i2c-candidate 这类别名，直接比字符串会一律落到"数字"
  const cats = (pin?.functions ?? []).map(fnToCat).filter(Boolean)
  return CAT_ORDER.find((k) => cats.includes(k)) ?? 'digital'
}

/** 图例上每类的脚数：0 的类别直接不显示，免得点了没反应 */
const pinCatCount = computed(() => {
  const n = {}
  for (const a of pinAnchors.value) {
    // 图例上的数是"点这一类会亮几个脚"，脚兼几类就计几次
    const cats = [...new Set((a.pin.functions ?? []).map(fnToCat).filter(Boolean))]
    for (const k of cats.length ? cats : [catOf(a.pin)]) n[k] = (n[k] ?? 0) + 1
  }
  return n
})

/**
 * 一颗标签：圆角矩形 + 两行字。
 *   第一行：丝印名（没有丝印就用 id，比如 3V3 / EN / io4）
 *   第二行：GPIO 号或能力缩写，让"这个脚到底是几号/能干什么"不用悬停也能看出来
 * 高度 3mm：一行时留 2.3mm 的空，但两行要一起读，索性按两行定高。
 */
const CHIP_H = 2.4
const CHIP_PX_PER_MM = 132

function makeChip(text, bg, fg = '#fff', weight = 700, pxPerMm = CHIP_PX_PER_MM, vertical = false, h = CHIP_H, stroke = null) {
  const ch = Math.round(h * pxPerMm)
  const f = `${weight} ${Math.round(ch * (vertical ? 0.56 : 0.5))}px ui-monospace, SFMono-Regular, Menlo, monospace`
  const padX = Math.round(ch * 0.26)

  const probe = document.createElement('canvas').getContext('2d')
  probe.font = f

  const c = document.createElement('canvas')
  const g0 = c.getContext('2d')
  g0.font = f
  let cw
  let chh
  if (vertical) {
    // 竖排：一个标签挤在 2.54 的节距里，横向展不开，就竖着往上长。
    // 每个字单独画在 ch×ch 的方格正中，字是正的，标签竖着排一串。
    const chars = [...text]
    cw = ch
    chh = Math.max(ch, Math.ceil(chars.length * ch * 1.0))
    c.width = cw
    c.height = chh
  } else {
    cw = Math.ceil(g0.measureText(text).width + padX * 2)
    chh = ch
    c.width = cw
    c.height = chh
  }
  const g = c.getContext('2d')
  const r = ch * 0.26
  // 圆角矩形路径复用：填充一次，需要时再描一次边
  const rr = () => {
    g.beginPath()
    g.moveTo(r, 0)
    g.arcTo(cw, 0, cw, chh, r)
    g.arcTo(cw, chh, 0, chh, r)
    g.arcTo(0, chh, 0, 0, r)
    g.arcTo(0, 0, cw, 0, r)
    g.closePath()
  }
  g.fillStyle = bg
  rr()
  g.fill()
  // 副块用"白底 + 彩色描边"：和主块并排时靠边框分开，不会连成一根长条
  if (stroke) {
    g.lineWidth = Math.max(2, ch * 0.055)
    g.strokeStyle = stroke
    rr()
    g.stroke()
  }

  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillStyle = fg
  g.font = f
  if (vertical) {
    const chars = [...text]
    const cell = chh / chars.length
    chars.forEach((ch1, i) => g.fillText(ch1, cw / 2, cell * (i + 0.5)))
  } else {
    g.fillText(text, cw / 2, chh / 2)
  }

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  const a = vertical ? h : h * (cw / chh)
  const b = vertical ? h * (chh / cw) : h
  const mesh = new THREE.Mesh(
    new THREE.PlaneGeometry(a, b),
    // depthTest:false：标签被排针挡住就等于没标，宁可压在模型上也读得到
    new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false })
  )
  mesh.rotation.x = -Math.PI / 2
  mesh.renderOrder = 22
  mesh.userData.baseOpacity = 1
  // 世界单位下的标签宽度：沿"外扩方向"那一维（横排是图宽，竖排是图高）
  mesh.userData.w = b
  mesh.userData.vertical = vertical
  return { mesh, a, b }
}

/** 第二行写什么：优先 GPIO 号，其次能力缩写；GND/3V3 这种本来就不用第二行 */
const FN_SHORT = {
  analog: 'ADC',
  pwm: 'PWM',
  touch: 'TOUCH',
  spi: 'SPI',
  i2c: 'I2C',
  uart: 'UART',
  adc: 'ADC',
}
function pinSub(pin) {
  if (pin.gpio != null) return 'GPIO' + pin.gpio
  const f = pin.functions ?? []
  if (f.includes('ground') || f.includes('power')) return ''
  // 只有 digital 的脚就不再写第二行：写个 "DIGITAL" 等于没写
  const first = f.find((k) => k !== 'digital')
  return first ? (FN_SHORT[first] ?? first.toUpperCase()) : ''
}

function buildPinLabels() {
  if (pinGroup) {
    if (pinGroup.parent) pinGroup.parent.remove(pinGroup)
    pinGroup = null
  }
  pinGroup = new THREE.Group()
  pinGroup.visible = showPinLabels.value
  spinGroup.add(pinGroup)
  if (!pinAnchors.value.length || !props.mech?.outline) return

  const W = props.mech.outline.width_mm
  const L = props.mech.outline.length_mm
  const GAP = 0.8 // 标签内侧离板边
  const SUB_GAP = 1.0 // 同一脚两块标签之间的空隙：实色块靠留白分开，蓝/紫这类相近色尤其需要
  // 标签要往"脚没排开的那一侧"长出去：
  //   脚沿长边排（along x，DevKit 这类）→ 两排分在宽度两侧，标签往 ±Z 伸
  //   脚沿板宽排（along z，ESP32-CAM 这类 2×8）→ 两排分在长度两侧，标签往 ±X 伸
  // 之前一律往 Z 伸，along z 的件上 8 个脚挤成一条线，只看得见最外那一个。
  const outAxis = props.mech.headers?.along === 'z' ? 'x' : 'z'
  // 默认横排：块高 1.68 小于 2.54 的节距，沿外扩方向一块块排开即可，字最好读。
  // 板子横放后脚间距跑到屏幕水平方向（只有 2.54），这时改竖排，块宽压到一个字高。
  const vertical = labelVertical
  const halfOut = outAxis === 'x' ? L / 2 : W / 2
  // 锚点坐标本来就已经是模型中心口径（上面的 x/z 都减过半长），
  // 外扩量直接叠在正负半长上；这里再减一次 modelOffset 会让一侧贴板、一侧飞出画面。

  // 每个脚一行标签，沿"垂直板边"的方向依次往外排，长度方向的位置一律不动。
  // 第一块是丝印名（类别色底），后面依次接：GPIO 号（丝印里没写数字时）、每一条能力。
  // 全部从板边同一个内沿起排，块的顺序按 CAT_ORDER 固定 —— 这样整排是一层层铺开的栅格，
  // 不是"每个脚各自往外串不同长度"的锯齿。
  const chips = []
  // 标签高度按"同一排里相邻脚的最近间距"定，固定 2.4 会在 2.54 节距下几乎贴死、读成一片。
  // 取间距的 72%，剩下的留给间隙；间距本来就大的模块（继电器、MOS）照旧按 2.4 封顶。
  const along = outAxis === 'x' ? 'z' : 'x'
  const bySide = new Map()
  for (const a of pinAnchors.value) {
    const side = Math.sign(outAxis === 'x' ? a.x : a.z)
    if (!bySide.has(side)) bySide.set(side, [])
    bySide.get(side).push(a[along])
  }
  let minGap = Infinity
  for (const arr of bySide.values()) {
    arr.sort((p, q) => p - q)
    for (let i = 1; i < arr.length; i++) {
      const d = arr[i] - arr[i - 1]
      if (d > 0.4) minGap = Math.min(minGap, d)
    }
  }
  // 脚挤在一小段里时（PCA9685 的 6 针只占 12.7mm，板却有 62.5mm），标签会叠成一团。
  // 这时把标签沿板边均分铺开，引线仍指回真实焊盘：位置由线表达，字靠铺开才读得清。
  const spanLen = along === 'x' ? L : W
  const spread = new Map()
  let spreadStep = Infinity
  for (const [side, arr] of bySide) {
    if (arr.length < 2) continue
    const s = [...arr].sort((p, q) => p - q)
    const span = s[s.length - 1] - s[0]
    const step = (spanLen * 0.82) / s.length
    // 只在"铺开能把间距拉大"时才铺：脚挤在一小段里（PCA9685 的 6 针只占 12.7mm）、
    // 或者板窄脚多把自然间距压到读不清（WT32-ETH01 一列 13 脚、板只有 54.88mm）都算。
    // 本来就排得开的板强行铺开反而会把间距压小，那种保持原位置。
    const natural = s.length > 1 ? span / (s.length - 1) : span
    if (step <= natural * 1.15) continue
    spreadStep = Math.min(spreadStep, step)
    const start = -spanLen * 0.41 + step * 0.5
    s.forEach((v, i) => spread.set(side + ':' + v.toFixed(3), start + step * i))
  }
  if (Number.isFinite(spreadStep)) minGap = Math.max(minGap, spreadStep)
  const chipH = Number.isFinite(minGap) ? Math.max(1.1, Math.min(CHIP_H, minGap * 0.66)) : CHIP_H
  // 每个脚的能力全部列出（不再截前两块）：这样顶视图一眼看全，不用把鼠标放上去才知道
  for (const a of pinAnchors.value) {
    const sign = outAxis === 'x' ? (a.x < 0 ? -1 : 1) : a.z < 0 ? -1 : 1
    const cat = catOf(a.pin)
    const sx0 = a.x - modelOffset.x
    const sy = a.y - modelOffset.y + 0.1
    const sz0 = a.z - modelOffset.z
    const anchorAlong = outAxis === 'x' ? a.z : a.x
    const shifted = spread.get(sign + ':' + anchorAlong.toFixed(3))
    const sx = outAxis === 'z' && shifted != null ? shifted : sx0
    const sz = outAxis === 'x' && shifted != null ? shifted : sz0

    const silk = String(a.pin.silkscreen ?? a.pin.id ?? '').toUpperCase()
    const allCats = [...new Set((a.pin.functions ?? []).map(fnToCat).filter(Boolean))]
    if (!allCats.length) allCats.push(cat)

    const blocks = [{ text: silk || a.pin.id.toUpperCase(), bg: PIN_CATS[cat].color, fg: '#fff', weight: 700 }]
    // 丝印只是一个编号（"4"）时不用补 GPIO 块；丝印是 3V3 这种名字时补一块 GPIO 号
    if (a.pin.gpio != null && !/\d/.test(silk)) {
      blocks.push({ text: 'G' + a.pin.gpio, bg: PIN_CATS[cat].color, fg: '#fff', weight: 600 })
    }
    // 主类别已经用底色表达了，这里只补"这个脚还兼着什么"
    for (const k of CAT_ORDER.filter((k1) => allCats.includes(k1) && k1 !== cat)) {
      blocks.push({ text: PIN_CATS[k].text, bg: PIN_CATS[k].color, fg: '#fff', weight: 600 })
    }

    let acc = 0
    for (const b of blocks) {
      // 竖排一个字一格，长名字会竖着顶出去（"3.3V/3V" 六个字就是 10mm），截到 4 个字
      const label = vertical && b.text.length > 4 ? b.text.slice(0, 4) : b.text
      const chip = makeChip(label, b.bg, b.fg, b.weight, CHIP_PX_PER_MM, vertical, chipH, b.stroke ?? null)
      // 外扩方向上的实际尺寸：沿 Z 伸取图高 b，沿 X 伸取图宽 a
      const w = outAxis === 'x' ? chip.a : chip.b
      const out = sign * (halfOut + GAP + acc + w / 2)
      chip.mesh.position.set(
        outAxis === 'x' ? out : sx,
        sy,
        outAxis === 'x' ? sz : out
      )
      chip.mesh.userData.outAxis = outAxis
      chip.mesh.userData.out = out
      // 尺寸线要量到标签最外沿才算躲开；这里不写 w，buildDims 里读到 0，
      // 长宽标注就会正好压在标签上（DS1302 的 43.3mm 字被标签盖住就是这么来的）
      chip.mesh.userData.w = w
      chip.mesh.userData.text = b.text
      chip.mesh.userData.cat = cat
      chip.mesh.userData.cats = allCats
      pinGroup.add(chip.mesh)
      chips.push(chip.mesh)
      acc += w + SUB_GAP
    }

    // 引线：焊盘中心 → 第一块标签内沿，和主块同色
    const inner = sign * (halfOut + GAP)
    // 引线从真实焊盘出发，斜着连到铺开后的标签位置
    const from = [sx0, sy, sz0]
    const to = outAxis === 'x' ? [inner, sy, sz] : [sx, sy, inner]
    const geo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(...from),
      new THREE.Vector3(...to),
    ])
    const line = new THREE.Line(
      geo,
      new THREE.LineBasicMaterial({
        color: new THREE.Color(PIN_CATS[cat].color),
        transparent: true,
        opacity: 0.8,
        depthTest: false,
      })
    )
    line.renderOrder = 21
    line.userData.cat = cat
    line.userData.cats = allCats
    pinGroup.add(line)
  }
  pinGroup.userData.chips = chips
  // 自检出口：控制台 / 自动化脚本可以直接读每个标签块的文本与类别，核对"是否标全"
  if (typeof window !== 'undefined') {
    window.__pinChips = chips.map((c) => ({
      text: c.userData.text,
      cat: c.userData.cat,
      cats: c.userData.cats,
      v: c.userData.vertical,
    }))
  }
  applyPinFilter()
}

/** 图例点了某类之后，非该类的标签和引线压到 22% 透明度；再点一次还原 */
function applyPinFilter() {
  if (!pinGroup) return
  const f = pinFilter.value
  for (const o of pinGroup.children) {
    const hit = !f || (o.userData.cats ?? [o.userData.cat]).includes(f)
    o.material.opacity = hit ? (o.isLine ? 0.8 : 1) : 0.18
    o.material.transparent = true
    o.material.needsUpdate = true
  }
  renderOnce()
}

watch(pinFilter, applyPinFilter)

/* ------------------------------------------------------------------ *
 * 尺寸标注：全部是真 3D 对象
 *
 * 坐标直接用 GLB 里的数值（构建时就是按毫米写的，没做单位换算）。
 * 线用 LineBasicMaterial + depthTest:false，保证不被壳体挡住；
 * 数字用 Sprite（永远正对相机），所以横着标、竖着标都读得清。
 * ------------------------------------------------------------------ */
function makeTextSprite(text) {
  const font = '700 64px ui-monospace, SFMono-Regular, Menlo, monospace'
  const pad = 14
  const probe = document.createElement('canvas').getContext('2d')
  probe.font = font
  const cw = Math.ceil(probe.measureText(text).width) + pad * 2
  const ch = 64 + pad * 2

  const c = document.createElement('canvas')
  c.width = cw
  c.height = ch
  const g = c.getContext('2d')
  g.font = font
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  // 白描边：模型是深色板子时数字也读得出来
  g.lineWidth = 10
  g.strokeStyle = 'rgba(255,255,255,0.9)'
  g.strokeText(text, cw / 2, ch / 2)
  g.fillStyle = '#e8641a'
  g.fillText(text, cw / 2, ch / 2)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  const sp = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false })
  )
  sp.renderOrder = 20
  sp.userData.aspect = cw / ch
  return sp
}

/** 顶/底视角下收起"高度"那组标注：竖直方向压成一个点，只会斜着压过板子 */
function applyDimView() {
  if (!dimGroup) return
  const flat = viewName.value === 'top' || viewName.value === 'bottom'
  for (const o of dimGroup.userData.heightParts ?? []) o.visible = !flat
}

function buildDims() {
  if (dimGroup) {
    if (dimGroup.parent) dimGroup.parent.remove(dimGroup)
    dimGroup = null
  }
  dimGroup = new THREE.Group()
  dimGroup.visible = showDims.value
  spinGroup.add(dimGroup)

  const box = new THREE.Box3().setFromObject(modelGroup)
  const size = box.getSize(new THREE.Vector3())
  const min = box.min
  const max = box.max
  const M = Math.max(size.x, size.y, size.z) || 1

  const off = M * 0.18 // 标注线离模型的间距
  const tick = M * 0.045 // 端头短线
  const labelH = M * 0.042 // 字号，按零件大小缩放（5mm LED 和 70mm 电机都能看清）

  const solid = new THREE.LineBasicMaterial({ color: ACCENT, transparent: true, depthTest: false })
  const dash = new THREE.LineDashedMaterial({
    color: ACCENT,
    transparent: true,
    opacity: 0.5,
    dashSize: M * 0.03,
    gapSize: M * 0.02,
    depthTest: false,
  })
  const frameMat = new THREE.LineDashedMaterial({
    color: ACCENT,
    transparent: true,
    opacity: 0.35,
    dashSize: M * 0.025,
    gapSize: M * 0.02,
    depthTest: false,
  })

  const addLine = (mat, pts) => {
    const geo = new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p)))
    const line = new THREE.Line(geo, mat)
    line.computeLineDistances?.()
    line.renderOrder = 10
    dimGroup.add(line)
    return line
  }
  const labels = []
  const label = (text, pos) => {
    const sp = makeTextSprite(text)
    sp.position.set(...pos)
    dimGroup.add(sp)
    labels.push(sp)
  }

  // 包围盒虚线（贴着模型的外沿，随模型一起转）
  for (const [a, b] of [
    [[min.x, min.y, min.z], [max.x, min.y, min.z]],
    [[max.x, min.y, min.z], [max.x, min.y, max.z]],
    [[max.x, min.y, max.z], [min.x, min.y, max.z]],
    [[min.x, min.y, max.z], [min.x, min.y, min.z]],
    [[min.x, max.y, min.z], [max.x, max.y, min.z]],
    [[max.x, max.y, min.z], [max.x, max.y, max.z]],
    [[max.x, max.y, max.z], [min.x, max.y, max.z]],
    [[min.x, max.y, max.z], [min.x, max.y, min.z]],
    [[min.x, min.y, min.z], [min.x, max.y, min.z]],
    [[max.x, min.y, min.z], [max.x, max.y, min.z]],
    [[max.x, min.y, max.z], [max.x, max.y, max.z]],
    [[min.x, min.y, max.z], [min.x, max.y, max.z]],
  ]) {
    addLine(frameMat, [a, b])
  }

  /**
   * 三条线都挂在模型"上平面"上（俯视读数）：
   * 长沿 X 放在 Z 外侧，宽沿 Z 放在 X 外侧，高贴在右后角的竖棱上。
   * 之前长/宽画在底面下方，看平板（驱动板、面包板）时和板子差半个身位，读数别扭。
   */
  const yT = max.y
  const gap = M * 0.1

  // 脚标会从板边往外伸出一截（每侧两块 + 引线），尺寸线要是照旧贴着板边画，
  // 就正好被压在标签底下 —— 所以先量出标签最外沿，尺寸线从它外面起算。
  let reachZ = Math.max(Math.abs(min.z), Math.abs(max.z))
  let reachX = Math.max(Math.abs(min.x), Math.abs(max.x))
  let sumZ = 0
  let sumX = 0
  if (pinGroup && pinGroup.visible) {
    for (const c of pinGroup.children) {
      if (!c.isMesh) continue
      const ax = c.userData.outAxis ?? 'z'
      const w = c.userData.w ?? 0
      // 标签往哪边伸，就把那一侧的尺寸线推到它外面去
      if (ax === 'x') {
        reachX = Math.max(reachX, Math.abs(c.position.x) + w / 2)
        sumX += c.position.x
      } else {
        reachZ = Math.max(reachZ, Math.abs(c.position.z) + w / 2)
        sumZ += c.position.z
      }
    }
  }
  // 脚全挤在一条边上时（单排 3–5 针的小模块），标签只往一侧长，
  // 尺寸线原来固定画在 -z / +x 侧，正好撞上标签，34mm 这四个字会被压掉一半。
  // 这里按标签实际偏向翻到对面；没有标签或两侧都有时沿用原位置。
  const zSide = sumZ < -0.01 ? 1 : -1
  const xSide = sumX > 0.01 ? -1 : 1
  // 尺寸线只比标签再往外让 2mm：让太多整块图会被撑得又宽又扁，字都要缩没了
  const lz = zSide * (reachZ + 2)
  const zNear = zSide > 0 ? max.z : min.z
  addLine(solid, [[min.x, yT, lz], [max.x, yT, lz]])
  addLine(solid, [[min.x, yT, lz - tick / 2], [min.x, yT, lz + tick / 2]])
  addLine(solid, [[max.x, yT, lz - tick / 2], [max.x, yT, lz + tick / 2]])
  addLine(dash, [[min.x, yT, zNear], [min.x, yT, lz]])
  addLine(dash, [[max.x, yT, zNear], [max.x, yT, lz]])
  label(`${dimLabel.value.length} mm`, [(min.x + max.x) / 2, yT + gap * 0.7, lz])

  /* 宽（Z）：顶面外侧，沿 Z。脚沿板宽排的件（ESP32-CAM）标签往 X 伸，
     这条线要推到标签外面才不会被压住 */
  const wx = xSide * Math.max(Math.max(Math.abs(min.x), Math.abs(max.x)) + off * 1.1, reachX + 2)
  const xNear = xSide > 0 ? max.x : min.x
  addLine(solid, [[wx, yT, min.z], [wx, yT, max.z]])
  addLine(solid, [[wx - tick / 2, yT, min.z], [wx + tick / 2, yT, min.z]])
  addLine(solid, [[wx - tick / 2, yT, max.z], [wx + tick / 2, yT, max.z]])
  addLine(dash, [[xNear, yT, min.z], [wx, yT, min.z]])
  addLine(dash, [[xNear, yT, max.z], [wx, yT, max.z]])
  label(`${dimLabel.value.width} mm`, [wx, yT + gap * 0.7, (min.z + max.z) / 2])

  /* 高（Y）：右后角的竖棱，两条引线从顶/底角斜拉出去 */
  // 小件（5mm LED 这种）标签位不够，高度线得多让一点，否则数字会和长/宽的字叠在一起
  // 高度线放长标注的对面，两条线分在板两侧，跟原来一致
  const hz = -zSide * (reachZ + 2 + Math.max(2, Math.min(M * 0.35, 8)))
  // 顶视/底视时竖直方向被压成一个点，这条"高度"会退化成一条斜着压过板子的线，
  // 读数也没意义（顶上根本看不见高）——所以单独收起来，切视角时再放出来
  const heightParts = [
    addLine(solid, [[wx, min.y, hz], [wx, max.y, hz]]),
    addLine(solid, [[wx - tick / 2, min.y, hz], [wx + tick / 2, min.y, hz]]),
    addLine(solid, [[wx - tick / 2, max.y, hz], [wx + tick / 2, max.y, hz]]),
    addLine(dash, [[max.x, max.y, max.z], [wx, max.y, hz]]),
    addLine(dash, [[max.x, min.y, max.z], [wx, min.y, hz]]),
  ]
  label(`${dimLabel.value.height} mm`, [wx + xSide * gap * 0.35, (min.y + max.y) / 2, hz])
  heightParts.push(labels[labels.length - 1])
  dimGroup.userData.heightParts = heightParts
  applyDimView()

  dimGroup.userData.labels = labels

  renderOnce()
}

function toggleDims() {
  showDims.value = !showDims.value
  if (dimGroup) dimGroup.visible = showDims.value
  renderOnce()
}

/* ------------------------------------------------------------------ *
 * 可见性闸门：滚出视口 / 标签页切后台 / 手动暂停 → 停自转、停渲染循环。
 * 之前页面"开一会儿就崩"就是常驻 WebGL 每帧重绘造成的，这三道闸门保留。
 * ------------------------------------------------------------------ */
function onVisibility() {
  docHidden.value = typeof document !== 'undefined' && document.hidden
  if (docHidden.value) renderOnce()
}

onMounted(() => {
  onVisibility()
  document.addEventListener('visibilitychange', onVisibility)

  if (typeof IntersectionObserver !== 'undefined' && holder.value) {
    io = new IntersectionObserver(
      (entries) => {
        inView.value = entries[0]?.isIntersecting ?? true
      },
      { threshold: 0.05 }
    )
    io.observe(holder.value)
  }
  init()
})

// 引脚表悬停 → 3D 高亮同一个脚。表里的悬停优先级更高，
// 否则鼠标从表上移到画布、又没压到孔时，高亮会闪一下消失。
watch(
  () => props.activePin,
  (id) => {
    // 画布自己 emit 出去的会回到这里：来源不变，否则移开就清不掉提示
    if (id && id === hoverPin.value?.id) return
    if (id) {
      const a = pinAnchors.value.find((x) => x.pin.id === id)
      if (a) {
        pinnedBy.value = 'table'
        hoverPin.value = a.pin
        renderOnce()
        return
      }
    }
    if (pinnedBy.value === 'table') {
      pinnedBy.value = null
      hoverPin.value = null
      renderOnce()
    }
  }
)

onUnmounted(() => {
  disposed = true
  document.removeEventListener('visibilitychange', onVisibility)
  window.removeEventListener('keydown', onKey)
  renderer?.domElement?.removeEventListener('pointermove', onPointerMove)
  renderer?.domElement?.removeEventListener('pointerleave', onPointerLeave)
  renderer?.domElement?.removeEventListener('wheel', onWheel)
  io?.disconnect()
  ro?.disconnect()
  if (raf) cancelAnimationFrame(raf)
  raf = 0
  controls?.dispose()
  scene?.traverse((o) => {
    o.geometry?.dispose?.()
    const m = o.material
    if (Array.isArray(m)) m.forEach((x) => x?.dispose?.())
    else m?.dispose?.()
  })
  shadowPlane?.geometry?.dispose?.()
  shadowPlane?.material?.map?.dispose?.()
  shadowPlane?.material?.dispose?.()
  shadowPlane = null
  envRT?.dispose()
  renderer?.dispose()
  renderer?.domElement?.remove()
  renderer = null
  envRT = null
})

watch(() => props.src, () => {
  // 换零件时整块重建最省事：同一路由下不同零件不会复用这个实例，
  // 但 dev 热更新会，留着这个兜底
  if (!ready.value) init()
})
</script>

<template>
  <section class="panel model-panel" :class="{ 'is-max': maximized }">
    <div class="panel-head">3D 模型</div>

    <div ref="holder" class="model-holder">
      <div v-show="ready" ref="stage" class="model-stage"></div>

      <!-- 视角预设：工装对位时要正着看，靠拖很难拖准 -->
      <div v-if="ready" class="mv-views">
        <button
          v-for="v in VIEWS"
          :key="v.id"
          :class="{ on: viewName === v.id }"
          :title="`切到${v.label}视图`"
          @click="setView(v.id)"
        >
          {{ v.label }}
        </button>
        <!-- 左右各转 90°：顶视下板子横过来看（长边竖直/横放各有用处），不动相机位置只转 up -->
        <i class="mv-sep"></i>
        <button title="逆时针转 90°" @click="turn90(-1)">↺ 90°</button>
        <button title="顺时针转 90°" @click="turn90(1)">↻ 90°</button>
      </div>

      <button v-if="ready" class="mv-max" :title="maximized ? 'Esc 退出' : '铺满窗口看细节'" @click="toggleMax">
        {{ maximized ? '退出' : '最大化' }}
      </button>

      <!-- 孔位提示：30 个孔长得一模一样，不标就不知道哪个是 GPIO4 -->
      <!-- 图例同时是筛选器：点一类就把别的压暗，找"哪些是地/哪些是 ADC"不用逐个读 -->
      <div v-if="ready && showPinLabels && pinAnchors.length" class="mv-legend">
        <button
          v-for="(c, k) in PIN_CATS"
          v-show="pinCatCount[k]"
          :key="k"
          :class="{ on: pinFilter === k }"
          :style="{ '--c': c.color }"
          :title="pinFilter === k ? '再点一次看全部' : `只看${c.text}`"
          @click="pinFilter = pinFilter === k ? '' : k"
        >          {{ c.text }}<i>{{ pinCatCount[k] ?? 0 }}</i>
        </button>
      </div>

      <div v-if="ready && hoverDetail" class="pin-tip"
        :style="{ left: hoverPos.x + 'px', top: hoverPos.y + 'px' }"
      >
        <b>{{ hoverDetail.title }}</b>
        <span class="pt-gpio">{{ hoverDetail.gpio }}</span>
        <span class="pt-fn">{{ hoverDetail.fns }}</span>
        <span v-if="hoverDetail.sub" class="pt-sub">{{ hoverDetail.sub }}</span>
      </div>

      <!-- 标称尺寸已经在页面顶部徽标里了，画布上不再重复占一条 -->

      <div v-if="ready" class="mv-tools">
        <button v-if="hasDims" @click="toggleDims">{{ showDims ? '收起标注' : '尺寸标注' }}</button>
        <button
          :class="{ on: showHeaders }"
          v-if="hasHeaders"
          title="排针属于焊件，实物默认不焊；打开看焊上后的样子"
          @click="showHeaders = !showHeaders"
        >
          排针：{{ showHeaders ? '开' : '关' }}
        </button>
        <button
          v-if="pinAnchors.length"
          :class="{ on: showPinLabels }"
          title="每个脚一颗彩色标签，颜色按功能分类"
          @click="showPinLabels = !showPinLabels"
        >
          脚标：{{ showPinLabels ? '开' : '关' }}
        </button>
        <button title="把当前画面存成 PNG" @click="saveShot">存图</button>
        <a class="mv-dl" :href="src" :download="name + '.glb'" title="下载 GLB，可用 Blender / 切片软件打开">
          下载 GLB
        </a>
        <a
          v-if="stepSrc"
          class="mv-dl"
          :href="stepSrc"
          :download="name + '.step'"
          title="厂商给的 3D 原件，Fusion / SolidWorks / FreeCAD 能直接打开改"
        >
          下载 STEP 原件
        </a>
      </div>

      <div v-else-if="loading" class="model-fallback">
        <div class="ph-spin">◐</div>
        <div>正在加载 3D 预览…</div>
        <div style="font-size: 11px">首次要下载渲染依赖，之后走缓存</div>
      </div>

      <div v-else-if="failed" class="model-fallback">
        <div>
          {{
            noWebGL
              ? '这台设备的浏览器建不出 WebGL 上下文'
              : src
                ? '3D 预览加载失败'
                : '这个零件还没有 3D 模型'
          }}
        </div>
        <div style="font-size: 11px">
          {{
            noWebGL
              ? '远程桌面、禁用硬件加速或显卡驱动问题都会这样，尺寸和引脚数据不受影响'
              : '模型文件在仓库里，可直接用 Blender 打开'
          }}
        </div>
        <div class="ph-actions">
          <button v-if="src && !noWebGL" class="retry" @click="failed = false; loading = true; init()">重试</button>
          <a v-if="src" class="mv-dl" :href="src" :download="name + '.glb'">下载 GLB</a>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
/* 最大化：铺满视口，边界留一圈，方便对比照片页 */
.model-panel.is-max {
  position: fixed;
  inset: 12px;
  z-index: 90;
  display: flex;
  flex-direction: column;
  box-shadow: 0 24px 80px rgb(0 0 0 / 28%);
}
.model-panel.is-max .model-holder {
  flex: 1;
  height: auto;
  min-height: 0;
}

/* 视角预设：左上角一列小按钮，和右下工具条分开，避免挤在一起误点 */
.mv-views {
  position: absolute;
  top: 10px;
  left: 10px;
  display: flex;
  gap: 4px;
  z-index: 3;
}
.mv-views button,
.mv-max {
  font: 10px/1 var(--mono);
  padding: 5px 8px;
  border-radius: 5px;
  cursor: pointer;
  background: color-mix(in srgb, var(--panel) 86%, transparent);
  border: 1px solid var(--line);
  color: var(--muted);
  transition: 0.14s;
}
/* 两个旋转按钮和五个视角预设之间插一条竖线，免得看成同一组 */
.mv-sep {
  width: 1px;
  align-self: stretch;
  background: var(--line);
  margin: 0 2px;
}
.mv-views button:hover,
.mv-max:hover {
  border-color: var(--accent);
  color: var(--text);
}
.mv-views button.on {
  border-color: var(--accent);
  color: var(--accent);
}
.mv-max {
  position: absolute;
  top: 10px;
  right: 10px;
  z-index: 3;
}

/* 孔位提示：不挡手，指针在孔上时贴在孔右上方 */
.pin-tip {
  position: absolute;
  transform: translate(16px, -118%);
  pointer-events: none;
  z-index: 4;
  min-width: 96px;
  padding: 7px 9px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--panel) 94%, transparent);
  border: 1px solid var(--line-strong);
  box-shadow: 0 6px 18px rgb(0 0 0 / 14%);
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.pin-tip b {
  font: 12px var(--mono);
  color: var(--fg);
}
.pt-gpio {
  font: 10px var(--mono);
  color: var(--accent);
}
.pt-fn {
  font-size: 11px;
  color: var(--muted);
}
.pt-sub {
  font-size: 10.5px;
  color: var(--dim);
}

.model-stage {
  position: absolute;
  inset: 0;
}
.model-stage :deep(canvas) {
  display: block;
  width: 100% !important;
  height: 100% !important;
}
.model-fallback {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  text-align: center;
  padding: 16px;
  color: var(--text);
  font-size: 13px;
}
.ph-spin {
  font-size: 22px;
  line-height: 1;
  color: var(--accent);
  animation: phspin 1.1s linear infinite;
}
@keyframes phspin {
  to {
    transform: rotate(360deg);
  }
}
.retry {
  padding: 6px 16px;
  background: var(--btn-bg);
  border: 1px solid var(--line-strong);
  border-radius: 5px;
  color: var(--text);
  font: 12px/1.4 var(--mono);
  cursor: pointer;
}
.retry:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.mv-dl {
  padding: 5px 11px;
  background: var(--btn-bg);
  border: 1px solid var(--line-strong);
  border-radius: 5px;
  color: var(--muted);
  font: 11px/1.4 var(--mono);
  text-decoration: none;
  white-space: nowrap;
}
.mv-dl:hover {
  border-color: var(--accent);
  color: var(--accent);
}
.ph-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  margin-top: 8px;
}
/* 图例：原来是塞进一个白框里、宽度不够就换行错落。现在是各自独立的药丸，
   按类别色一次横向排开，挤不下就横向滚，不折行。 */
.mv-legend {
  position: absolute;
  left: 10px;
  right: 10px;
  top: 44px;
  display: flex;
  flex-wrap: nowrap;
  gap: 6px;
  padding: 0;
  overflow-x: auto;
  scrollbar-width: none;
  background: none;
  border: 0;
  font-size: 10px;
  letter-spacing: 0.02em;
}
.mv-legend::-webkit-scrollbar {
  display: none;
}
.mv-legend button {
  flex: 0 0 auto;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px 3px 6px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: color-mix(in srgb, var(--panel) 94%, transparent);
  box-shadow: 0 1px 3px rgb(0 0 0 / 6%);
  color: var(--text);
  font: inherit;
  cursor: pointer;
  white-space: nowrap;
  transition: 0.14s;
}
.mv-legend button::before {
  content: '';
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--c);
  flex: none;
}
.mv-legend button i {
  font-style: normal;
  color: var(--dim);
  font-size: 9.5px;
}
.mv-legend button:hover {
  border-color: color-mix(in srgb, var(--c) 55%, var(--line));
  transform: translateY(-1px);
}
/* 选中态：整个药丸用类别色描边 + 浅底，一眼看出"现在只剩这一类" */
.mv-legend button.on {
  border-color: var(--c);
  background: color-mix(in srgb, var(--c) 14%, var(--panel));
  box-shadow: 0 0 0 2px color-mix(in srgb, var(--c) 22%, transparent);
}
</style>
