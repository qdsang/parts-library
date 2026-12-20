# ESP32-S3 Super Mini

22.5 × 18mm 的 ESP32-S3 小板，USB-C 供电，2×7 排针。

比拇指盖大一点，塞得进 3D 打印件内部，是我做小玩意时的默认主控。

## 什么时候用它

| 场景 | 选它 | 说明 |
|---|---|---|
| 要 WiFi + 蓝牙，还要塞进小壳子 | ✅ | 同价位没有更小的双模板 |
| 要跑摄像头 / 音频 / 神经网络 | ✅ | 有 2MB PSRAM，C3 没有 |
| 只做简单开关控制，成本敏感 | ❌ | 用 ESP32-C3 Super Mini，便宜一半 |
| 需要大量 IO（>15 个） | ❌ | 只引出 14 个焊盘，不够 |
| 需要稳定跑舵机 + 大电流负载 | ⚠️ | 板载 LDO 顶不住，必须外供 5V |

**和 C3 版的区别**：S3 双核 + 有 PSRAM + 原生 USB，C3 单核 RISC-V + 无 PSRAM + 更便宜。做纯传感器上报选 C3，做图像/音频/多任务选 S3。

## 接线须知（三条硬规则）

**1. IO 只有 3.3V，不能接 5V 信号**

ESP32-S3 的 IO 不耐 5V。接 HC-SR04 的 Echo、接 5V 继电器的状态脚、接老式 5V 传感器，都必须分压或用电平转换。分压用两个电阻就行：信号线串 1kΩ，再对地接 2kΩ，得到 5V × 2/3 ≈ 3.3V。

**2. 别从 3V3 脚取大电流**

3V3 是板载 LDO 的输出，芯片自己就要吃掉几十毫安，WiFi 发射瞬间还有 300mA+ 的尖峰。给 WS2812 灯带（每颗全白 60mA）或舵机供电，必须另接 5V 电源，并且**共地**。

**3. WS2812 在 GPIO48，别乱用**

板载那颗 RGB LED 占着 GPIO48。要用就调 `neopixelWrite(48, r, g, b)`，不用就当它不存在，别把 GPIO48 分配给别人。

## 板载资源

- **WS2812 RGB LED** —— GPIO48，单颗，5V 供电但 3.3V 数据能驱动
- **红色电源灯** —— 直连 3.3V，不受程序控制，不能当状态灯用
- **BOOT 键** —— 拉低 GPIO0，进下载模式（USB 烧录失败时按住它再点 RESET）
- **RESET 键** —— 接 EN 脚

## 已知的坑

**这块板没有原厂。** 至少五家在白牌销售外观相同的板子，丝印顺序、板载 LED 数量、天线匹配都可能不同。网上流传的引脚图经常互相矛盾，有人拿 LOLIN S3 Mini Pro 的定义套到这块板上。

**具体冲突**（详见 `part.yaml` 的 `conflicts` 段）：

- UART：Arduino core 的 variant 定义是 TX=GPIO21 / RX=GPIO20，而芯片手册上 UART0 固定在 GPIO43/44。两个都对，取决于你用不用 Arduino 框架。
- I2C：S3 的 I2C 可以映射到任意 GPIO，所以"固定 I2C 脚"这个说法本身不成立。常见接法是 8/9，但换个库就变了。
- 引脚数：有资料写 38 pin，那是把两侧半孔全算进去；实际能插排针的是 2×7 = 14 个。

**所以这份数据的 `status` 是 `draft`。** 引脚编号标了 `confidence: low`，需要拿实物对一遍丝印才能升到 `verified`。

## 数据可信度

| 字段 | 来源 | 状态 |
|---|---|---|
| 芯片规格（Flash/PSRAM/SRAM） | Espressif 官方 | 可信 |
| UART0 = 43/44 | 芯片手册 | 可信（芯片级） |
| WS2812 = GPIO48 | 多份第三方资料一致 | 较可信 |
| 排针 2×7 = 14 焊盘 | 实物照片 | 可信（几何） |
| GPIO 编号 ↔ 焊盘位置 | 推测 | **待实测** |

## 相关

- 芯片手册：[ESP32-S3 Datasheet](https://www.espressif.com/sites/default/files/documentation/esp32-s3_datasheet_en.pdf)
- 引脚参考：[espboards.dev](https://www.espboards.dev/esp32/esp32-s3-super-mini/)
