import { ref, readonly } from 'vue'

/**
 * 主题切换。
 *
 * 只做一件事：把 data-theme 写到 <html> 上，颜色全交给 CSS 变量。
 * 默认跟随系统偏好，用户手动切过之后以 localStorage 为准。
 */
const KEY = 'parts-library-theme'
const theme = ref('dark')

function apply(t) {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.theme = t
}

function readSaved() {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : null
  } catch {
    // 隐私模式下 localStorage 会抛异常，退回跟随系统
    return null
  }
}

/** 在 main.js 里挂载前调用，避免首屏闪一下再变色 */
export function initTheme() {
  const saved = readSaved()
  const sys =
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: light)').matches
      ? 'light'
      : 'dark'
  theme.value = saved ?? sys
  apply(theme.value)
}

export function useTheme() {
  function toggle() {
    theme.value = theme.value === 'dark' ? 'light' : 'dark'
    apply(theme.value)
    try {
      localStorage.setItem(KEY, theme.value)
    } catch {
      /* 存不了就算了，本次会话仍然生效 */
    }
  }
  return { theme: readonly(theme), toggle }
}
