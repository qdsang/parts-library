/**
 * 自动接线方案生成器（纯计算，不碰 DOM）。
 *
 * 规则来源只有两样：
 *   1. 模块 pinmap 里的引脚名称 / functions / sub（VCC、GND、SCL、SDA…）
 *   2. 主控 pinmap 顶层的 interfaces（板级候选脚，例如 { i2c: { scl, sda } }）
 *
 * 生成的是"候选方案"，由用户确认后才写入 wires。拿不准的脚不硬连：
 * 电源输入输出模块、可选/使能脚、5V 模拟输出等会跳过并给出说明。
 */

const norm = (s) => String(s ?? '').trim().toUpperCase()

const nameOf = (pin) => String(pin?.silkscreen ?? pin?.id ?? '').trim()
const fnsOf = (pin) => pin?.functions ?? []
const hasFn = (pin, f) => fnsOf(pin).includes(f)
const subOf = (pin) => String(pin?.sub ?? '')

/** 模块电源脚：只认逻辑供电脚；VINT/VM/VMOT/V+ 这类外部电源或输出端不自动接 */
const POWER_INCLUDE = /^(VCC|VDD|VDDIO|VIN|3V3|3\.3V|5V|\+5V|DC\+|红|\+|-)$/i
const POWER_EXCLUDE =
  /^(VINT|VM|VMOT|VSYS|VBUS|V\+|VO\+|VO-|VOUT|OUT\+?|IN\+|E\+|E-|B\+|B-|2A|2B|1A|1B|AO\d?|BO\d?|A\d?|B\d?)$/i

/** 这些名字通常是使能、模式、中断、地址等可选脚，不自动拉线 */
const OPTIONAL_PIN =
  /^(XDA|XCL|AD0|ADDR|INT|IRQ|GPIO1|XSHUT|SLP|STBY|OE|DE|RE|CH_PD|STATE|EN|ENABLE|MS1|MS2|MS3|SLEEP|DTR|CE|GPIO0|GPIO2|FLT|FAULT)$/i

/** 主控上不适合拿来做普通 GPIO 的脚 */
const CTRL_SKIP_NAME = /^(EN|RST|RESET|RUN|CFG|NC|LINK|TX|RX|TX0|RX0|TXD|RXD|U0T|U0R|D\+|D-)$/i
const CTRL_SKIP_FN = new Set(['reset', 'strap', 'strapping', 'nc', 'usb', 'xtal32k', 'rgb'])

const RAIL_LABEL = { '3V3': '3.3V', '5V': '5V' }

function pinLabel(pin) {
  return String(pin?.silkscreen ?? pin?.id ?? '?')
}

function moduleLabel(part, inst, dupCount, dupIndex) {
  return dupCount > 1 ? `${part.name ?? part.id} #${dupIndex + 1}` : part.name ?? part.id
}

/** 由模块电源脚的名称 / 说明判定该接 3.3V 还是 5V */
export function pickRail(pin) {
  const n = norm(nameOf(pin))
  const s = norm(subOf(pin))
  const t = `${n} ${s}`
  // 宽压模块优先 3.3V（逻辑电平更一致）
  if (/3\.3\s*[-–—~至]\s*5|2\.\d+\s*[-–—~至]\s*5|3\s*[-–—~至]\s*5|2\.5\s*[-–—~至]\s*5\.5|2\.7\s*[-–—~至]\s*5\.5|2\.8\s*[-–—~至]\s*5/.test(t))
    return '3V3'
  if (/3\.3\s*V?\s*\/\s*5V|5V\s*或\s*3\.3V|3\.3\s*V?\s*或\s*5V/.test(t)) return '3V3'
  // 明确要求 5V，或范围下界在 3.6V 以上
  if (/(^|[^0-9.])5V([^0-9.]|$)|4\.5|3\.6\s*[-–—~至]\s*6|5\s*[-–—~至]\s*6|5\s*[-–—~至]\s*20/.test(t)) return '5V'
  if (/3V3|3\.3V/.test(t)) return '3V3'
  return '3V3'
}

