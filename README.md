# DIY 零件库

一个零件的完整样板：`ESP32-S3 Super Mini`。

不是为了好看，是为了验证**一份数据能不能同时喂给页面、3D 视图、校验脚本，而不需要手工维护三份**。

技术栈：Vite + Vue 3。全链路不需要 Python。

## 跑起来

```bash
npm install
npm run dev        # 开发，http://localhost:5173
npm run build      # 构建到 dist/
npm run preview    # 预览构建产物，http://localhost:4173
```

> **不能双击 `dist/index.html` 打开。**
> Vite 产物是 ES module，浏览器在 `file://` 协议下会因跨域策略拒绝加载，
> 必须走 http。本地用 `npm run preview`，线上由 GitHub Pages 提供 http。

## 命令

| 命令 | 作用 |
| --- | --- |
| `npm run dev` | 开发服务器，改数据/组件即时热更新 |
| `npm run build` | 构建静态产物到 `dist/` |
| `npm run preview` | 预览构建产物（本地起 http 服务） |
| `npm run search` | 重建搜索索引 `src/data/search-index.json` |
| `npm run validate` | 校验数据一致性，非 0 退出码即失败 |
| `npm run check` | 用 SSR 把整棵组件树渲染一遍，断言关键内容都在 |
| `npm run assets` | 由 `pinmap.json` 重新生成 `board.svg` + `board.glb` |
| `npm run verify` | validate + check + build |
| `npm run ship` | assets + verify，提交前跑这个 |
| `node scripts/holes.mjs <零件> --mount "x,y,d …"` | 把卡尺量到的孔位写进 `mechanical`（见下） |
| `node scripts/import-step.mjs <x.step> --part parts/… --write` | 厂商 STEP → GLB + 板框尺寸（见下） |

`npm run check` 是这套工程里比较特别的一环：它不截图、不开浏览器，
而是用 Vite 的 SSR 通道把页面真渲染成 HTML 字符串，再逐条断言"零件名在不在、引脚是不是 18 行、价格区间在不在"。
好处是能在 CI 里跑，坏处是它证明不了视觉——视觉还得人眼过一遍。

## 目录

```
parts-library/
├── index.html                 ← Vite 入口
├── vite.config.js             ← 含一个把 .yaml 当模块导入的插件
├── src/
│   ├── main.js
│   ├── router.js              ← hash 路由：首页 / 零件页
│   ├── App.vue                ← 站点外壳：顶栏 + <RouterView> + 页脚
│   ├── views/
│   │   ├── HomeView.vue       ← 首页：统计 + 搜索 + 分类 + 零件卡片
│   │   └── PartView.vue       ← 零件页：面包屑 + 区块导航 + 六个区块
│   ├── style.css              ← 全部样式，颜色走 CSS 变量（深/浅两套）
│   ├── data/
│   │   ├── index.js           ← glob 扫描 parts/，自动装配零件
│   │   ├── categories.js      ← 分类字典（目录名 ↔ 中文名）
│   │   ├── search.js          ← 三路匹配：原文 / 全拼 / 首字母
│   │   ├── search-index.json  ← 构建期生成，勿手改
│   │   ├── labels.js          ← 数据字典与格式化
│   │   ├── theme.js           ← 主题：localStorage + 跟随系统
│   │   ├── site.js            ← 站名、repo 地址
│   │   └── wiring.js          ← 常见外设的接线结论
│   └── components/
│       ├── PhotoGallery.vue   ← 实物照片切换
│       ├── PinBoard.vue       ← 引脚图，悬停联动
│       ├── PinTable.vue       ← 引脚表，筛选 + 联动
│       ├── SpecTable.vue
│       ├── ModelViewer.vue    ← 3D，CDN 加载 model-viewer + 可见性闸门
│       ├── StockPanel.vue
│       ├── PricePanel.vue
│       ├── WiringGuide.vue
│       └── ConflictsAndSources.vue
├── parts/mcu/esp32-s3-super-mini/
│   ├── part.yaml              ← 唯一真源
│   ├── pinmap.json            ← 引脚坐标 + 能力矩阵
│   ├── board.svg              ← 矢量俯视图（由 assets 生成）
│   ├── readme.md              ← 给人看
│   ├── readme_ai.md           ← 给 AI 看
│   ├── photos/*.jpg           ← 实拍图，站内存档（不挂外链）
│   └── model/part.glb         ← 3D，按 model.geometry 拼出来的外形
├── parts/<分类>/<id>/         ← 40 个零件，每个一份 part.yaml
├── scripts/
│   ├── build-assets.mjs       ← 生成 SVG + GLB（两套引脚图渲染器）
│   ├── build-search.mjs       ← 生成拼音搜索索引
│   ├── validate.mjs           ← 数据校验
│   └── ssr-check.mjs          ← 渲染自检
├── schema/part.schema.json
└── .github/workflows/deploy.yml
```

## 加一个零件

数据层用 `import.meta.glob` 扫描 `parts/**/part.yaml`，**加目录就自动出现在页面上，不用改任何代码**。

1. 建目录 `parts/<分类>/<id>/`，分类用 `categories.js` 里的 key（`mcu` / `sensor` / `driver` / `motor` / `power` / `comm` / `memory` / `hmi` / `connector` / `mechanical`）
2. 写 `part.yaml`（照抄现有那份改）
3. 在 `model.geometry` 里描述外形，跑 `npm run assets` 生成 `model/part.glb`
4. 有引脚的写 `pinmap.json`，同一条命令顺带生成 `board.svg`
5. 照片放进目录下的 `photos/`，在 `part.yaml` 里写 `file: 01-front.jpg`（本地文件，不写外链）
6. `npm run validate` 把 ERROR 清空
7. `npm run check` 确认渲染没问题（会被 SSR 真渲染一遍）

### 实拍图：存本地，写文件名

```yaml
photos:
  - view: front            # front / back / side / detail
    file: 01-front.jpg     # 相对 photos/ 的文件名，构建时解析成资源 URL
    source: 第三方商品图
    license: unknown
    captured_at: 2026-12-15
    note: 正面特写，能核对丝印顺序
```

`src/data/index.js` 用 `import.meta.glob` 把 `photos/` 里所有图片收进来，所以只认本地文件；老数据里写 `url:` 的远程图也还能显示，但 CDN 一失效就白块，新加的一律落盘。

### 3D 外形：声明几何，不写代码

`model.geometry` 是一串盒子和圆柱，**加零件不用改构建脚本**：

