<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { RouterView, RouterLink, useRoute } from 'vue-router'
import { useBreadcrumbStore } from '@/stores/breadcrumb'
import { formatBreadcrumbCategoryName } from '@/utils/breadcrumb'
import { fetchDemoMode } from '@/utils/demo-mode'

const route = useRoute()
const breadcrumbStore = useBreadcrumbStore()
const isDemoMode = ref(false)

onMounted(async () => {
  isDemoMode.value = await fetchDemoMode()
})

const showBreadcrumb = computed(() => route.name === 'problem-detail')

const contentClass = computed(() => {
  // Split-pane pages (like problem-detail) should manage their own scroll areas.
  // Other pages keep a single scroll container here.
  return showBreadcrumb.value ? 'overflow-hidden p-0' : 'overflow-y-auto p-4'
})

const categoryLabel = computed(() => {
  const rawName = breadcrumbStore.categoryName ?? ''
  if (!rawName.trim()) return '分类'
  return formatBreadcrumbCategoryName(rawName, 2, 2)
})

const categoryClickable = computed(() => {
  return Boolean(breadcrumbStore.categoryId && breadcrumbStore.categoryName && breadcrumbStore.categoryName.trim())
})

const homeTo = computed(() => ({ name: 'category-list' }))
const categoryTo = computed(() => ({
  name: 'problem-detail',
  query: {
    category: breadcrumbStore.categoryId ?? undefined,
    categoryName: breadcrumbStore.categoryName ?? undefined,
  },
}))
</script>

<template>
  <!-- 最外层容器：处理 PC 端适配 -->
  <!-- 去除了md:, 配置这个是说，只有宽度>=md 时生效 -->
  <!-- md:mx-auto: 在 PC 端居中 -->
  <!-- md:my-4: 在 PC 端上下留白 -->
  <!-- md:shadow-2xl: 在 PC 端添加阴影，增加立体感 -->
  <!-- md:rounded-xl: 在 PC 端添加圆角 -->
  <!-- 高度在 .app-shell：手机 100%（父级 #app 为 100dvh）；md 含 iPad，先 100vh 再 100dvh，减去 my-4 -->
  <!-- overflow-hidden: 防止圆角溢出 -->
  <div
    class="app-shell bg-gray-50 w-full md:max-w-[1280px] md:mx-auto md:my-4 shadow-2xl rounded-xl overflow-hidden flex flex-col relative border-x border-gray-100"
  >

    <!-- 顶部导航栏 (Header) -->
    <header v-if="route.name !== 'settings'" class="bg-white border-b border-gray-200 sticky top-0 z-10">
      <div class="h-12 flex items-center justify-center px-4 relative">
        <h1 class="text-lg font-bold text-gray-800">面试题库</h1>
        <span
          v-if="isDemoMode"
          data-testid="demo-mode-badge"
          class="absolute right-4 inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-700 border border-amber-200"
        >
          离线 Demo 模式（Mock AI 响应）
        </span>
      </div>

      <div v-if="showBreadcrumb" class="h-8 border-t border-gray-100 flex items-center justify-center px-4">
        <nav aria-label="Breadcrumb" class="w-full overflow-hidden">
          <ul class="flex items-center justify-center gap-1 text-xs text-gray-500 overflow-hidden list-none bread-padding-none">
            <li class="shrink-0">
              <RouterLink
                :to="homeTo"
                class="rounded px-1 text-blue-500 hover:bg-blue-100 hover:text-blue-600 active:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-300"
              >
                首页
              </RouterLink>
            </li>

            <li aria-hidden="true" class="shrink-0">
              <span class="text-gray-300">></span>
            </li>

            <li class="min-w-0">
              <RouterLink
                v-if="categoryClickable"
                :to="categoryTo"
                class="block rounded px-1 text-blue-500 hover:bg-blue-100 hover:text-blue-600 active:text-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-300"
              >
                <span class="block overflow-hidden text-ellipsis whitespace-nowrap">{{ categoryLabel }}</span>
              </RouterLink>
              <span v-else class="block px-1 text-gray-400 cursor-not-allowed">
                <span class="block overflow-hidden text-ellipsis whitespace-nowrap">{{ categoryLabel }}</span>
              </span>
            </li>
          </ul>
        </nav>
      </div>
    </header>

    <!-- 中间内容区域 (Content) -->
    <!-- flex-1: 占据剩余空间 -->
    <!-- overflow-y-auto: 允许垂直滚动 -->
    <main :class="['flex-1 min-h-0 scroll-smooth', contentClass]">
      <div class="h-full min-h-0">
        <RouterView />
      </div>
    </main>

    <!-- Footer Tabbar：4rem 内容行在上，安全区 padding 在行外，避免 border-box 把留白吃进 h-16 -->
    <nav aria-label="Tabbar" class="bg-white border-t border-gray-100 pb-safe">
      <div class="h-16 flex items-center justify-around">
      <!-- Home Link -->
      <RouterLink
        to="/"
        class="flex flex-col items-center justify-center w-full h-full transition-colors duration-200"
        :class="route.name === 'category-list' ? 'text-blue-500' : 'text-gray-400 hover:text-blue-500'"
      >
        <div class="i-carbon-home text-2xl mb-1"></div>
        <span class="text-[10px] font-semibold">Home</span>
      </RouterLink>

      <!-- Settings Link -->
      <RouterLink
        to="/settings"
        class="flex flex-col items-center justify-center w-full h-full transition-colors duration-200"
        :class="route.name === 'settings' ? 'text-blue-500' : 'text-gray-400 hover:text-blue-500'"
      >
        <div class="i-carbon-settings text-2xl mb-1"></div>
        <span class="text-[10px] font-semibold">Settings</span>
      </RouterLink>
      </div>
    </nav>
  </div>
</template>

<style>
/* 壳高。父级 #app 已是 100dvh；md（768px，含 iPad）再减去上下 my-4。dvh 写在 vh 后面。 */
.app-shell {
  height: 100%;
}

@media (min-width: 768px) {
  .app-shell {
    height: calc(100vh - 2rem);
    height: calc(100dvh - 2rem);
  }
}

/* 适配 iPhone X 等全面屏底部小黑条。加在底栏内容行之外。 */
.pb-safe {
  padding-bottom: env(safe-area-inset-bottom, 0px);
}

/* 开启硬件加速滚动，平滑滚动效果 */
.scroll-smooth {
  -webkit-overflow-scrolling: touch; /* 关键 */
}

ul.bread-padding-none {
  padding-inline-start: 0;
}
</style>