/** 返回模块引脚的角色分类；拿不准的归为 optional 并说明 */
export function classifyModulePin(pin) {
  const n = norm(nameOf(pin))
  const s = norm(subOf(pin))
  const fn = fnsOf(pin)

  if (hasFn(pin, 'ground')) return { role: 'ground' }
  if (hasFn(pin, 'power')) {
    if (POWER_EXCLUDE.test(n) || !POWER_INCLUDE.test(n)) return { role: 'power_ext', note: '外部供电/输出端，不直接接主控' }
    return { role: 'power', rail: pickRail(pin) }
  }
  if (hasFn(pin, 'i2c') || hasFn(pin, 'i2c-candidate')) {
    if (/XDA|XCL/.test(n) || /从机/.test(s)) return { role: 'optional', note: 'I2C 从机扩展脚，默认不接' }
    if (/SCL/.test(n) || /时钟/.test(s)) return { role: 'i2c_scl' }
    if (/SDA/.test(n) || /数据/.test(s)) return { role: 'i2c_sda' }
    return { role: 'optional', note: '未识别的 I2C 脚' }
  }
  if (hasFn(pin, 'uart')) {
    // 模块 TXD/RO 是输出（接主控 RX）；RXD/DI 是输入（接主控 TX）。
    // 先看名称，避免 "RXD 接目标 TXD" 这种说明文字把方向判反。
    if (/^(TXD?|TX0?|RO)$/.test(n) || /接目标\s*RXD/.test(s)) return { role: 'uart_tx' }
    if (/^(RXD?|RX0?|DI)$/.test(n) || /接目标\s*TXD/.test(s)) return { role: 'uart_rx' }
    if (n === 'U0T') return { role: 'uart_tx' }
    if (n === 'U0R') return { role: 'uart_rx' }
    return { role: 'optional', note: '未识别的串口脚' }
  }
  if (hasFn(pin, 'spi')) {
    if (/CSN?|NSS|SS$/.test(n)) return { role: 'spi_cs' }
    if (/SCK|SCLK|CLK/.test(n)) return { role: 'spi_sck' }
    if (/MOSI|DIN|SDI/.test(n)) return { role: 'spi_mosi' }
    if (/MISO|DOUT|SDO/.test(n)) return { role: 'spi_miso' }
    return { role: 'optional', note: '未识别的 SPI 脚' }
  }
  if (OPTIONAL_PIN.test(n)) return { role: 'optional', note: '使能/中断/地址等可选脚，默认不接' }
  if (fn.includes('reset')) return { role: 'optional', note: '复位脚，默认不接' }
  if (hasFn(pin, 'analog') && !hasFn(pin, 'digital') && !hasFn(pin, 'pwm')) {
    return { role: 'analog' }
  }
  if (hasFn(pin, 'pwm')) return { role: 'pwm' }
  if (hasFn(pin, 'digital') || hasFn(pin, 'interrupt') || hasFn(pin, 'analog')) {
    return { role: 'gpio' }
  }
  return { role: 'optional', note: '无可用功能标签' }
}