```yaml
model:
  mode: bbox_center          # 原点在包围盒中心
  geometry:
    - shape: box
      name: pcb
      at: [0, 0, 0]          # X=长  Y=高  Z=宽，和 dimensions 同一套轴
      size: [55, 1.6, 28]
      color: [0.08, 0.09, 0.1]
    - shape: cyl
      name: usb
      at: [20, 2, 0]
      r: 3.2
      h: 7                  # 轴向由 axis 指定：x / y / z，默认 y
      axis: x
```

`validate` 会检查拼出来的包围盒和 `dimensions` 是否在容差内。模型比标称矮是允许的（针脚一般没建模），更高或更宽会直接报错。

### 机械真值：开得了工装的那一层

声明几何只能看，不能拿去开工装 —— 孔位偏 1mm，夹具就装不进去。所以另开一层
`mechanical`，只放板上真的能拿去钻、去铣的数字：板框、安装孔、排针孔、板厚。
坐标原点在板子**左下角、Y 朝上**，跟机械图纸同向，抄数不用换算。

```yaml
mechanical:
  grade: surveyed            # surveyed=有出处 | approximate=只有外形
  source: { name: 图纸名, url: https://…, checked_at: 2026-12-15 }
  outline: { shape: rounded_rect, length_mm: 51.31, width_mm: 28.17, corner_r_mm: 1.0 }
  thickness_mm: 1.6
  mount_holes:
    - { label: 左下, x: 3.0, y: 3.0, d: 3.0, pos_source: drawing, d_source: assumed }
  headers:                   # 排针孔按网格自动生成，不用一条条列
    { rows: 2, count: 15, pitch_mm: 2.54, first_x_mm: 9.55, row_gap_mm: 22.86, drill_d_mm: 1.0, render_pins: true }
```

`headers` 够描述四种真实摆法，不用为每块板写特例：

| 写法 | 用在什么板上 | 关键字段 |
| --- | --- | --- |
| 默认（`along: x`） | 脚沿板长排、两排分在宽度两侧（DevKit 一类） | `first_x_mm` + `row_gap_mm` |
| `along: z` | 脚沿板宽排、两排分在长度两侧（NRF24L01+、BH1750 这类窄模块） | `first_z_mm` + `row_gap_mm` |
| `rows: 1` | 单排贴一条边（OLED、HC-SR04、MPU6050） | `first_x_mm` 起脚 + `first_y_mm` 到边的距离 |
| `rows: 1` + `along: z` | 单排立在窄边（继电器、BH1750、HC-SR501） | `first_z_mm` 起脚 + `first_x_mm` 到边的距离 |
| `group_offset_mm` | 双排整组不居中（NRF24L01 的 2×4 挤在一端） | 在排距方向上平移整组 |
| `single_side: b` | pinmap 把单排的脚全挂在 side b（继电器、BH1750） | 不写就默认取 side a |

**当前覆盖**：40 件里 26 件录了排针孔（共 401 个孔），5 件录了安装孔，合计 27 件在 3D 里能挖出真孔。
剩下 13 件不是板子（面包板、杜邦线、LED、蜂鸣器、M3 铜柱、N20、TT 电机、SG90 这类），
本来就没有排针网格。

孔数、脚距、哪条边是能核的；**两排之间差多少、离板边几毫米**多数是按常见模块推的，
`headers.source` 一律写 `derived`，`caveat` 里明说"没量实物"。要拿去开工装，先用卡尺核一遍再改 `first_x_mm` / `row_gap_mm`。

三个连带效果：

1. **3D 开真通孔**。`geometry` 里第一项写成 `{ shape: pcb }`，构建时用 earcut 把
   板框和一圈孔一起三角化，孔是真的挖穿的（不是贴个深色圆假装）。
2. **导出 DXF**。同一组数字出 `model/part.dxf`（`BOARD_OUTLINE` / `MOUNT_HOLE` /
   `PIN_HOLE` 三个图层），Fusion、AutoCAD、激光切割软件直接打开，页面上有下载按钮。
3. **页面标精度**。有 `surveyed` 的零件标题旁是「3D 可开工装」，其余一律标「3D 示意」，
   并明说「不可用于工装」。这不是免责声明，是让人一眼看出该信到什么程度。

#### 厂商给了 STEP，就别再拿盒子拼

声明式几何再仔细，孔也是"摆"上去的；厂商 STEP 里的孔是 CAD 切出来的。Seeed 把 XIAO 系列的 STEP
挂在 wiki 上，于是多了一条产线：

```bash
node scripts/import-step.mjs "XIAO-ESP32S3 v2.step" \
  --part parts/mcu/xiao-esp32s3 --write --pcb-color "0.035,0.037,0.04"
```

它做三件事，都不猜：

1. **三角化**。用 `occt-import-js`（OpenCascade 的 WASM 版，纯 node，不装 Python、不开 FreeCAD）把
   STEP 读成三角网格。这块板 37 个网格 / 22004 个三角面，0.3 秒出结果。
2. **找 PCB**。判据是"最薄 + 水平面积最大"那个网格，用它的包围盒中心做原点、底面落到 y=0 ——
   这样模型坐标和 `mechanical` 那套（长 X / 高 Y / 宽 Z、原点居中）对得上。
3. **出 GLB**，顺手量出板框和板厚，直接填进 `mechanical.outline` / `thickness_mm`。

顺手要带的三个参数：

- `--pcb-color r,g,b`：厂商 STEP 的配色是"示意图配色"。XIAO 实物是黑阻焊，STEP 却给了棕黄，
  不覆盖的话整块板像块饼干。注意 GLB 的 baseColorFactor 是**线性**色，别自己再做 gamma，做完整片发白。
- `--pcb <网格名>`：自动挑错板子时（一块板上还带扩展板），拿它指一个。
- `--json out.json`：把每个网格的尺寸和位置列出来，不写盘，先看再决定。

写进 YAML 之后记得把 `model.source` 标成 `vendor_step`：`build-assets` 看到这个标记就不重建 GLB，
否则会被声明式几何盖掉——等于把 CAD 又换回圆柱和盒子。

#### 精度等级现在有三档

| 值 | 页面上标 | 含义 |
| --- | --- | --- |
| `surveyed` | 3D 可开工装 | 板框和孔位都来自图纸/实测，能直接拿去铣夹具 |
| `cad` | 3D 厂商 CAD（· 孔位未采） | 模型本体是厂商 CAD，开孔、USB 口是真的；孔位**坐标**可能还没采 |
| `approximate` | 3D 示意 | 只有外形，孔位没有 |

分三档是因为"模型可信"和"孔位坐标齐了"是两件事。XIAO S3 的 3D 是从 STEP 来的，开孔一个不差，
但 14 个半孔的中心坐标我没量，硬标"可开工装"就是骗人；反过来标"示意"又委屈了这份数据。

