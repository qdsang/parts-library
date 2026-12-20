#!/usr/bin/env node
/**
 * 极简 GLB 写出器：把 [{name,pos,nor,idx,color,metallic,roughness}] 打包成 .glb。
 *
 * 单独抽出来是为了让两条产线共用：
 *   1. build-assets.mjs —— 声明式几何 / 手工模型拼出来的部件
 *   2. import-step.mjs  —— 厂商 STEP 三角化后直接搬进来的部件
 */
export function buildGlb(meshes) {
  const chunks = []
  const bufferViews = []
  const accessors = []
  const materials = []
  const primitives = []
  let byteOffset = 0

  function pushView(buf, target) {
    const pad = (4 - (byteOffset % 4)) % 4
    if (pad) {
      chunks.push(Buffer.alloc(pad))
      byteOffset += pad
    }
    bufferViews.push({ buffer: 0, byteOffset, byteLength: buf.length, target })
    chunks.push(buf)
    byteOffset += buf.length
    return bufferViews.length - 1
  }

  meshes.forEach((m) => {
    const posBuf = Buffer.alloc(m.pos.length * 4)
    m.pos.forEach((v, k) => posBuf.writeFloatLE(v, k * 4))
    const norBuf = Buffer.alloc(m.nor.length * 4)
    m.nor.forEach((v, k) => norBuf.writeFloatLE(v, k * 4))
    const idxBuf = Buffer.alloc(m.idx.length * 2)
    m.idx.forEach((v, k) => idxBuf.writeUInt16LE(v, k * 2))

    const vp = pushView(posBuf, 34962)
    const vn = pushView(norBuf, 34962)
    const vi = pushView(idxBuf, 34963)

    // 包围盒从顶点算，不从声明值算——形状写错了能立刻暴露
    const min = [Infinity, Infinity, Infinity]
    const max = [-Infinity, -Infinity, -Infinity]
    for (let k = 0; k < m.pos.length; k += 3) {
      for (let j = 0; j < 3; j++) {
        min[j] = Math.min(min[j], m.pos[k + j])
        max[j] = Math.max(max[j], m.pos[k + j])
      }
    }

    accessors.push({
      bufferView: vp,
      componentType: 5126,
      count: m.pos.length / 3,
      type: 'VEC3',
      min,
      max,
    })
    const ap = accessors.length - 1
    accessors.push({ bufferView: vn, componentType: 5126, count: m.nor.length / 3, type: 'VEC3' })
    const an = accessors.length - 1
    accessors.push({ bufferView: vi, componentType: 5123, count: m.idx.length, type: 'SCALAR' })
    const ai = accessors.length - 1

    materials.push({
      name: m.name,
      pbrMetallicRoughness: {
        baseColorFactor: [...m.color, 1.0],
        metallicFactor: m.metallic,
        roughnessFactor: m.roughness,
      },
      doubleSided: true,
    })

    primitives.push({
      attributes: { POSITION: ap, NORMAL: an },
      indices: ai,
      material: materials.length - 1,
      name: m.name,
    })
  })

  const bin = Buffer.concat(chunks)
  const binPadded = bin.length % 4 ? Buffer.concat([bin, Buffer.alloc(4 - (bin.length % 4))]) : bin

  const gltf = {
    asset: { version: '2.0', generator: 'parts-library/build-assets' },
    scene: 0,
    scenes: [{ nodes: meshes.map((_, i) => i) }],
    // 每个部件单独一个节点：前端要按名字藏/显（比如排针属于焊件）
    nodes: meshes.map((m, i) => ({ mesh: i, name: m.name })),
    meshes: meshes.map((_, i) => ({ primitives: [primitives[i]] })),
    materials,
    buffers: [{ byteLength: binPadded.length }],
    bufferViews,
    accessors,
  }

  let jsonBuf = Buffer.from(JSON.stringify(gltf), 'utf8')
  while (jsonBuf.length % 4) jsonBuf = Buffer.concat([jsonBuf, Buffer.from(' ')])

  const total = 12 + 8 + jsonBuf.length + 8 + binPadded.length
  const header = Buffer.alloc(12)
  header.writeUInt32LE(0x46546c67, 0)
  header.writeUInt32LE(2, 4)
  header.writeUInt32LE(total, 8)

  const jsonHeader = Buffer.alloc(8)
  jsonHeader.writeUInt32LE(jsonBuf.length, 0)
  jsonHeader.writeUInt32LE(0x4e4f534a, 4)

  const binHeader = Buffer.alloc(8)
  binHeader.writeUInt32LE(binPadded.length, 0)
  binHeader.writeUInt32LE(0x004e4942, 4)

  return Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binPadded])
}