/** 主控 pinmap.interfaces 解析成索引；缺失的角色退回 pin functions 里能明确命名的脚 */
function resolveControllerBuses(ctrlPins, ctrlPart) {
  const raw = ctrlPart?.pinmap?.interfaces ?? {}
  const buses = { i2c: {}, uart: {}, spi: {} }

  const findRef = (ref) => {
    if (ref == null) return -1
    const target = String(ref).trim().toLowerCase()
    return ctrlPins.findIndex(({ pin }) => {
      const id = String(pin?.id ?? '').trim().toLowerCase()
      const silk = String(pin?.silkscreen ?? '').trim().toLowerCase()
      return id === target || silk === target
    })
  }

  for (const bus of ['i2c', 'uart', 'spi']) {
    const spec = raw[bus]
    if (!spec || typeof spec !== 'object') continue
    for (const [role, ref] of Object.entries(spec)) {
      const idx = findRef(ref)
      if (idx >= 0) buses[bus][role] = idx
    }
  }

  // 兼容没写 interfaces 的旧数据：只认 sub/名字里明确写了 SCL/SDA、TX/RX、SCK/MOSI/MISO/CS 的脚
  if (buses.i2c.scl == null || buses.i2c.sda == null) {
    for (let i = 0; i < ctrlPins.length; i++) {
      const pin = ctrlPins[i].pin
      if (!hasFn(pin, 'i2c')) continue
      const n = norm(nameOf(pin))
      const s = norm(subOf(pin))
      if (buses.i2c.scl == null && (/SCL/.test(n) || /默认\s*SCL/.test(s))) buses.i2c.scl = i
      if (buses.i2c.sda == null && (/SDA/.test(n) || /默认\s*SDA/.test(s))) buses.i2c.sda = i
    }
  }
  if (buses.uart.tx == null || buses.uart.rx == null) {
    for (let i = 0; i < ctrlPins.length; i++) {
      const pin = ctrlPins[i].pin
      if (!hasFn(pin, 'uart')) continue
      const n = norm(nameOf(pin))
      const s = norm(subOf(pin))
      if (buses.uart.tx == null && (/^TX|TXD|默认\s*TX/.test(n) || /默认\s*TX/.test(s))) buses.uart.tx = i
      if (buses.uart.rx == null && (/^RX|RXD|默认\s*RX/.test(n) || /默认\s*RX/.test(s))) buses.uart.rx = i
    }
  }
  if (buses.spi.sck == null || buses.spi.mosi == null || buses.spi.miso == null) {
    for (let i = 0; i < ctrlPins.length; i++) {
      const pin = ctrlPins[i].pin
      if (!hasFn(pin, 'spi')) continue
      const n = norm(nameOf(pin))
      if (buses.spi.sck == null && /SCK|SCLK|CLK/.test(n)) buses.spi.sck = i
      if (buses.spi.mosi == null && /MOSI/.test(n)) buses.spi.mosi = i
      if (buses.spi.miso == null && /MISO/.test(n)) buses.spi.miso = i
      if (buses.spi.cs == null && /^CS/.test(n)) buses.spi.cs = i
    }
  }
  return buses
}

function ctrlPinUsableForGpio(pin) {
  if (!pin) return false
  const fn = fnsOf(pin)
  if (!fn.some((f) => f === 'digital' || f === 'pwm' || f === 'analog' || f === 'interrupt')) return false
  if (fn.some((f) => CTRL_SKIP_FN.has(f))) return false
  if (fn.includes('uart') || fn.includes('i2c') || fn.includes('i2c-candidate') || fn.includes('spi')) return false
  if (CTRL_SKIP_NAME.test(norm(nameOf(pin)))) return false
  return true
}

/**
 * 生成接线方案。
 *
 * @param {object} opts
 * @param {Array} opts.instances        [{ uid, dir }]
 * @param {object} opts.partsByDir      dir → part（含 pinmap）
 * @param {(inst:object)=>Array} opts.pinsOf  返回当前卡片布局的引脚数组（元素含 pin）
 * @param {Array} opts.wires            已有连线（from/to 用 uid + 引脚下标）
 * @returns {{proposals:Array, warnings:string[], skipped:Array}}
 */