#### 板框不是矩形怎么办

多数开发板能用一个圆角矩形糊过去，P4 这种不行：82.5×74 的主体右边挂着一个 5.5×53.5 的凸耳，
四个角还是 2mm 的 45° 倒角（不是圆角）。用圆角矩形画它，面积差 121mm²，夹具会顶到板外。

所以 `outline` 支持 `shape: polygon`，顶点直接从厂商 DXF 那条闭合环复制，顺序、朝向都不用改：

```yaml
mechanical:
  outline:
    shape: polygon
    length_mm: 88.00        # 仍要写，作为 bbox 和校验基准
    width_mm: 74.00
    points: [[2, 74], [0, 72], [0, 2], [2, 0], [86, 0], [88, 2], [88, 51.5], …]
```

`scripts/import-dxf.mjs` 的 `loopCandidates[]` 现在带 `points` 字段，跑一次 `--json` 就能把
板框顶点原样拷出来。校验器会查四件事：顶点数 ≥ 3、首尾不重复（earcut 会算错）、
顶点不越界、顶点 bbox 与 `length_mm/width_mm` 一致。

#### 量到孔位之后怎么灌进去

不用手改 YAML（那层缩进和注释太容易碰坏）。一个命令：

```bash
node scripts/holes.mjs esp32-h2-devkitm-1 \
  --mount "3.50,70.50,3.2  44.76,70.50,3.2  3.50,3.50,3.2  44.76,3.50,3.2" \
  --header "2,22,2.54,5.00,22.86,1.0" \
  --grade surveyed
```

- `--mount` 每项是 `x,y,孔径`，可写多个，逗号分隔、空格分段；坐标系还是**板左下角、Y 朝上、mm**
- `--header` 是 `rows,count,pitch,first_x,row_gap,钻孔`，排针孔由这个网格自动生成
- `--grade surveyed` 顺手把精度等级提上去，页面上的「3D 示意」就会变成「3D 可开工装」
- `--show` 只看不改

写回是定点替换（只动 `mechanical` 段里的 `mount_holes` / `headers` / `grade`），
文件里那些注释一行都不会丢——这也是没用 `yaml.dump` 的原因。

每个数字都带来源：`drawing` 图纸直标、`measured` 卡尺实测、`derived` 按标准推
（比如面包板跨距 22.86）、`assumed` 图纸没标只能推测。**没有出处的孔位不要录** ——
猜出来的孔比没有孔更坏。`validate` 会把落在板框外的孔、和 `dimensions` 打架的板框、
和 `pinmap` 焊盘数不一致的排针全部报错。

#### 图纸怎么进来：`scripts/import-dxf.mjs`

手抄图纸既慢又容易错，所以厂商 DXF 直接读：

```bash
npm run import:dxf -- ~/dl/c3m.dxf --part parts/mcu/esp32-c3-devkitm-1 \
  --pinmap parts/mcu/esp32-c3-devkitm-1/pinmap.json --write
```

它只读**能验的**那几样：板框（碎线拼接 + 圆角）、焊盘中心（推排针网格）、
丝印文字（和 `pinmap.json` 对一遍，反推 `pin_order`），然后把结果写成
`mechanical.imported.yaml` 供人复核，不直接覆盖 `part.yaml`。图上印着的尺寸标注
（C3-M 那张有 38.91 / 25.40 / 22.86 / 2.54 四个）会拿来交叉核对，对不上就报警。

已经踩过的坑，写在代码注释里了：

| 坑 | 现象 | 处理 |
| --- | --- | --- |
| 板框是碎线 | C3-M 的 `BOARD_OUTLINE` 是 48 段直线 + 16 个 0.06mm 退化方块 | 按端点 0.02mm 容差拼接，面积 <4mm² 的方块丢掉 |
| 焊盘是 SOLID | 不是 CIRCLE，是填充实体 | SOLID 取四个角求中心 |
| 图层被压平 | C6/H2 的 AC1015 图纸几何全在 BLOCK 里，层名只剩 `SILKTOP_PHO`/`0` | 展开 INSERT（深度 ≤6），无层名时按「最大闭合环」兜底 |
| 图纸里没有 CIRCLE/ARC | 乐鑫 DXF 全是折线 | 不做圆弧拟合，圆角按 45° 弦推 |
| **排针正反** | 图纸 Y 大的那排不一定是 `side a` | 拿丝印文字和 pinmap 逐脚比对，定出 `side_a_row` / `side_a_reversed` |
| 多个闭合环 | 图上分不清哪个是板框 | 报告里列 `loopCandidates`（宽×高、面积、点数），取面积最大的 |
| 同一块板框画两遍 | 丝印层一遍、`0` 层一遍，拼成"走两圈的环"，面积是外接矩形的 2.0 倍 | 拼环前去重（端点无序比较）；面积 > 1.15×矩形仍告警，说明还有别的重合情况 |

最后这条是这轮最有价值的发现：C3-DevKitM-1 的 **side a 实际在图纸低侧且顺序相反**，
旧约定（高侧、正向）套上去 30 个脚全错。现在 `pin_order` 会写进 `part.yaml`，
3D 悬停、引脚表联动都按它算，页面上也把这结论写出来（"按图纸丝印对齐 30/30"）。

**图纸里没有排针焊盘，就不写排针**：C6-DevKitC-1 和 H2-DevKitM-1 的 DXF 只画了板框和元件，
排针通孔一个都没画（图上 1.27 间距、0.98×1.58 的那两组焊盘是模组的半孔，不是 2.54 排针）。
报告里的 `padsList` / `rowHistogram` 就是用来分辨这种情况的：有焊盘但排不出等间距两列，
和"图纸上压根没有"是两件事。这两块板的排针孔只能另找资料或实物量，不靠猜。

**孔位缺的时候，先去厂商的「尺寸图 PDF」找，而不是回头抠 DXF**：乐鑫每张开发板都有一套
`<板名>-dimensions_vX.Y.pdf`（还有配套的 `-pcb-layout_vX.Y.pdf`），DXF 只画外形、PDF 上才标尺寸。
C6-DevKitC-1 就是靠这份 PDF 拿到的一串数字：`25.40 / 51.80 / 22.86（排距）/ 18.00（模组宽）/
2.54（脚距）/ 1.27（半孔）/ 12.125（USB 端到末针）` —— 15 脚 × 2.54 + 12.125 = 47.685，
正好在 51.80 里留出 4.115，和实物照片量出来的 11.8mm 首针距对得上。H2-DevKitM-1 没有这套 PDF
（`dimensions_v1.0/1.1/1.2` 与 `pcb-layout_v1.0/1.1` 全 404），所以它的孔位到现在还是空的。

