# 机械数据遗留待办（先把这一轮停在这，之后再继续）

生成时间：2026-12-16　台账：`data/mech-audit.md`（脚本 `scripts/mech-audit.mjs`）

现状：75 件 · 已核 20 · 待核 46（孔位是折算的）· 缺安装孔 8 · 缺脚孔 1。

## 一、只差一个数就能补齐（量一次即可）

| 零件 | 缺什么 | 需要的数据 | 拿到后改哪里 |
| --- | --- | --- | --- |
| `power-buck-lm2596` | 四角 Ø3 孔坐标（照片上后缘两孔被蓝色接线端子挡住） | 长向孔距、宽向孔距各一个数 | `parts/power/buck-lm2596/part.yaml` → `mount_holes`，`pos_source: measured` |
| `driver-mosfet-module-d4184` | 右侧上下两个 Ø3 孔坐标（孔存在，照片可见） | 两孔中心距 + 距右沿 | `parts/driver/mosfet-module-d4184/part.yaml` → `mount_holes` |
| `motor-sg90-servo` | 两侧耳朵 Ø2 孔 | 孔距（业界常见 27.5 左右，未实测不填） | `parts/motor/sg90-servo/part.yaml` |
| `motor-n20-6v-100rpm` | 前端面两个 M3 螺纹孔 | 孔距 + 距端面 | `parts/motor/n20-6v-100rpm/part.yaml` |
| `motor-tt-motor-1-48` | 减速箱两侧耳朵 Ø2.2 孔 | 孔距 | `parts/motor/tt-motor-1-48/part.yaml` |

## 二、需要图纸/清晰实物照才能动（目前都没依据）

| 零件 | 卡在哪 |
| --- | --- |
| `mcu-esp32-p4-function-ev` | 板框是 CAD 级（88×74 多边形来自官方 DXF），但 J1 的 2×20 排针孔与四角 4 个 M3 铜柱孔坐标还没从 DXF 里提出来 |
| `comm-max485-module` | 唯一照片是斜视、孔被排针遮挡，看不全 |
| `mcu-wt32-eth01` | 无照片，只有卖家尺寸 |
| `hmi-max7219-8x8-matrix` | 唯一照片 200×200，屏占满板面，四角孔无法量；当前 `unmeasured`（曾误填四角 Ø3，已撤回） |

## 三、面上一大片：46 件「待核」

这些不是没有孔，是孔位来自折算（`derived`）：按 2.54 节距排的排针孔、按照片像素折的安装孔。
按「3D 能直接用于工装」的标准，`derived` 不能上线。要升级只有两条路：

1. 拿到厂商 DXF/STEP（已用过：S3/C3/S2 SuperMini、WEMOS、P4、XIAO 系列）→ 直接提孔位，`grade: cad`。
2. 拿卡尺量实物，在 `scripts/holes.mjs` 里灌数，`pos_source: measured`。

没有第三条路。不要再用「四角对称、距边 2.0」这类模板推数（DRV8833 / A4988 / TB6612 / CH340 已经因此错了一轮）。

## 四、下一轮建议动作

1. 先做 P4：重下 `esp32-p4-function-ev-board-v1.4-dimensions.dxf`，解析其中的排针孔与铜柱孔，一次把「缺脚孔 1」清零。
2. 剩下 4 件等实物数据，不猜。
3. 46 件按「有 DXF 的优先」分批，每批做完更新台账，别一次性铺开。
