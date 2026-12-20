# ESP32-S3 Super Mini — AI 上下文

> 本文件面向 LLM/Agent，是 `part.yaml` 的压缩转录版。给人看请读 `readme.md`。

## 一句话

ESP32-S3FH4R2 核心板，22.5×18×6mm，USB-C，2×7 排针（14 焊盘），3.3V 逻辑。

## 硬约束（违反会烧件）

1. `logic_voltage = 3.3`，`five_v_tolerant = false`。任何 5V 信号必须分压/电平转换。
2. 3V3 脚输出能力有限（LDO），峰值负载 >300mA 必须外部供电并共地。
3. GPIO48 被板载 WS2812 占用，GPIO0 被 BOOT 键占用（上电拉低会进下载模式）。

## 可用 IO

引出 14 焊盘：`5V, GND, 3V3, GPIO1..GPIO11`。
可用数字 IO：GPIO1-GPIO11（11 个）。
可用 ADC：GPIO1-GPIO10（ADC1）；ADC2 在 WiFi 启用时不可用。
无 ADC：GPIO11。
Strapping 脚：GPIO0、GPIO3、GPIO45、GPIO46（上电状态影响启动模式）。

## 总线

- **I2C**：无固定脚，任意 GPIO 可映射。常见约定 SDA=8, SCL=9。需外接上拉（模块多自带）。
- **SPI**：无固定脚，任意 GPIO 可映射。
- **UART0**：芯片固定 TX=43, RX=44。Arduino variant 可能重映射为 TX=21, RX=20。
- **USB**：GPIO19/20 为原生 USB，未引出。

## 供电

- 输入：5V（USB-C），板载 LDO 转 3.3V
- 空载约 40mA，WiFi 发射峰值约 350mA
- 3V3 脚可对外供电，但余量小

## 板载

- WS2812 RGB LED @ GPIO48
- 红色电源指示灯（不可控）
- BOOT 键 @ GPIO0
- RESET 键 @ EN

## 尺寸

22.5 × 18.0 × 6.0 mm，2.6g。焊 2.54 排针后总高约 11mm。无安装孔。

## 数据可信度

- 高：芯片规格、UART0 脚位、排针数量与间距、外形尺寸
- 中：WS2812 引脚、LDO 电流能力
- **低：GPIO 编号与物理焊盘的对应关系** —— 未经实物核对，多家白牌板丝印不同

## 选型对照

| 需求 | 结论 |
|---|---|
| 最小体积 + WiFi/BLE + PSRAM | 选它 |
| 只要 WiFi，成本优先 | 换 ESP32-C3 Super Mini |
| IO 需求 >11 | 换 ESP32-S3-DevKitC-1 |
| 需要稳定大电流 | 必须外供 5V，不可依赖板载 LDO |

## 常见错误

1. 把 5V 传感器输出直连 GPIO → 烧脚或读数异常
2. 从 3V3 给 WS2812 灯带供电 → 电压跌落、芯片复位
3. 用 GPIO48 做其他用途 → 板载 LED 乱闪
4. 用 LOLIN S3 Mini Pro 的引脚定义套这块板 → I2C 完全不通