**PDF 里的尺寸链要自己闭合**：官方只给了"末针到板边 12.125"和脚距 2.54，脚数要从 pinmap 数（15），
三个数一凑才能落位；任何一个对不上都说明这批数据里有一项是错的，不能单看一个数就写进去。

**读不出来的东西不猜**：C3-DevKitM-1 图纸上就是没有安装孔（这块板靠边缘半孔焊盘固定），
所以 `mount_holes: []` 配 `mount_holes_source: none`，页面写"这张图上没有安装孔"，
而不是留空让人以为漏读。钻孔直径、板厚图纸没标，标成 `assumed` 并在面板上注明。

### 引脚图：两种格式，自动分流

- **精密坐标**：`pinmap.json` 里带 `canvas` 绝对坐标时按坐标画（目前只有 S3 Super Mini 用，为了保留真实的 18 脚位置）
- **声明式**：只写 `layout` + `pins`，坐标自动算（其余 13 个零件都用这个）

```json
{
  "layout": {
    "type": "dual",          // single = 一排；dual = 两列
    "pitch_mm": 2.54,
    "px_per_mm": 12,         // 图上 1mm 画多少像素
    "horizontal": false,     // true 时改上下两组
    "pad": "rect",           // 焊盘形状：不写是圆环，rect 是方形
    "span_mm": 7.62,         // 可选：排针只占一段（像 NRF24L01 的 2×4）
    "anchor": "end",         // 可选：start / center / end
    "column_x": [0.36, 0.64] // 可选：两列在板宽上的位置
  },
  "board": { "width_mm": 15, "height_mm": 29, "orientation": "NRF24L01+" },
  "verified": false,
  "pins": [{ "id": "vcc", "silkscreen": "VCC", "side": "a", "functions": ["power"], "sub": "3.3V" }]
}
```

`id` 必须唯一（内部用于联动），`silkscreen` 可以重名（比如两列都有 GND）；构建时重复丝印会自动把 id 改成 `gnd-2`。

零件多于一个时，页面顶部会出现切换下拉。


## 校验器管什么

- 必填字段、id 格式、status 取值
- 每个 spec 必须带 source（`official` / `measured` / `community` / `estimated`）
- `pinmap.json` 的引脚 ↔ `part.yaml` 的 `breakout.exposed` 双向一致
- 引脚坐标不越界
- 有低置信度引脚时不允许标 `status: verified`
- **GLB 包围盒与 `dimensions` 一致**（容差 `bbox_tolerance`）

最后一条是这套库的核心承诺：模型尺寸和参数表对不上，构建直接失败。

## 部署

推送到 `main` 后，`.github/workflows/deploy.yml` 会自动跑
`validate → check → build`，再把 `dist/` 发布到 GitHub Pages。

仓库 Settings → Pages → Source 选 **GitHub Actions**。
`vite.config.js` 里 `base: './'` 用的是相对路径，所以部署在 `/<repo>/` 子路径下也能正常工作。

## 当前状态

**40 个零件 / 28 张引脚图 / 40 个 3D 模型（1 个来自厂商 STEP）/ 382 个部件 / 81 张实拍图 / 8 份工装 DXF**，覆盖 10 个分类。

> 部件数从 431 一路变到 396，是板体换口径造成的：DevKit V1 从"一整块 box + 30 个贴片 pad"换成
> "一块带 34 个通孔的板 + 一排合并后的排针"，C3-DevKitM-1 也从声明几何换成图纸几何，不是零件丢了。
> 382 = 391 再减去 XIAO ESP32S3 那 9 个声明几何盒子：它整块换成了厂商 STEP 的 37 个网格（真实开孔、USB 口、屏蔽罩都在模型里）。

ESP32 家族现在齐了 12 块：S3 SuperMini、S3-DevKitC-1、C3 SuperMini、C3-DevKitM-1、C6-DevKitC-1、H2-DevKitM-1、P4-Function-EV、S2 Mini、ESP32-CAM、DevKit V1(30脚)、XIAO ESP32C3、XIAO ESP32S3。

**机械真值层 8 件，都有 DXF：**

| 零件 | 板框 | 通孔 | 精度 | 数据来源 |
| --- | --- | --- | --- | --- |
| `mcu/esp32-devkit-v1` | 51.31 × 28.17 × 1.6，R1 | 34（4 安装 ø3 + 30 排针 ø1） | surveyed | BotSheet 机械尺寸图，与 espboards.dev 的 51.45 × 28.33 交叉核对 |
| `mcu/esp32-c3-devkitm-1` | 38.91 × 25.40 × 1.6，R1 | 30（无安装孔，这板本来就没有） | surveyed | 乐鑫官方 `c3m.dxf`，图上 4 个 mm 标注全部对上 |
| `mcu/esp32-c6-devkitc-1` | 51.80 × 25.40 × 1.6，R0.5 | 30（2×15 排针 ø1，首针距 USB 端 12.125，排距 22.86） | surveyed | 板框读 `c6.dxf`；孔位读乐鑫《尺寸图 v1.2》PDF 的 12.125 / 2.54 / 22.86 图注（该 DXF 没画排针通孔） |
| `mcu/esp32-h2-devkitm-1` | 48.26 × 25.40 × 1.6，R0.5 | 0（孔位未采集） | approximate | 只有 `h2.dxf` 的板框；乐鑫没公开这张板的尺寸图 / PCB 布局图（三个候选 URL 均 404），排针孔位待实测 |
| `mcu/esp32-s3-devkitc-1` | 62.74 × 25.40 × 1.6，R0.5 | 44（2×22 排针 ø1，首针距 USB 端 8.00，排距 22.86） | surveyed | 乐鑫 `DXF_ESP32-S3-DevKitC-1_V1_20210312CB.dxf` 里 44 个孔是真画出来的，尺寸图 PDF 的 62.74/25.40/2.54/8.00 全部对上 |
| `mcu/xiao-esp32s3` | 20.95 × 17.78 × 1.25（模型长 22.48 含 USB-C 出线） | 0（孔位未采集） | cad | 厂商 `XIAO-ESP32S3 v2.step` 三角化后量的 PCB 网格包围盒；14 个半孔在 STEP 里是边缘切口，量不出中心 |
| `mcu/xiao-esp32c3` | 20.95 × 17.78 × 1.6，R1.24（板厚推定） | 0（孔位未采集） | approximate | 板框读 Seeed 官方 `XIAO-ESP32C3-DXF.zip` 里 top.dxf 的 94 点闭合环，圆角由弧推 |
| `mcu/esp32-p4-function-ev` | **多边形** 88.00 × 74.00 × 1.6：82.5×74 主体 + 右下 5.5×53.5 凸耳 + 4 个 2mm 45° 倒角 | 0（孔位未采集） | approximate | 板框从 `esp32-p4-function-ev-board-v1.4-dimensions.dxf` 那条唯一闭合环原样搬来（12 段、面积 6391mm²），和 `pcb-layout.pdf` 第 7 页的 82.50 / 74.00 / 88.00 / 20.50 四道尺寸全部闭合；4 个 M3 孔在布局图 SILK_BOT 层能看到（ø11.85 丝印圈），坐标没录 |

