/**
 * 草图 3D 卡片底图：用一份离屏 WebGL 把零件的 GLB 渲染成透明 PNG dataURL。
 *
 * 不预生成图片：GLB 更新后缩略图自动跟着变，仓库也不用再背 79 张图。
 * 同一时间只渲染一件（渲染本身是同步的），尺寸固定 4:3，结果按零件缓存。
 */
const W = 480
const H = 360

let enginePromise = null
let queue = Promise.resolve()

async function getEngine() {
  if (!enginePromise) {
    enginePromise = (async () => {
      const THREE = await import('three')
      const [{ GLTFLoader }, { RoomEnvironment }] = await Promise.all([
        import('three/addons/loaders/GLTFLoader.js'),
        import('three/addons/environments/RoomEnvironment.js'),
      ])
      const canvas = document.createElement('canvas')
      const renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: true,
        preserveDrawingBuffer: true,
      })
      renderer.setPixelRatio(1)
      renderer.setSize(W, H, false)
      renderer.setClearColor(0x000000, 0)
      renderer.outputColorSpace = THREE.SRGBColorSpace
      renderer.toneMapping = THREE.LinearToneMapping
      renderer.toneMappingExposure = 1.02

      const scene = new THREE.Scene()
      // 与详情页 ModelViewer 同一套光照口径：颜色一致，不会换个地方就发灰/发粉
      const pmrem = new THREE.PMREMGenerator(renderer)
      scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture
      scene.add(new THREE.HemisphereLight(0xffffff, 0x9a9a9a, 0.9))
      const key = new THREE.DirectionalLight(0xffffff, 2.1)
      key.position.set(60, 90, 70)
      scene.add(key)
      const fill = new THREE.DirectionalLight(0xffffff, 0.75)
      fill.position.set(-70, 40, -50)
      scene.add(fill)
      const rim = new THREE.DirectionalLight(0xffffff, 0.95)
      rim.position.set(-40, 55, 85)
      scene.add(rim)
      const bounce = new THREE.DirectionalLight(0xffffff, 0.5)
      bounce.position.set(10, -80, 30)
      scene.add(bounce)

      const camera = new THREE.PerspectiveCamera(32, W / H, 0.1, 4000)
      return { THREE, GLTFLoader, renderer, scene, camera }
    })()
  }
  return enginePromise
}

function disposeObject(obj) {
  obj.traverse?.((o) => {
    if (!o.isMesh) return
    o.geometry?.dispose?.()
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    for (const m of mats) {
      if (!m) continue
      for (const v of Object.values(m)) if (v?.isTexture) v.dispose?.()
      m.dispose?.()
    }
  })
}

async function renderNow(url) {
  const eng = await getEngine()
  const { THREE, GLTFLoader, renderer, scene, camera } = eng
  const gltf = await new GLTFLoader().loadAsync(url)
  const root = gltf.scene
  root.traverse((o) => {
    if (!o.isMesh) return
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    for (const m of mats) if (m) m.envMapIntensity = (m.metalness ?? 0) > 0.35 ? 0.55 : 0.35
  })
  scene.add(root)

  // 居中后按最大外形算取景，保证不同尺寸的零件在卡片里占比接近
  root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(root)
  const center = box.getCenter(new THREE.Vector3())
  root.position.sub(center)
  root.updateMatrixWorld(true)
  // 接近俯视、略带等轴倾角：既看得出 3D 厚度，板面与引脚排布又不至于歪得太厉害
  const viewDir = new THREE.Vector3(0.36, 0.86, 0.4).normalize()
  const up = new THREE.Vector3(0, 1, 0)
  const xAxis = new THREE.Vector3().crossVectors(up, viewDir).normalize()
  const yAxis = new THREE.Vector3().crossVectors(viewDir, xAxis).normalize()
  const fov = (camera.fov * Math.PI) / 180
  const tanV = Math.tan(fov / 2)
  const margin = 1.08

  // 按 8 个角在相机里的投影算最小距离，不同长宽高的零件都能占到卡片的大部分空间
  let dist = 1
  const corner = new THREE.Vector3()
  for (const x of [box.min.x, box.max.x])
    for (const y of [box.min.y, box.max.y])
      for (const z of [box.min.z, box.max.z]) {
        corner.set(x, y, z).sub(center)
        const depth = corner.dot(viewDir)
        const needV = (Math.abs(corner.dot(yAxis)) * margin) / tanV + depth
        const needH = (Math.abs(corner.dot(xAxis)) * margin) / (tanV * camera.aspect) + depth
        dist = Math.max(dist, needV, needH)
      }

  camera.up.copy(up)
  camera.position.copy(viewDir).multiplyScalar(dist)
  camera.near = Math.max(dist / 200, 0.01)
  camera.far = dist * 20
  camera.lookAt(0, 0, 0)
  camera.updateProjectionMatrix()

  renderer.clear()
  renderer.render(scene, camera)
  const dataUrl = renderer.domElement.toDataURL('image/png')

  scene.remove(root)
  disposeObject(root)
  return dataUrl
}

/** 排队渲染，避免多张卡片同时切 3D 时争用 WebGL；返回 PNG dataURL */
export function renderPart3d(url) {
  if (!url) return Promise.resolve('')
  const job = queue.then(() => {
    return renderNow(url)
  })
  queue = job.catch(() => {})
  return job
}
