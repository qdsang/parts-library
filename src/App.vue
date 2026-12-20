<script setup>
import { computed } from 'vue'
import { RouterLink, RouterView, useRoute } from 'vue-router'
import { site } from './data/site.js'
import { useTheme } from './data/theme.js'

// 主题文案与图标交给 CSS 按 html[data-theme] 切换，
// 保证预渲染 HTML 和水合时 DOM 一致（用户存了浅色主题也不会 water-out）
const { toggle } = useTheme()
const route = useRoute()
/** 草图页和核查台要整页铺开，和详情页的 1280 栏宽不一样 */
const wide = computed(() => route.name === 'sketch' || route.name === 'review')
</script>

<template>
  <div class="wrap" :class="{ full: wide }">
    <!-- 顶栏：站级操作，和具体零件无关 -->
    <div class="topbar">
      <RouterLink to="/" class="brand">
        <span class="logo">◧</span>
        <span class="brand-name">{{ site.name }}</span>
        <span class="brand-sub">{{ site.nameEn }}</span>
      </RouterLink>

      <div class="topbar-right">
        <RouterLink to="/" class="ghost-btn nav-home">全部零件</RouterLink>
        <RouterLink to="/sketch" class="ghost-btn nav-home">连线草图</RouterLink>
        <RouterLink to="/review" class="ghost-btn nav-home">资料核查</RouterLink>
        <RouterLink to="/ai" class="ghost-btn nav-home">给 AI 用</RouterLink>
        <a
          v-if="site.repo"
          class="ghost-btn"
          :href="site.repo + '/issues/new'"
          target="_blank"
          rel="noopener"
          >反馈问题</a
        >
        <button v-else class="ghost-btn" disabled :title="site.issueHint">反馈问题</button>
        <button class="theme-btn" title="切换浅色 / 深色主题" @click="toggle">
          <span class="ic th-dark">☀</span>
          <span class="ic th-light">☾</span>
          <span class="th-dark">浅色</span>
          <span class="th-light">深色</span>
        </button>
      </div>
    </div>

    <RouterView />

    <div v-if="!wide" class="foot">
      零件一直在加，价格和参数看到不对的地方，点下面的反馈告诉我就改<br />
      <RouterLink to="/" class="linkish">零件索引</RouterLink>
      <template v-if="site.repo">
        　·　<a :href="site.repo" target="_blank" rel="noopener" class="linkish">源码</a>
        　·　<a :href="site.repo + '/issues'" target="_blank" rel="noopener" class="linkish">问题反馈</a>
      </template>
    </div>
  </div>
</template>