其余 32 件的 3D 仍是声明几何，页面明确标「3D 示意 · 不可用于工装」。

只有 ESP32-S3 Super Mini 是完整件：18 脚按 espboards.dev 的 pinout 重建并双向核实，`pinmap.json: verified = true`，带 3 张实拍图和 4 个采样报价点。

其余 31 个零件是 `status: draft`，含义要说清楚：

- 引脚顺序来自公开手册或模块常见丝印，大多没拿实物核过，`verified: false`，页面上会挂红色提示条
- **实拍图已补齐**（每件 2–3 张，存在各自的 `photos/` 目录，随仓库走，页面不挂外链），但都是第三方商品图，版权未确认
- **价格是经验区间，不是采样价**：`price_summary.checked_at` 都是 `null`，页面上写明"未逐店采样"，只给区间和主流成交价，不给精确报价

不同批次丝印可能整体错位，接线前仍建议拿万用表核一个脚。把 `status` 改成 `partial` 之前，先补上 `verified_at`。

核实过程、依据的三个来源、以及能力速查见 [docs/引脚核实.md](docs/引脚核实.md)。


## 页面结构

站点路径直接使用分类名与零件目录（旧的 `/c/`、`/p/` 会静态跳转到新地址）：

| 路由 | 页面 | 干什么 |
| --- | --- | --- |
| `/` | 首页 / 索引 | 统计、搜索、分类筛选、零件卡片 |
| `/<分类>/` | 分类页 | 某一类的零件列表 |
| `/<分类>/<目录>/` | 零件页 | 单件的全部档案 |
| `/ai/` | 给 AI 用 | 机读数据入口、字段精度说明与提示词模板 |
| `/sketch` | 连线草图 | 拖放零件、自动走线与保存图片 |
| `/review` | 资料核查台 | 内部逐件核对与打标签（noindex） |
| 其它 | → 首页 | 兜底重定向 |

面向 AI / 脚本的静态产物在构建时生成：`/llms.txt`、`/api/parts-index.json`、`/api/parts.json`、`/api/index.json` 与 `/api/parts/<分类>/<目录>.json`。

零件页三层骨架：

- **站点级**：顶栏（站名 / 全部零件 / 反馈 / 主题），两页共用
- **零件级**：面包屑 + 名称 + 状态徽章 + 一句话定位
- **区块级**：外观 / 引脚 / 规格 / 价格 / 接线 / 数据

区块导航吸顶，滚动时高亮当前区块。加区块只改 `PartView.vue` 里的 `sections` 数组一处，导航和 `IntersectionObserver` 共用这份配置。

- **三角面绕序**：`boxMesh` / `cylMesh` 早期把四边形按"从里往外看逆时针"排，绕序反了 —— 顶面被背面剔除，看到的是内壁、法线朝下，光照一算就成了暗面。现在统一按外表面逆时针出索引，顶面和圆柱端盖都是亮的。
**外观**是照片和 3D 合起来的一块，左右并排、等高（照片定高、3D 拉伸填满）。3D 单独成块时右下会空一大片，合并后信息密度才合理。

「物理与库存」并入规格区右侧，不给锚点——附属信息不值得单独占位。

完整说明见 [docs/页面结构.md](docs/页面结构.md)。

## 路由与部署

站点用 history 路由，构建期预渲染成真实目录（`/<分类>/<目录>/index.html`），部署到 GitHub Pages 项目页时由 CI 传入 `BASE_PATH` 与 `SITE_URL`；`404.html` 负责兜底。旧 `/c/`、`/p/` 路径会生成静态跳转页，hash 旧链接由 `index.html` 内联脚本改写。

**副作用**：hash 路由下 `<a href="#photos">` 会被当成一条新路由跳到首页，所以区块导航改成 JS 滚动（`jump()`），不能用锚点链接。

## 搜索怎么做的

索引在**构建期**生成（`scripts/build-search.mjs`），产物是 `src/data/search-index.json`。

不在浏览器里算拼音，是因为 `pinyin-pro` 打进包里要一百多 KB，而索引的内容构建一次就定死了，没必要让每个访客都下载一遍字典。

每个零件生成三条可匹配串：

| 字段 | 内容 | 例子 |
| --- | --- | --- |
| `text` | 原文：名称 / 别名 / 标签 / 分类 | `esp32s3迷你板` |
| `py` | 全拼，去分隔符 | `esp32s3miniban` / `kaifaban` |
| `ini` | 每字首字母 | `mnb`（迷你板）/ `kfb`（开发板） |

匹配按 `text` > `py` > `ini` 打分，取最高分，不做加权求和——否则"名字沾点边但其实是别的东西"会排到前面。

已实测：`esp32` / `kaifaban` / `kfb` / `mnb` / `迷你板` / `超小板` / `usb` 都能命中。搜不到时给的是"提 issue 要这个零件"的空状态，issue 正文会自动带上搜过的词。

## 主题

两套主题共用一套语义变量，分三层：基础色（`--bg` `--panel` `--text`）、结构色（`--line2` `--raise` `--deep` `--th-bg`）、着色底（`--tint-warn` `--tint-ok` `--tint-bad` `--tint-info`，各配一个 `-line` 描边）。

组件里不写死颜色——写死就等于放弃了另一套主题。

`data-theme` 挂在 `<html>` 上，`initTheme()` 在 `app.mount()` 之前执行，避免首屏先按深色画一遍再跳。优先级：`localStorage` → `prefers-color-scheme` → 深色。

## 已知限制

