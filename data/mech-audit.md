# 机械数据台账（尺寸 / 安装孔 / 脚孔）

生成：`node scripts/mech-audit.mjs`，最后一次 2026-12-20。

共 75 件：已核 44 · 待核 24 · 缺安装孔 7 · 缺脚孔 0。

判定口径：脚孔来源必须是 `drawing`（图纸直标），或整件 grade 是 `surveyed`/`cad`；安装孔要求每个孔的 `pos_source` 都是 `drawing` 或 `cad`。`derived` = 按 2.54 节距、孔距或照片像素折算出来的，不能用于工装。

「没有排针孔」必须由 `pin_holes_source: not_applicable` 明示（连接器、电机、蜂鸣器、LED、铜柱这类本来就不用排针装）；留空的仍算「缺脚孔」。

「无安装孔」必须由 `mount_holes_source: confirmed_none` 明示（图纸或实物确认这块板本来就没孔）；写 `none` 或留空的算「缺安装孔」，是没采集，不是没有。

脚孔这一栏里，15 件是端子/引线/插接件（本来就没有排针孔，已由 `pin_holes_source: not_applicable` 写明）；其余按 2.54 节距折算的都在「待核」里，没有图纸就升不到「已核」。

| 状态 | 分类 | 零件 | 尺寸 mm | 脚孔 | 脚孔来源 | 安装孔 | 孔位来源 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 缺安装孔 | comm | comm-max485-module | 44×14×6 | 2×4@2.54 | derived | — | — |
| 缺安装孔 | driver | driver-mosfet-module-d4184 | 34×17×12 | 1×3@2.54 | derived | — | — |
| 缺安装孔 | hmi | hmi-max7219-8x8-matrix | 32×32×13 | 1×5@2.54 | — | — | — |
| 缺安装孔 | motor | motor-n20-6v-100rpm | 26×12×10 | 无（端子/引线） | n/a | — | — |
| 缺安装孔 | motor | motor-sg90-servo | 23×12.2×29 | 无（端子/引线） | n/a | — | — |
| 缺安装孔 | motor | motor-tt-motor-1-48 | 70×19×22.4 | 无（端子/引线） | n/a | — | — |
| 缺安装孔 | power | power-buck-lm2596 | 43×21×14 | 无（端子/引线） | n/a | — | — |
| 待核 | comm | comm-ch340-usb-ttl | 24.2×16.3×6 | 1×6@2.54 | derived | — | — |
| 待核 | comm | comm-esp-01s | 24.8×14.3×3 | 2×4@2.54 | derived | — | — |
| 待核 | comm | comm-jdy-31-bluetooth | 37.4×15.7×3 | 1×6@2.54 | derived | — | — |
| 待核 | comm | comm-nrf24l01-plus | 29×15×7 | 2×4@2.54 | derived | — | — |
| 待核 | comm | comm-rf433-superhet-rx | 32.8×8.4×6 | 1×4@2.54 | derived | — | — |
| 待核 | comm | comm-txs0108e-level-shifter | 26×16×3.5 | 2×10@2.54 | derived | 2 | derived/derived |
| 待核 | driver | driver-a4988-module | 20.3×15.2×5 | 2×8@2.54 | derived | — | — |
| 待核 | driver | driver-drv8833-module | 18.4×16×4 | 2×6@2.54 | derived | — | — |
| 待核 | driver | driver-l298n | 43×43×27 | 无 | — | 4 | derived/derived/derived/derived |
| 待核 | driver | driver-l298n-mini | 24.7×21×5 | 2×4@2.54 | derived | 4 | derived/derived/derived/derived |
| 待核 | driver | driver-pca9685-servo-driver | 62.5×25.4×12 | 1×6@2.54 | derived | 4 | derived/derived/derived/derived |
| 待核 | driver | driver-relay-module-1ch-5v | 50×26×19 | 1×3@2.54 | derived | 4 | derived/derived/derived/derived |
| 待核 | driver | driver-tb6612fng-module | 26×20×5 | 2×8@2.54 | derived | — | — |
| 待核 | hmi | hmi-buzzer-active-module | 32×13×12 | 1×3@2.54 | derived | 1 | derived |
| 待核 | hmi | input-joystick-ps2 | 34×26×35 | 1×5@2.54 | — | 4 | derived/derived/derived/derived |
| 待核 | hmi | input-keypad-4x4-membrane | 76.9×76.9×3 | 1×8@1 | — | — | — |
| 待核 | hmi | hmi-oled-ssd1306-i2c | 27×27×4 | 1×4@2.54 | derived | 4 | derived/derived/derived/derived |
| 待核 | memory | memory-microsd-spi | 42×24×5 | 1×6@2.54 | derived | 2 | derived/derived |
| 待核 | power | power-boost-xl3608 | 24×13×4 | 无 | — | 4 | derived/derived/derived/derived |
| 待核 | power | power-buck-5v5a-sync | 63×27×10 | 无 | — | 4 | derived/derived/derived/derived |
| 待核 | power | power-buck-xl1509 | 22.3×16.8×7 | 无 | — | 4 | derived/derived/derived/derived |
| 待核 | power | power-pd-decoy-trigger | 30×20×4 | 无 | — | 4 | derived/derived/derived/derived |
| 待核 | power | power-s08-buck-boost | 18×14×6 | 无 | — | 4 | derived/derived/derived/derived |
| 待核 | power | power-tp4056-module | 26×17×4 | 2×3@2.54 | derived | 4 | derived/derived/derived/derived |
| 已核 | connector | connector-breadboard-400 | 85×55×8.5 | 无（端子/引线） | n/a | — | — |
| 已核 | connector | connector-dupont-wire-21cm | 210×2.54×2.54 | 无（端子/引线） | n/a | — | — |
| 已核 | connector | connector-mx125-4p | 19.5×6.5×4 | 无（端子/引线） | n/a | — | — |
| 已核 | connector | connector-ph20-2p | 20×7.4×4.8 | 无（端子/引线） | n/a | — | — |
| 已核 | connector | connector-sm254-2p | 41.5×6×5 | 无（端子/引线） | n/a | — | — |
| 已核 | connector | connector-xh254-4p | 22.5×12×7.2 | 无（端子/引线） | n/a | — | — |
| 已核 | hmi | hmi-buzzer-passive-12mm | 12×12×9.5 | 无（端子/引线） | n/a | — | — |
| 已核 | hmi | hmi-led-5mm-red | 5×5×8.6 | 无（端子/引线） | n/a | — | — |
| 已核 | mcu | mcu-esp32-c3-devkitm-1 | 38.91×25.4×4.7 | 2×15@2.54 | drawing | — | — |
| 已核 | mcu | mcu-esp32-c3-supermini | 22.52×18×5 | 2×8@2.54 | drawing | — | — |
| 已核 | mcu | mcu-esp32-c6-devkitc-1 | 51.8×25.4×4.96 | 2×16@2.54 | drawing | — | — |
| 已核 | mcu | mcu-esp32-cam | 40.5×27×10.2 | 2×8@2.54 | drawing | — | — |
| 已核 | mcu | mcu-esp32-devkit-v1 | 51.31×28.17×5 | 2×15@2.54 | — | 4 | drawing/drawing/drawing/drawing |
| 已核 | mcu | mcu-esp32-h2-devkitm-1 | 48.26×25.4×4.96 | 2×15@2.54 | — | — | — |
| 已核 | mcu | mcu-esp32-p4-function-ev | 88×74×15.1 | 2×20@2.54 | drawing | 4 | drawing/drawing/drawing/drawing |
| 已核 | mcu | mcu-esp32-s2-mini | 34.3×25.4×5 | 2×8@2.54 | drawing | 2 | drawing/drawing |
| 已核 | mcu | mcu-esp32-s3-devkitc-1 | 62.74×25.4×4.74 | 2×22@2.54 | [object Object] | — | — |
| 已核 | mcu | mcu-esp32-s3-super-mini | 23.5×18×6 | 2×9@2.54 | drawing | — | — |
| 已核 | mcu | mcu-rp2040-pico | 51×21×3.5 | 2×20@2.54 | — | 4 | cad/cad/cad/cad |
| 已核 | mcu | mcu-wt32-eth01 | 54.88×25.32×15 | 2×13@2.54 | drawing | 2 | drawing/drawing |
| 已核 | mcu | mcu-xiao-esp32c3 | 21×17.5×3.5 | 2×7@2.54 | — | — | — |
| 已核 | mcu | mcu-xiao-esp32s3 | 21×17.5×3.5 | 2×7@2.54 | — | — | — |
| 已核 | mechanical | mechanical-m3-standoff-10mm | 5.5×5.5×10 | 无（端子/引线） | n/a | — | — |
| 已核 | power | power-boost-mt3608 | 37.3×17.3×14 | 无（端子/引线） | n/a | — | — |
| 已核 | power | power-mini560-buck | 29×18×5.4 | 无（端子/引线） | n/a | — | — |
| 已核 | sensor | sensor-aht20-bmp280 | 15×15×2.6 | 1×4@2.54 | photo | 2 | photo/photo |
| 已核 | sensor | sensor-bh1750 | 18.5×13.5×4 | 1×5@2.54 | photo | 2 | photo/photo |
| 已核 | sensor | sensor-dht11-module | 28×12×8 | 1×3@2.54 | photo | 1 | photo |
| 已核 | sensor | sensor-ds18b20-module | 23.4×20.7×11 | 1×3@2.54 | photo | 2 | photo/photo |
| 已核 | sensor | sensor-flame-ky026 | 32×14×12 | 1×4@2.54 | photo | 3 | photo/photo/photo |
| 已核 | sensor | sensor-hall-ky003 | 18.8×15×8 | 1×3@2.54 | photo | 2 | photo/photo |
| 已核 | sensor | sensor-hc-sr04 | 45×20×15 | 1×4@2.54 | photo | 4 | photo/photo/photo/photo |
| 已核 | sensor | sensor-hc-sr501 | 32×24×25 | 1×3@2.54 | photo | 4 | photo/photo/photo/photo |
| 已核 | sensor | sensor-hx711-loadcell | 33.5×20.4×4 | 2×4@2.54 | photo | 4 | photo/photo/photo/photo |
| 已核 | sensor | sensor-ir-obstacle-fc51 | 32×14×10 | 1×3@2.54 | photo | 1 | photo |
| 已核 | sensor | sensor-ir-receiver-hx1838 | 19×15.3×11 | 1×3@2.54 | photo | 2 | photo/photo |
| 已核 | sensor | sensor-ldr-lm393 | 31×14×9 | 1×3@2.54 | photo | 1 | photo |
| 已核 | sensor | sensor-mpu6050 | 21×16×4 | 1×8@2.54 | photo | 2 | photo/photo |
| 已核 | sensor | sensor-mq2-gas | 32×20×22 | 1×4@2.54 | photo | 4 | photo/photo/photo/photo |
| 已核 | sensor | sensor-rain-mh-rd | 31×14.2×9 | 1×4@2.54 | photo | 1 | photo |
| 已核 | sensor | sensor-rtc-ds1302 | 43.3×22.9×12 | 1×5@2.54 | photo | 4 | photo/photo/photo/photo |
| 已核 | sensor | sensor-soil-moisture-lm393 | 32×14×8 | 1×4@2.54 | photo | 1 | photo |
| 已核 | sensor | sensor-ttp223-touch | 15×11×2.8 | 1×3@2.54 | photo | — | — |
| 已核 | sensor | sensor-vl53l0x-tof | 25×10.6×3.2 | 1×6@2.54 | photo | 2 | photo/photo |