export function planWiring({ instances = [], partsByDir = {}, pinsOf, wires = [] }) {
  const proposals = []
  const warnings = []
  const skipped = []
  const empty = { proposals, warnings, skipped }

  const pinsByUid = new Map()
  const getPins = (inst) => {
    if (!pinsByUid.has(inst.uid)) {
      let list = []
      try {
        list = pinsOf?.(inst) ?? []
      } catch {
        list = []
      }
      pinsByUid.set(inst.uid, Array.isArray(list) ? list : [])
    }
    return pinsByUid.get(inst.uid)
  }

  const mcuInsts = instances.filter((it) => partsByDir[it.dir]?.category === 'mcu')
  if (!mcuInsts.length) {
    warnings.push('需要先放入一块主控板（MCU 开发板），才能按主控引脚生成接线方案。')
    return empty
  }
  const mcu = mcuInsts[0]
  const mcuPart = partsByDir[mcu.dir]
  const mcuPins = getPins(mcu)
  if (!mcuPins.length) {
    warnings.push(`主控「${mcuPart.name}」没有 pinmap 或引脚为空，无法生成接线方案。`)
    return empty
  }
  if (mcuInsts.length > 1) {
    warnings.push(`检测到 ${mcuInsts.length} 块主控板，当前只把「${mcuPart.name}」当作主控，其余主控未自动接线。`)
  }

  const buses = resolveControllerBuses(mcuPins, mcuPart)
  const reservedBusPins = new Set()
  for (const bus of ['i2c', 'uart', 'spi']) {
    for (const idx of Object.values(buses[bus])) if (idx != null) reservedBusPins.add(idx)
  }

  const owner = new Map() // 主控引脚下标 → kind
  const wired = new Map() // uid → Set(引脚下标)
  const markWired = (uid, idx) => {
    if (!wired.has(uid)) wired.set(uid, new Set())
    wired.get(uid).add(idx)
  }
  const isWired = (uid, idx) => !!wired.get(uid)?.has(idx)

  for (const w of wires) {
    if (!w?.from || !w?.to) continue
    markWired(w.from.uid, w.from.pin)
    markWired(w.to.uid, w.to.pin)
    const pairs = [
      [w.from, w.to],
      [w.to, w.from],
    ]
    for (const [a, b] of pairs) {
      if (a.uid !== mcu.uid) continue
      const ctrlPin = mcuPins[a.pin]?.pin
      const otherPin = pinsByUid.get(b.uid)?.[b.pin]?.pin
      let kind = 'gpio'
      if (otherPin && (hasFn(otherPin, 'power') || hasFn(otherPin, 'ground'))) kind = 'rail'
      else if (otherPin && (hasFn(otherPin, 'i2c') || hasFn(otherPin, 'i2c-candidate'))) kind = 'i2c'
      else if (otherPin && hasFn(otherPin, 'spi')) kind = 'spi_bus'
      else if (ctrlPin && (hasFn(ctrlPin, 'power') || hasFn(ctrlPin, 'ground'))) kind = 'rail'
      if (!owner.has(a.pin)) owner.set(a.pin, kind)
    }
  }

  const acquire = (idx, kind) => {
    if (idx == null || !mcuPins[idx]) return false
    const cur = owner.get(idx)
    if (cur === undefined) {
      owner.set(idx, kind)
      return true
    }
    if (kind === 'i2c' && cur === 'i2c') return true
    if (kind === 'rail' && cur === 'rail') return true
    if (kind === 'spi_bus' && cur === 'spi_bus') return true
    return false
  }

  const findRailPin = (rail) => {
    const candidates = []
    for (let i = 0; i < mcuPins.length; i++) {
      const pin = mcuPins[i].pin
      if (!hasFn(pin, 'power')) continue
      const n = norm(nameOf(pin))
      const s = norm(subOf(pin))
      // 使能脚（3V3_EN / RUN）和纯输入/不建议取电的脚不能当电源输出用
      if (/EN$/.test(n) || /使能/.test(s)) continue
      if (/不建议/.test(s)) continue
      if (/进|输入|主供电/.test(s) && !/出/.test(s)) continue
      if (rail === '3V3') {
        // 3.3V/5V 共脚（跳线选择）电压不确定，不自动拿来供 3.3V
        if (/3V3|3\.3V/.test(n) && !/5V/.test(n)) candidates.push({ idx: i, score: 0 })
      } else {
        if (/^(5V|\+5V|VBUS|VB)$/i.test(n)) candidates.push({ idx: i, score: 0 })
        else if (/^VIN$/i.test(n)) candidates.push({ idx: i, score: 2 })
        else if (/VCC/i.test(n)) candidates.push({ idx: i, score: 3 })
      }
    }
    candidates.sort((a, b) => a.score - b.score || a.idx - b.idx)
    return candidates.length ? candidates[0].idx : null
  }

  const allocateGpio = (kind) => {
    const needAnalog = kind === 'analog'
    const preferPwm = kind === 'pwm'
    const candidates = []
    for (let i = 0; i < mcuPins.length; i++) {
      const pin = mcuPins[i].pin
      if (!ctrlPinUsableForGpio(pin)) continue
      if (reservedBusPins.has(i)) continue
      if (owner.has(i)) continue
      const fn = fnsOf(pin)
      if (needAnalog && !fn.includes('analog')) continue
      if (preferPwm && !fn.includes('pwm') && !fn.includes('digital')) continue
      let score = i
      if (preferPwm) score += fn.includes('pwm') ? -1000 : 0
      if (needAnalog) score += fn.includes('analog') ? -1000 : 0
      if (fn.includes('analog') && !needAnalog) score += 20 // 普通 GPIO 尽量把 ADC 脚留给模拟信号
      if (fn.includes('touch')) score += 5
      candidates.push({ idx: i, score })
    }
    candidates.sort((a, b) => a.score - b.score)
    return candidates.length ? candidates[0].idx : null
  }

  const addProposal = (kind, modInst, modPart, modEntry, modIdx, ctrlIdx, note, modName) => {
    if (isWired(modInst.uid, modIdx)) return false
    const ctrlEntry = mcuPins[ctrlIdx]
    if (!ctrlEntry) return false
    const key = `${modInst.uid}:${modIdx}->${mcu.uid}:${ctrlIdx}`
    if (proposals.some((p) => p.key === key)) return false
    proposals.push({
      key,
      kind,
      from: { uid: modInst.uid, pin: modIdx, label: `${modName} · ${pinLabel(modEntry.pin)}` },
      to: { uid: mcu.uid, pin: ctrlIdx, label: `${mcuPart.name} · ${pinLabel(ctrlEntry.pin)}` },
      note: note ?? '',
    })
    return true
  }

  const dirCounts = new Map()
  for (const it of instances) dirCounts.set(it.dir, (dirCounts.get(it.dir) ?? 0) + 1)
  const dirSeen = new Map()

  const modules = instances.filter((it) => it.uid !== mcu.uid)
  for (const modInst of modules) {
    const modPart = partsByDir[modInst.dir]
    if (!modPart) continue
    const seenNo = dirSeen.get(modInst.dir) ?? 0
    dirSeen.set(modInst.dir, seenNo + 1)
    const modName = moduleLabel(modPart, modInst, dirCounts.get(modInst.dir) ?? 1, seenNo)
    const modPins = getPins(modInst)
    if (!modPins.length) {
      skipped.push({ module: modName, pins: [], reason: '没有引脚定义，未自动接线' })
      continue
    }
    if (modPart.category === 'power') {
      warnings.push(`「${modName}」是电源模块，输入/输出电压需要人工确认，未自动接线。`)
      continue
    }

    const rows = modPins.map((entry, idx) => {
      const cls = classifyModulePin(entry.pin)
      return { idx, pin: entry.pin, name: pinLabel(entry.pin), cls }
    })
    const optNotes = []
    const requiredGpio = rows.filter((r) => ['gpio', 'pwm', 'analog'].includes(r.cls.role) && !isWired(modInst.uid, r.idx))

    // 引脚太多（电平转换/扩展板）不做全自动，避免一把拉走十几个 GPIO
    if (requiredGpio.length > 8) {
      warnings.push(`「${modName}」有 ${requiredGpio.length} 个通用信号脚，数量较多，请手动规划。`)
      continue
    }

    let supplyRail = null

    // 1) 逻辑电源
    const powerRow = rows.find((r) => r.cls.role === 'power')
    if (powerRow) {
      supplyRail = powerRow.cls.rail
      if (isWired(modInst.uid, powerRow.idx)) {
        // 已经手工/模板接过，不重复提，也不拿主控缺电源脚来报警
      } else {
        const ctrlIdx = findRailPin(supplyRail)
        if (ctrlIdx == null) {
          warnings.push(`主控上没有找到 ${RAIL_LABEL[supplyRail]} 电源脚，未连接「${modName}」的 ${powerRow.name}。`)
        } else if (acquire(ctrlIdx, 'rail')) {
          const ptxt = `${nameOf(powerRow.pin)} ${subOf(powerRow.pin)}`
          const flex = /3\.3\s*V?\s*\/\s*5V|5V\s*或\s*3\.3V|3\.3\s*[-–—~至]\s*5|2\.\d+\s*[-–—~至]\s*5|3\s*[-–—~至]\s*5|2\.5\s*[-–—~至]\s*5\.5|2\.7\s*[-–—~至]\s*5\.5|2\.8\s*[-–—~至]\s*5/i.test(ptxt)
          const note = flex
            ? `模块支持宽压，优先接 ${RAIL_LABEL[supplyRail]}`
            : `按模块标注接 ${RAIL_LABEL[supplyRail]}`
          addProposal('power', modInst, modPart, powerRow, powerRow.idx, ctrlIdx, note, modName)
          if (supplyRail === '5V' && /^VIN$/i.test(nameOf(mcuPins[ctrlIdx].pin))) {
            warnings.push(`主控「${mcuPart.name}」没有独立 5V 输出脚，暂用 VIN 接 5V，请确认该脚实际电压。`)
          }
        } else {
          warnings.push(`主控 ${RAIL_LABEL[supplyRail]} 电源脚已被占用，未连接「${modName}」。`)
        }
      }
    }
    for (const r of rows.filter((x) => x.cls.role === 'power_ext')) {
      optNotes.push(`${r.name}（${r.cls.note}）`)
    }

    // 2) 地
    const gndRow = rows.find((r) => r.cls.role === 'ground')
    if (gndRow && !isWired(modInst.uid, gndRow.idx)) {
      let gIdx = null
      for (let i = 0; i < mcuPins.length; i++) {
        if (hasFn(mcuPins[i].pin, 'ground')) {
          gIdx = i
          break
        }
      }
      if (gIdx != null && acquire(gIdx, 'rail')) {
        addProposal('ground', modInst, modPart, gndRow, gndRow.idx, gIdx, '共地', modName)
      } else if (gIdx == null) {
        warnings.push(`主控上没有找到 GND 脚，未连接「${modName}」。`)
      }
    }

    // 3) I2C
    const i2cRows = rows.filter((r) => r.cls.role === 'i2c_scl' || r.cls.role === 'i2c_sda')
    if (i2cRows.length) {
      for (const r of i2cRows) {
        if (isWired(modInst.uid, r.idx)) continue
        const role = r.cls.role === 'i2c_scl' ? 'scl' : 'sda'
        const ctrlIdx = buses.i2c[role]
        if (ctrlIdx == null) {
          warnings.push(`主控「${mcuPart.name}」未配置 I2C ${role.toUpperCase()} 候选脚，跳过「${modName}」的 ${r.name}。`)
          continue
        }
        if (!acquire(ctrlIdx, 'i2c')) {
          warnings.push(`主控的 I2C ${role.toUpperCase()} 脚已有其他用途，跳过「${modName}」的 ${r.name}。`)
          continue
        }
        addProposal('i2c', modInst, modPart, r, r.idx, ctrlIdx, 'I2C 总线，可与其他 I2C 设备共用', modName)
      }
    }

    // 4) UART：模块 TX → 主控 RX，模块 RX → 主控 TX
    const uartRows = rows.filter((r) => r.cls.role === 'uart_tx' || r.cls.role === 'uart_rx')
    if (uartRows.length) {
      for (const r of uartRows) {
        if (isWired(modInst.uid, r.idx)) continue
        const isModTx = r.cls.role === 'uart_tx'
        const ctrlRole = isModTx ? 'rx' : 'tx'
        const ctrlIdx = buses.uart[ctrlRole]
        if (ctrlIdx == null) {
          warnings.push(`主控「${mcuPart.name}」未配置 UART ${ctrlRole.toUpperCase()} 候选脚，跳过「${modName}」的 ${r.name}。`)
          continue
        }
        if (!acquire(ctrlIdx, 'uart')) {
          warnings.push(`主控的 UART ${ctrlRole.toUpperCase()} 脚已有其他用途，跳过「${modName}」的 ${r.name}。`)
          continue
        }
        addProposal(
          'uart',
          modInst,
          modPart,
          r,
          r.idx,
          ctrlIdx,
          isModTx ? '串口交叉：模块 TX → 主控 RX' : '串口交叉：模块 RX → 主控 TX',
          modName
        )
      }
    }

    // 5) SPI
    const spiRows = rows.filter((r) => /^spi_/.test(r.cls.role))
    if (spiRows.length) {
      for (const r of spiRows) {
        if (isWired(modInst.uid, r.idx)) continue
        const role = r.cls.role.replace('spi_', '') // sck / miso / mosi / cs
        let ctrlIdx = buses.spi[role]
        if (role === 'cs') {
          // 片选每个设备独立：优先 interfaces 的 cs，其次找空闲 GPIO
          if (ctrlIdx == null || owner.has(ctrlIdx)) {
            const free = allocateGpio('gpio')
            ctrlIdx = free
          }
          if (ctrlIdx != null) owner.set(ctrlIdx, 'spi_cs')
        } else {
          if (ctrlIdx == null) {
            warnings.push(`主控「${mcuPart.name}」未配置 SPI ${role.toUpperCase()} 候选脚，跳过「${modName}」的 ${r.name}。`)
            continue
          }
          if (!acquire(ctrlIdx, 'spi_bus')) {
            warnings.push(`主控的 SPI ${role.toUpperCase()} 脚已有其他用途，跳过「${modName}」的 ${r.name}。`)
            continue
          }
        }
        if (ctrlIdx == null) {
          warnings.push(`主控没有空闲 GPIO 可给「${modName}」做 SPI 片选。`)
          continue
        }
        const label = { sck: 'SCK', miso: 'MISO', mosi: 'MOSI', cs: 'CS' }[role] ?? role.toUpperCase()
        addProposal('spi', modInst, modPart, r, r.idx, ctrlIdx, `SPI ${label}`, modName)
      }
    }

    // 6) 普通数字 / PWM / 模拟信号
    for (const r of rows) {
      if (!['gpio', 'pwm', 'analog'].includes(r.cls.role)) continue
      if (isWired(modInst.uid, r.idx)) continue
      const signalKind = r.cls.role === 'pwm' && hasFn(r.pin, 'pwm') ? 'pwm' : r.cls.role === 'analog' ? 'analog' : 'gpio'
      const ctrlIdx = allocateGpio(signalKind)
      if (ctrlIdx == null) {
        warnings.push(`主控可用引脚不足，未连接「${modName}」的 ${r.name}。`)
        continue
      }
      owner.set(ctrlIdx, signalKind)
      const note =
        signalKind === 'analog' ? '模拟输入（ADC）' : signalKind === 'pwm' ? 'PWM / 数字输出' : '普通 GPIO'
      addProposal(signalKind === 'gpio' ? 'gpio' : signalKind, modInst, modPart, r, r.idx, ctrlIdx, note, modName)
    }

    // 5V 信号电平提醒（只在该模块确实有 5V 输出/0–5V 模拟输出时提示）
    if (supplyRail === '5V' && findRailPin('3V3') != null) {
      const risky = rows.filter((r) => {
        if (isWired(modInst.uid, r.idx)) return false
        if (['power', 'ground', 'power_ext'].includes(r.cls.role)) return false
        const t = `${nameOf(r.pin)} ${subOf(r.pin)}`
        return /5V\s*输出|0\s*[–—~-]\s*5V|5V\s*电平/i.test(t)
      })
      if (risky.length) {
        warnings.push(
          `「${modName}」的 ${risky.map((r) => r.name).join('、')} 为 5V 输出/电平，接到 3.3V 主控前请确认是否需要分压或电平转换。`
        )
      }
    }

    // 可选脚 / 未识别脚，折叠为一行说明
    for (const r of rows) {
      if (r.cls.role === 'optional' && !isWired(modInst.uid, r.idx)) optNotes.push(`${r.name}（${r.cls.note}）`)
    }
    if (optNotes.length) skipped.push({ module: modName, pins: [], reason: `未自动连接：${optNotes.join('、')}` })
  }

  return { proposals, warnings, skipped }
}

export function kindLabel(kind) {
  return (
    { power: '电源', ground: '地', i2c: 'I2C', uart: 'UART', spi: 'SPI', gpio: 'GPIO', pwm: 'PWM', analog: 'ADC' }[kind] ??
    kind
  )
}