- 引脚图的**丝印顺序**依据 espboards.dev 的正视图，与其 38 pin 表一致；但白牌批次可能整体错位，**接线前建议先拿万用表核一个脚**。
- 底面 20 个 castellated 焊盘没有画进图里（要焊才用得上），只在引脚表的说明里注明。
- **3D 模型有两种来源**：一部分是厂商 CAD（`mcu/xiao-esp32s3` 整块来自 Seeed STEP，页面标「3D 厂商 CAD」），其余是程序化拼装，见下条。
- **声明几何不是厂商 CAD**：多数零件是按 `part.yaml` 的 `model.geometry` 用 box / cyl 基元程序化拼装，再用 `scripts/build-assets.mjs` 出 GLB，所以"轮廓与尺寸对得上、安装孔位和圆角是简化的"。**这类模型页面标「3D 示意 · 不可用于工装」**。目前 `esp32-devkit-v1`、`esp32-c3-devkitm-1`、`esp32-c6-devkitc-1`、`esp32-s3-devkitc-1` 四块走机械真值层（板框与通孔来自尺寸图 / 厂商 DXF，可开工装），`esp32-h2-devkitm-1` 只有板框（`approximate`，孔位未采集）。`esp32-p4-function-ev` 的板框已经换成 CAD 级的多边形（88×74、缺角、45° 倒角都对，见上表），但 4 个 M3 孔和 2×N 排针孔的坐标还没录，所以它仍是 `approximate`，别拿它做工装；TT 电机按 Cytron 工程图重画（70 含出轴 / 箱体 62.2×20.38×19 / 电机壳 ø22.4 / 孔距 11.25），但没进机械层，所以仍算示意。`validate` 对**没有** `mechanical` 的零件只拿包围盒比 `dimensions`；有 `mechanical` 的零件还要额外校验板框一致性、孔是否落在板外、排针孔数是否与 pinmap 对上。
- **尺寸标注是 3D 对象，默认打开**：标注线、端头短线、引线、包围盒虚线都画在 three 场景里，和模型共用一套相机 —— 拖动、自转、缩放时标注跟着一起动，不会错位。三个数字（长 / 高 / 宽，都带 mm）是 Sprite，永远正对相机；字号按"屏幕像素"反算（`世界单位/像素 = 2·d·tan(fov/2)/画布高`），所以 5mm 的 LED 和 70mm 的电机上字号一样大。数值取 `part.yaml` 的标称值，不是卡尺实测。
- 3D 是**按实物特征拼装的部件模型**（PCB 基板、两侧各 9 个金色半孔焊盘、USB-C 与接口开口、主芯片、晶振、两颗按键、RGB 与电源 LED、板载天线、背面凸起，共 31 个部件），不是厂商 STEP。看得出是这块板，但芯片丝印、元件高度是估的，**别拿它做结构干涉检查**。要精确外形得拿 STEP/STL 转 GLB。
- **3D 用自管的 three 场景渲染**（不再用 `<model-viewer>`）：`three` 走动态 `import()`，Vite 单独切一个 chunk（约 172KB gzip），只在 3D 初始化时下载；`OrbitControls` 负责拖动/滚轮，`GLTFLoader` 读 `build-assets.mjs` 生成的 GLB。换掉 model-viewer 的唯一原因是它不暴露 scene —— 标注只能叠成 SVG，一拖动就和模型错位。
- **渲染循环有三重闸门**：滚出视口 / 标签页切后台 / 手动暂停，任一成立就不再排下一帧（暂停时拖一下只画那一帧）。3D 进页面即加载，不用点按钮。原因见下面那节：常驻且持续重绘的 WebGL 画布会让内嵌浏览器在一段时间后崩溃。
- 实物照片是第三方商品图，版权未确认；已经落到各自 `photos/` 目录里，不依赖外链存活，但公开部署仍是"未授权使用"，正式发布前建议替换成自己拍的照片。
- 搜索是**纯前端子串匹配**，没有分词、没有纠错、没有同义词。零件一多（上百件）会开始变慢，届时要换成前缀树或预建倒排表。
- 零件数据仍然是**全量 eager 导入**（`import.meta.glob eager: true`），零件数量上百后主包会明显变大。零件页已经做了路由级懒加载，但数据层还没懒加载。
- 首页的"有引脚图 / 有 3D"统计来自构建期索引，新增零件后必须重跑 `npm run build`（或 `npm run search`）才会更新。

## 哪些 3D 能拿来开工装

首页那一格「尺寸可信」是 7 —— 40 件里 7 件的机械数字能照着画壳打孔，卡片上带「图纸级」橙标的也是这 7 件。其余不是不能用，是不能拿去做干涉检查：

| 级别 | 件数 | 判断依据 | 有哪些 |
| --- | --- | --- | --- |
| 图纸级 | 7 | 板框和孔位从机械图 / 厂商 STEP 里读出来 | DevKit V1、C3-DevKitM-1、C6-DevKitC-1、S3-DevKitC-1、H2-DevKitM-1、Pico、XIAO ESP32S3 |
| 板框近似 | 26 | 外形有出处，孔位缺、或者按孔距推 | P4-Function-EV、XIAO ESP32C3，以及驱动 / 电源 / 传感器 / 显示这一批模块 |
| 没有机械段 | 7 | 不是板子（圆柱、线、五金）或手绘参数化模型 | 面包板、杜邦线、LED、蜂鸣器、M3 铜柱、N20、SG90、TT 电机 |

`mechanical.grade` 是这三档的机器可读版本（`surveyed` / `cad` / `approximate`），零件页的「机械真值」面板会把结论句按档位换掉，不是每件都写同一句话。

还没闭的缺口，用之前先知道：

- DevKit V1 的孔径图上没标，按常规值录的；USB、两颗按键、模组的位置照实拍摆，没上图纸。
- XIAO ESP32S3 的孔径 0.75 是 castellated 切口拟合出来的，夹具按 1.0 通孔留余量。
- XIAO ESP32C3 的 14 个焊盘孔不是这块板量的，是套用 S3 的同 footprint 值。
- P4 的 4 个 M3 与 J1 排针数量还没逐脚数；图上那 4 个 ø4.4 的圆没标注，没敢当孔用。
- H2 的板厚和通孔直径图纸都没标（按 1.6 / ø1.0），A/B 两列与实物丝印的左右对应按图纸左右列推定。
- 那 26 件「板框近似」的板框长宽取自零件档案里的资料标注，板厚一律按 1.6 推定；只有 L298N、OLED、HC-SR04、DevKit V1、Pico 这几件有安装孔，其余孔位空着、明确标了未采集。
- 这几件的安装孔**全是「按孔距折算」，不是量过实物**：L298N 四孔 M3、中心距 36.6mm 取自商家规格页（`make.net.za`），换算成距边 3.2mm、孔径 ø3；OLED 27.3 板框 + M2.5（Pi Hut / Winstar），孔心距边 1.75；HC-SR04 只有 45×20×15 外形，孔位是按常见布局估的 2.5mm。打孔前请用卡尺核一次对角孔距。

## 3D 视图能干什么

