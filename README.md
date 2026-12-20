<div align="center">

# DIY 零件库

**面向硬件创客与 AI 的开源 DIY 电子零件库**

参数有来源 · 引脚能对照 · 3D 看得见 · 尺寸能画壳 · 接线有草图

[在线浏览](https://qdsang.github.io/parts-library/) · [连线草图](https://qdsang.github.io/parts-library/sketch) · [给 AI 用](https://qdsang.github.io/parts-library/ai/) · [问题反馈](https://github.com/qdsang/parts-library/issues)

[![Deploy to GitHub Pages](https://github.com/qdsang/parts-library/actions/workflows/deploy.yml/badge.svg)](https://github.com/qdsang/parts-library/actions/workflows/deploy.yml)

</div>

![DIY 零件库首页](docs/readme/home.jpg)

## 这是什么

一个给硬件 DIY 玩家、创客和嵌入式开发者用的电子零件资料库。把 ESP32 开发板、传感器、电机驱动、舵机、电源模块、连接器这些常用零件的参数、引脚、实物照、3D 模型、机械尺寸和参考价格整理到同一套页面里，不用在几个手册、商品详情页和论坛帖之间来回翻。

当前收录 **79 件零件、10 个分类**，数据持续补充中。站点是纯静态页面，支持中文、型号和英文别名搜索，也支持全拼与首字母（比如 `kfb` 找开发板）。

## 能做什么

### 查参数，能看到出处

每件零件的规格都标明来源（官方手册 / 社区资料 / 实测）和核验状态，不把推测写成定论。价格给的是参考区间和常见成交价，不伪装成实时报价。

### 对引脚、看电平

引脚表按功能筛选（电源、GND、ADC、PWM、UART、SPI、I2C 等），说明里写清复用关系和占用提示；接口区单独列出逻辑电平、供电范围、5V 耐受和电流，接线前能直接判断要不要电平转换或独立供电。

### 看实物，也看 3D 和机械尺寸

每件零件都有实物照片和可旋转的 3D 模型；板框、排针孔和安装孔来自机械尺寸图或厂商图纸的零件会标为**尺寸可信**，可以直接下载 DXF 去 Fusion / AutoCAD / 激光切割里画外壳。近似数据会明确标注，不冒充可开工装的尺寸。

![零件详情：实物照片与 3D 模型](docs/readme/part.jpg)

![机械数据面板：板框、排针网格与 DXF 下载](docs/readme/mech.jpg)

### 连线草图，自动走线

内置拖放式连线草图：从左侧选零件放上画布，引脚点之间拉线即可；支持自动正交走线、冲突提示、模板示例（坦克、环境屏、循迹小车）、3D 卡片底图、拖拽实时走线，并可导出 PNG / SVG 保存分享。

![连线草图：坦克示例，3D 卡片底图](docs/readme/sketch.jpg)

### 给 AI 用

除了给人看的页面，零件库还提供面向 AI 助手的结构化数据：站点摘要、轻量索引、全量数据和单件 JSON，并在 `/ai/` 页面说明了字段含义、数据精度、引用规范和可直接复制的提示词模板。让 AI 先查库再回答，而不是凭型号印象猜引脚。

![给 AI 用的使用说明页](docs/readme/ai.jpg)

| 入口 | 地址 |
| --- | --- |
| AI 使用说明 | https://qdsang.github.io/parts-library/ai/ |
| 站点摘要（llms.txt） | https://qdsang.github.io/parts-library/llms.txt |
| 轻量零件索引 | https://qdsang.github.io/parts-library/api/parts-index.json |
| 全量结构化数据 | https://qdsang.github.io/parts-library/api/parts.json |
| 接口清单 | https://qdsang.github.io/parts-library/api/index.json |
| 单件 JSON | `https://qdsang.github.io/parts-library/api/parts/<分类>/<零件>.json` |

## 收录范围

| 分类 | 件数 | 典型零件 |
| --- | ---: | --- |
| 主控与开发板 | 13 | ESP32 系列、ESP32-CAM、XIAO、RP2040 Pico |
| 传感器 | 19 | MPU6050、HC-SR04、温湿度、光照、气体等 |
| 电机驱动 | 8 | DRV8833、L298N、TB6612、继电器模块 |
| 电机与执行器 | 8 | SG90 / MG90S / MG996R / DS3218 舵机、N20 电机 |
| 电源与充电 | 9 | 降压 / 升压模块、锂电池充电与保护 |
| 通信模块 | 7 | NRF24L01+、蓝牙串口、RS485、WiFi 等 |
| 人机交互 | 7 | OLED、蜂鸣器、按键、摇杆等 |
| 连接与线材 | 6 | 面包板、杜邦线、XH / PH / MX 接插件 |
| 存储 | 1 | MicroSD SPI 模块 |
| 机械结构 | 1 | M3 铜柱等结构件 |

## 数据可信度

零件库里的数据分三个层次，页面上会明确标出：

- **尺寸可信（surveyed / cad）**：尺寸和孔位来自机械尺寸图或厂商 CAD / STEP，可作结构设计参考；紧配结构仍建议拿实物或卡尺复核。
- **近似（approximate）**：只给出板框或外形的大致范围，适合排版示意，不能直接拿去开紧配孔。
- **待核 / 未收录**：没有把握的引脚或参数不会编造，页面上会提示按实物丝印或官方手册复核。

另外：

- 实物照片多为第三方商品图，存在本站本地，版权未确认；如权利人认为不合适，欢迎提 issue 联系处理。
- 价格是经验参考区间，不是实时售价。
- 不同批次的模块可能存在丝印或布局差异，正式接线、打板前请以手头实物和官方资料为准。

## 本地运行

需要 Node.js 18+：

```bash
npm install
npm run dev
```

构建静态产物并本地预览：

```bash
npm run build
npm run serve   # http://127.0.0.1:8765
```

站点基于 **Vue 3 + Vite + Three.js**，构建时预渲染为静态 HTML，部署在 GitHub Pages；推送 `main` 分支后由 GitHub Actions 自动构建发布。

## 参与贡献

- 发现参数、引脚或尺寸错误：直接提 [Issue](https://github.com/qdsang/parts-library/issues)，最好附上手册截图或实物照片。
- 想补充零件或修正数据：数据源在 `parts/<分类>/<零件>/part.yaml`，欢迎提交 Pull Request。
- 新增零件后请运行 `npm run validate` 和 `npm run check`，确保数据与页面渲染一致。

<div align="center">

如果这个零件库对你有帮助，欢迎点个 Star 支持一下。

</div>
