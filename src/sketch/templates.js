/**
 * 示例工程。
 *
 * 每个示例是"能照着接起来的最小完整项目"：零件、位置、每一根线都在这里，
 * 载入后可以直接改。
 *
 * 线的写法：[起点零件, 起点引脚序号, 终点零件, 终点引脚序号, 终点是第几件, 起点是第几件, 控制柄]
 *   - 引脚序号就是 pinmap 里的实际顺序（和引脚图一致）：dual 排版先 a 组（左），后 b 组（右）
 *   - 同一零件放了多件时（两路循迹探头），用第 5/6 个数指定是第几件，默认第一件
 *   - 控制柄 [c1dx, c1dy, c2dx, c2dy] 是相对两端点的偏移，不填就按端点法线自动伸出去。
 *     手写这几个数是为了让同名电源的多根线像束线一样散开，不叠成一坨。
 *
 * 引脚序号不是随手写的：它取决于 pinmap.json 的 layout.type。
 * 改了 pinmap 就要回来对一遍，否则线会接到隔壁脚上。
 */

export const TEMPLATES = [
  {
    id: 'tank',
    name: '坦克 · 履带底盘',
    note:
      'ESP32-CAM 两路电机 + 云台舵机 + 姿态传感器。OUT1/2 接左履带、OUT3/4 接右履带；DRV8833 的 VINT 接 2 节 18650 正极、GND 与主控共地（图上不画电池）。舵机堵转电流大，实测时单独 5V 供电、共地更稳；IO0 是启动模式脚，接舵机信号后上电前别被拉低。',
    view: { x: 40, y: 10, k: 0.7 },
    parts: [
      { dir: 'mcu/esp32-cam', x: 560, y: 60 },
      { dir: 'driver/drv8833-module', x: 160, y: 380 },
      { dir: 'sensor/mpu6050', x: 760, y: 420 },
      { dir: 'motor/sg90-servo', x: 760, y: 640 },
    ],
    wires: [
      // ESP32-CAM 左列：0 5V / 1 GND / 2 IO12 / 3 IO13 / 4 IO15 / 5 IO14 / 6 IO2 / 7 IO4
      // 右列：8 3V3 / 9 IO16 / 10 IO0 / 11 GND / 12 3.3V/5V / 13 U0R / 14 U0T / 15 GND
      // DRV8833 左列：0 IN1 / 1 IN2 / 2 VCC / 3 GND / 4 IN3 / 5 IN4；右列：6 OUT1 / 7 OUT2 / 8 OUT3 / 9 OUT4 / 10 VINT / 11 SLP
      // 电源两根从上方绕进 VCC/GND，避免和 IN1/IN2 的线打结
      ['mcu/esp32-cam', 0, 'driver/drv8833-module', 2, 0, 0, [-120, 120, -50, -130]], // 5V → VCC 逻辑电源
      ['mcu/esp32-cam', 1, 'driver/drv8833-module', 3, 0, 0, [-150, 140, -60, -140]], // GND 共地
      ['mcu/esp32-cam', 2, 'driver/drv8833-module', 0, 0, 0, [-90, 100, -90, -45]], // IO12 → IN1
      ['mcu/esp32-cam', 3, 'driver/drv8833-module', 1, 0, 0, [-90, 100, -90, -45]], // IO13 → IN2
      ['mcu/esp32-cam', 4, 'driver/drv8833-module', 4, 0, 0, [-90, 100, -90, -45]], // IO15 → IN3
      ['mcu/esp32-cam', 5, 'driver/drv8833-module', 5, 0, 0, [-90, 100, -90, -45]], // IO14 → IN4
      ['mcu/esp32-cam', 12, 'driver/drv8833-module', 11, 0, 0, [90, 160, 90, -55]], // 3.3V/5V 输出 → SLP 拉高
      ['mcu/esp32-cam', 8, 'sensor/mpu6050', 0, 0, 0, [60, 200, -50, 90]], // 3V3 → VCC
      ['mcu/esp32-cam', 11, 'sensor/mpu6050', 1, 0, 0, [70, 200, -20, 90]], // GND
      ['mcu/esp32-cam', 6, 'sensor/mpu6050', 2, 0, 0, [-40, 240, -40, 90]], // IO2 → SCL
      ['mcu/esp32-cam', 7, 'sensor/mpu6050', 3, 0, 0, [-70, 250, -10, 90]], // IO4 → SDA
      ['mcu/esp32-cam', 0, 'motor/sg90-servo', 1, 0, 0, [-40, 320, 80, 170]], // 5V → 舵机红
      ['mcu/esp32-cam', 1, 'motor/sg90-servo', 0, 0, 0, [-170, 360, -10, 170]], // GND → 舵机棕
      ['mcu/esp32-cam', 10, 'motor/sg90-servo', 2, 0, 0, [40, 380, 90, 160]], // IO0 → 舵机橙（信号）
    ],
  },
  {
    id: 'env-screen',
    name: '环境屏 · 温湿度 + OLED',
    note:
      'ESP32-C3 SuperMini 读 DHT11，再把温湿度写到 0.96" OLED 上。I2C 用 IO5/IO6，屏地址一般 0x3C；DHT11 模块自带 10k 上拉，DATA 不用另加电阻。',
    view: { x: 60, y: 20, k: 0.85 },
    parts: [
      { dir: 'mcu/esp32-c3-supermini', x: 520, y: 80 },
      { dir: 'sensor/dht11-module', x: 790, y: 120 },
      { dir: 'hmi/oled-ssd1306-i2c', x: 790, y: 340 },
    ],
    wires: [
      // C3 左列：0 5V / 1 GND / 2 3V3 / 3 IO4 / 4 IO3 / 5 IO2 / 6 IO1 / 7 IO0
      // 右列：8 IO5 / 9 IO6 / 10 IO7 / 11 IO8 / 12 IO9 / 13 IO10 / 14 IO20 / 15 IO21
      ['mcu/esp32-c3-supermini', 2, 'sensor/dht11-module', 0, 0, 0, [80, -40, 0, 80]], // 3V3 → VCC
      ['mcu/esp32-c3-supermini', 1, 'sensor/dht11-module', 2, 0, 0, [80, -50, 0, 90]], // GND
      ['mcu/esp32-c3-supermini', 3, 'sensor/dht11-module', 1, 0, 0, [90, 20, 0, 80]], // IO4 → DATA
      ['mcu/esp32-c3-supermini', 2, 'hmi/oled-ssd1306-i2c', 1, 0, 0, [60, 200, -40, 100]], // 3V3 → VCC
      ['mcu/esp32-c3-supermini', 1, 'hmi/oled-ssd1306-i2c', 0, 0, 0, [40, 220, -60, 100]], // GND
      ['mcu/esp32-c3-supermini', 8, 'hmi/oled-ssd1306-i2c', 2, 0, 0, [70, 220, -20, 100]], // IO5 → SCL
      ['mcu/esp32-c3-supermini', 9, 'hmi/oled-ssd1306-i2c', 3, 0, 0, [90, 220, -10, 100]], // IO6 → SDA
    ],
  },
  {
    id: 'line-car',
    name: '循迹小车 · TB6612',
    note:
      'ESP32-C3 SuperMini + TB6612 + 两路红外循迹。AO1/AO2 接左轮、BO1/BO2 接右轮，VM 接电池正极（图上不画电池）；STBY 和 VCC 都要拉 3V3 才工作。探头两个旋钮分别调左右灵敏度，离地 1–2cm。',
    view: { x: 40, y: 10, k: 0.72 },
    parts: [
      { dir: 'mcu/esp32-c3-supermini', x: 470, y: 60 },
      { dir: 'driver/tb6612fng-module', x: 940, y: 300 },
      { dir: 'sensor/ir-obstacle-fc51', x: 470, y: 400 },
      { dir: 'sensor/ir-obstacle-fc51', x: 470, y: 560 },
    ],
    wires: [
      // TB6612 左列：0 PWMA / 1 AIN2 / 2 AIN1 / 3 STBY / 4 BIN1 / 5 BIN2 / 6 PWMB / 7 GND
      // 右列：8 VM / 9 VCC / 10 GND / 11 AO1 / 12 AO2 / 13 BO2 / 14 BO1 / 15 GND
      ['mcu/esp32-c3-supermini', 2, 'driver/tb6612fng-module', 3, 0, 0, [-60, 200, -60, -70]], // 3V3 → STBY
      ['mcu/esp32-c3-supermini', 2, 'driver/tb6612fng-module', 9, 0, 0, [-90, 300, 150, 50]], // 3V3 → VCC（绕到板子下方，不横穿）
      ['mcu/esp32-c3-supermini', 1, 'driver/tb6612fng-module', 7, 0, 0, [-100, 220, -100, -70]], // GND
      ['mcu/esp32-c3-supermini', 8, 'driver/tb6612fng-module', 0, 0, 0, [60, 60, -60, -40]], // IO5 → PWMA
      ['mcu/esp32-c3-supermini', 9, 'driver/tb6612fng-module', 2, 0, 0, [70, 70, -70, -40]], // IO6 → AIN1
      ['mcu/esp32-c3-supermini', 10, 'driver/tb6612fng-module', 1, 0, 0, [80, 70, -80, -40]], // IO7 → AIN2
      ['mcu/esp32-c3-supermini', 13, 'driver/tb6612fng-module', 6, 0, 0, [90, 90, -90, -40]], // IO10 → PWMB
      ['mcu/esp32-c3-supermini', 14, 'driver/tb6612fng-module', 4, 0, 0, [100, 90, -100, -40]], // IO20 → BIN1
      ['mcu/esp32-c3-supermini', 15, 'driver/tb6612fng-module', 5, 0, 0, [110, 100, -110, -40]], // IO21 → BIN2
      ['mcu/esp32-c3-supermini', 0, 'sensor/ir-obstacle-fc51', 0, 0, 0, [-70, 120, 60, 60]], // 5V → 左探头 VCC
      ['mcu/esp32-c3-supermini', 1, 'sensor/ir-obstacle-fc51', 1, 0, 0, [-110, 140, 40, 60]], // GND → 左探头
      ['mcu/esp32-c3-supermini', 4, 'sensor/ir-obstacle-fc51', 2, 0, 0, [-40, 120, 80, 50]], // IO3 → 左探头 OUT
      ['mcu/esp32-c3-supermini', 0, 'sensor/ir-obstacle-fc51', 0, 1, 0, [-90, 220, 60, 60]], // 5V → 右探头 VCC
      ['mcu/esp32-c3-supermini', 1, 'sensor/ir-obstacle-fc51', 1, 1, 0, [-130, 240, 40, 60]], // GND → 右探头
      ['mcu/esp32-c3-supermini', 5, 'sensor/ir-obstacle-fc51', 2, 1, 0, [-60, 200, 80, 50]], // IO2 → 右探头 OUT
    ],
  },
]