| 操作 | 做法 |
| --- | --- |
| 视角 | 左上角 `顶 / 等轴 / 前 / 侧 / 底`，380ms 缓动转过去，不瞬移。工装对位要正着看，纯靠拖很难拖准 |
| 默认顶视 | 打开就是顶视，**不自转**（自转会让"哪个脚在哪"这件事一直晃）。想要立体感点「等轴」或直接拖 |
| 拖动 | 按住左键在画布上拖就能绕板转（触摸板是单指按下再拖，双指滑是缩放）。顶视也能直接拖起来 —— 之前拖不动是 OrbitControls 的球坐标基准在换 `camera.up` 后没跟着更新，极角锁在 0 |
| 左右转 90° | 视角按钮右侧两个 `↺ 90°` / `↻ 90°`：转的是**整块板**（板体 + 脚标 + 尺寸标注），相机和 up 不动，所以画面立刻横过来。板子横放时脚标自动切成竖排（一个脚一列），否则 8 个脚的横排色块会在 2.54mm 的间距里糊成一片 |
| 正俯视 | 顶/底把 `camera.up` 换到 ±X、视线严格垂直：板子长边在屏幕上竖起来、USB 口朝上，跟实物照片摆的是同一个方向，不用歪头对着比 |
| 脚标 | 每个脚按「丝印名 + 该脚**全部**能力」铺开，不截断：最里是丝印（类别色底白字），往外依次是该脚其余能力的色块（各用自己类别的实色底 + 白字，块间留 1mm 白缝），块与块同一条内沿对齐、不串成锯齿。这样顶视图不用悬停就能把一列读全（例如 C3 的 10 号脚读作「10 绿 | PWM 紫 | 数字 蓝」）。配色：电源红 / GND 黑 / ADC 绿 / SPI 紫 / I2C 青 / UART 灰 / 数字蓝 / PWM 紫罗兰 / 触摸洋红 / 启动橙 / 复位褐 / 空脚灰。`脚标` 可关；脚沿板宽排的窄模块（如 ESP32-CAM、NRF24L01+）同样横排铺开，块高 1.68 小于 2.54 节距，行与行之间留得住缝 |
| 图例筛选 | 每类一颗独立药丸（色点 + 类名 + 本类脚数），一行横排；点一下只留这一类、其余压到 18% 透明，再点一次恢复。0 脚的类别不出现，避免点了没反应 |
| 最大化 | 右上角，铺满视口（Esc 退出），`refit()` 会按新画布重新取景，不然最大化后模型还是小小的 |
| 排针开/关 | 实物默认不焊排针，3D 只留通孔；点一下能看焊上后的样子（塑胶条 + 针脚） |
| 焊盘铜环 | 每个通孔周围铺一圈铜（排针孔单边 0.4mm、安装孔 0.8mm），顶视图不至于看成一排黑洞 |
| 材质口径 | 金属度在构建时封顶 0.45、粗糙度下限 0.4，并把"高金属 + 接近白色"的色值自动压暗。早先 USB 壳、屏蔽罩是 0.6~0.9 的亮色配 0.9~1 的金属度，在白色环境贴图里反射成一片纯白，顶视上跟板子和背景糊在一起分不出器件；现在是暗银，能看出边界。代价是没真实金属那么亮，这是为可读性做的取舍 |
| 悬停孔位 | 指针压在排针孔上 16px 内，出橙色圈 + 提示条（脚名 / GPIO / 功能），同时引脚表里对应那行高亮 |
| 尺寸标注 | 默认开，`收起标注` 可关；三个数字是 Sprite，永远正对相机，字号按屏幕像素反算。尺寸线会先量出脚标伸到哪儿、再往外让 2mm，不然正好被压在那两排标签底下 |
| 脚标怎么排 | 一整块"两行字"宽到 6.6mm，2.54 的节距里必然压住邻居，之前只能把相邻脚奇偶错开两列，看着像锯齿。现在拆成两块单行的、高度压到 2.4mm：所有脚钉在同一列位置上，一条线排出去，谁也不压谁。顶/底视图标签躺在板面上顺着屏幕读；转到斜视/侧视改成正对相机，同时缩到 0.72 倍、只留丝印那一块 —— 斜着看相邻脚的间距投影后不足 1mm，两块并排会糊成一片 |
| 存图 | 把当前画面存成 PNG，写文档或报问题时比截屏干净 |
| 下载 | GLB（Blender / 切片软件）；有机械真值的零件另有 DXF |

悬停不做射线求交：通孔在网格里是缺口，射线会直接穿过去，命中不稳定。
改成把孔心投影到屏幕、找 16px 内最近的一个 —— 30 个点的距离计算比一次 raycast 便宜，也不会漏。

孔位和引脚的对应关系来自 `mechanical.headers` 的网格 + `pinmap.pins` 的 `side` 顺序（`side: a` = 第一排）。
两排的朝向如果和你手里的板子相反，改 `mechanical.headers` 的 `row_gap_mm` 符号约定即可 —— 目前约定**图纸 Y 大的那排是 side a**。

## 3D 布局上踩的两个坑（本轮）

**① 取景要连标注一起算，而且得先量画布。**
`refit()` 原来只按模型包围盒收，脚标和尺寸线是画在板子外面的，一收就切掉。现在用的是"模型 + 脚标 + 标注线"的联合包围盒，并且先把视线中心挪到盒心 —— 标签只往两侧长，不挪中心的话画面整体偏一边。
另一个顺序问题：`refit()` 依赖 `camera.aspect`，必须**先 `resize()` 再 `refit()`**，否则用的是上一次的宽高比，两侧永远差一点。

再一个是**浮层压边**：画布上方那排图例（约 46px）、下方那排工具按钮（约 64px）都浮在画布上。取景如果按整块画布收，板子的头尾正好被这两条盖住 —— 现在按"去掉这两条之后的可用区"算，视线中心再往下挪半个差值；斜视不受影响（图形是扁的，落不到那两条上），所以斜视仍按满幅收。

顺序上还有一处坑：`buildDims()` 要读 `pinGroup` 量标签外沿，必须**排在 `buildPinLabels()` 之后**。反过来的话第一次加载时 `pinGroup` 还是空的，量到的外沿只有板边，尺寸线就画到标签里面去了。

**② Sprite 的包围盒不能直接并进去。**
尺寸数字是 Sprite，它的 `scale` 是"按相机距离反算屏幕像素高度"算出来的。首帧时画布还没量到尺寸（`clientHeight` 是 0 或很小），算出来的字高能到 **4341mm** —— 并进包围盒后相机被推到几百米外，画面只剩三个巨大的数字。
现在两处都收了口：`sceneBox()` 只并 Sprite 的**位置**（留 1.5mm 给字高，不含 scale），`updateLabelScale()` 在画布高度不足 40px 时直接 return。

## 一次"页面开一会儿就崩"的排查

迁到 Vite 版后，页面能正常打开，但停留一段时间会让浏览器渲染进程崩掉（tab 直接失去响应，自动化工具连 AX 快照都拿不到）。

排查顺序与结论：

1. **先排除 CSS**：全文没有 `animation` 无限循环、没有 `backdrop-filter`/`blur`，只有 `transition`，不是合成层堆积。
2. **再排除 JS 死循环**：没有 `setInterval`，唯一的定时器是 3D 加载的 8 秒超时。
3. **锁定 3D**：`<model-viewer>` 会拉起 three.js 并创建 WebGL 上下文，且原配置带 `auto-rotate`——即使没人操作也在逐帧重绘。内嵌浏览器显存/内存受限，这种常驻渲染是崩溃的典型诱因。

处理方式分两步：**先确认崩溃确实来自常驻渲染**（改成点击才加载，观察不再崩）；稳定后**再放开成自动加载 + 自动旋转**，但渲染循环加了三重闸门——3D 区滚出视口（IntersectionObserver）、标签页切到后台（visibilitychange）、用户手动暂停，三者任一成立就摘掉 `auto-rotate`。WebGL 上下文由浏览器自己回收，闸门管的是"不再逐帧重绘"。

已验证：headless Chrome + swiftshader 软件渲染，**全程不点任何按钮**，页面 1.2 秒时 `model-viewer` 已在 DOM，8 秒后画布 564×489、`rotation-per-second="21deg"` 生效、两次截图字节数不同（确实在转）。

另一条验证方式：headless Chrome 跑 `--virtual-time-budget=30000`，30 秒后 DOM 仍完整、退出码 0；截图确认 3D 区显示的是"未加载"占位而不是画布。

> 顺带记一笔：这次的浏览器自动化工具恰好和页面一起崩了，所以视觉验证改用了 headless Chrome（`--screenshot` + `--dump-dom`）。这个办法不依赖任何 agent 工具，值得留着当兜底。

## 三个 Vue 特有的坑

迁到 Vue 之后，这三处都属于"框架帮倒忙"，排查时容易被表象带偏。

**① `<model-viewer>` 被解析成组件自身，点击后无限递归**

SFC 默认拿文件名当组件名。`ModelViewer.vue` 的模板里写 `<model-viewer>`，Vue 编译器 kebab-case 转 PascalCase 后正好匹配到自己，于是把它当成本组件递归渲染。

现象很迷惑：点一下「加载 3D」，3D 区里**又出现一个**「加载 3D」按钮，再点再套一层，浏览器很快被撑死。用 CDP 打印 DOM 才看清——`<model-viewer>` 那个位置变成了 `<section class="panel" camera-controls interaction-prompt="none">`，正是本组件的根元素，属性还是从 `<model-viewer>` 上透传过去的。

解法是在 `vite.config.js` 里声明自定义元素前缀：

```js
vue({ template: { compilerOptions: { isCustomElement: (tag) => tag.startsWith('model-') } } })
```

`npm run check` 里加了一条编译产物断言：`ModelViewer.vue` 的模板编译结果不能出现 `resolveComponent("model-viewer")`。这条断言验证过有效——把配置删掉会立刻变红。

**② 自定义元素默认 `display: inline`，画布塌成 0×0**

`model-viewer{width:100%;height:100%}` 对行内元素无效。3D 区看起来是块黑的，其实元素尺寸是 0×0。CSS 里补 `display:block` 即可。

**③ WebGL 建不出来时只剩一个黑框**

远程桌面、关了硬件加速的浏览器、老显卡驱动都可能拿不到 WebGL 上下文。这种情况下 model-viewer 只在控制台抛异常、**不派发 `error` 事件**，页面上是一个 300px 高、什么都没有的黑框，看着就像崩了。

处理：加载前先用一次性 canvas 探一下 WebGL 可用性（探完立刻 `WEBGL_lose_context` 释放），不可用就直接走文字降级，同时监听 `error` 事件兜底。

```js
const c = document.createElement('canvas')
const gl = c.getContext('webgl2') || c.getContext('webgl')
gl?.getExtension('WEBGL_lose_context')?.loseContext()
```

## 厂商图纸的四个坑（都是真踩过的）

1. **DXF 常常只有外形，没有孔**。乐鑫的 `c6.dxf` 只画板框顶到哪，2.54 排针通孔一个没有。
   孔位要么去《尺寸图》PDF 的图注里抄，要么找 PCB 布局图里画出来的焊盘。
2. **尺寸标注不一定按比例**。P4 那张 `-dimensions.pdf` 里，图上的排版按 1:1 印（88mm 的板正好 88mm 宽），
   但旁边那几根 "88.00 / 74.00" 的尺寸线只有约 93% 长 —— 想拿尺寸线当标尺量别的特征，会整体偏 8%。
   正确的锚点是排针的 2.54 间距：它是物理标准，用它反算像素比例最稳。
3. **PDF 里的圆不一定是圆**。Altium/PADS 导出的 PDF 常把填充图形拍平成三角形，
   `pdftocairo -svg` 出来全是 `M…L…Z` 三角形，找不到 CIRCLE 实体，孔只能靠光栅化后数连通域。
   而 Allegro 导出的布局图是矢量的，钻孔层直接能读出坐标。
4. **STEP 里的孔不一定是圆的**。XIAO 的 14 个半孔是"边缘切口"，三角化后是一串圆弧段，
   没有 `CIRCLE` 实体可读，中心坐标只能靠几何反推——所以这类板宁可标"孔位未采"，
   也别拿切口的位置当孔心。
5. **一张板可能有六份文件**。`-dimensions.dxf` / `-dimensions.pdf` / `-pcb-layout.pdf` /
   `-schematics.pdf` 各管一段信息，而且新旧命名分两条路（新版走 `espressif-docs.readthedocs-hosted.com`，
   老版走 `dl.espressif.com/dl/`）。先把 404 摸一遍，别在一份文件里死找。

## 从 Python 版迁过来时改了什么

原来是三个 Python 脚本（生成资产 / 拼单文件 HTML / 校验）。
现在生成与校验都是 Node 脚本，页面是标准 Vite 工程：

- 数据不再"内联进 HTML"，而是构建时由 YAML 插件转成模块
- 组件拆分后，引脚图与引脚表通过 `activePin` 共享状态
- 多零件不需要改构建脚本，`import.meta.glob` 自动发现
- 新增 `npm run check`，把"页面能不能渲染出来"变成可断言的检查
