<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronRight,
  Close,
  Edit,
  Folder,
  Home,
  LocationStar,
  Pin,
  PinFilled,
  Renew,
  Search,
  Star,
  StarFilled,
  Terminal,
} from '@vicons/carbon'
import { PanelLeft } from '@lucide/vue'
import { useSettingsStore } from '@/stores/settings'
import { formatFavoritePath } from '../utils/fileFormatters'
import type { FileBreadcrumb } from './FilePathToolbar.vue'

const props = defineProps<{
  breadcrumbs: FileBreadcrumb[]
  canGoBack: boolean
  canGoForward: boolean
  currentPathInput: string
  editingPath: boolean
  favoritePaths: string[]
  isCurrentPathFavorite: boolean
  isCurrentPathPinned: boolean
  search: string
  sidebarVisible: boolean
}>()

const emit = defineEmits<{
  navigate: [path: string]
  navigateBack: []
  navigateForward: []
  navigateUp: []
  openTerminal: []
  refresh: []
  removeFavorite: [path: string]
  startEditing: []
  stopEditing: []
  submitPath: []
  toggleFavorite: []
  togglePin: []
  toggleSidebar: []
  'update:currentPathInput': [value: string]
  'update:search': [value: string]
}>()

const settingsStore = useSettingsStore()
const pathInputRef = ref<{ focus: () => void; select?: () => void } | null>(null)

watch(
  () => props.editingPath,
  async (editing) => {
    if (!editing) {
      return
    }
    await nextTick()
    pathInputRef.value?.focus()
    pathInputRef.value?.select?.()
  },
)

function handleAddressSurfaceClick(event: MouseEvent) {
  if (props.editingPath) {
    return
  }
  const target = event.target as HTMLElement | null
  if (target?.closest('button')) {
    return
  }
  emit('startEditing')
}
</script>

<template>
  <header
    class="files-nav-bar flex h-[48px] shrink-0 items-center gap-[8px] border-b px-[12px]"
    :class="
      settingsStore.isDark
        ? 'border-[rgba(255,255,255,0.08)] bg-[rgba(18,22,30,0.68)]'
        : 'border-[rgba(15,23,42,0.08)] bg-[#f4f6f9]/90'
    "
  >
    <!-- 左侧：侧栏切换 + 历史导航按钮 -->
    <div class="flex shrink-0 items-center gap-[2px]">
      <NTooltip>
        <template #trigger>
          <NButton
            quaternary
            size="small"
            class="!h-[30px] !w-[30px] !px-0"
            :aria-label="sidebarVisible ? '收起侧栏' : '展开侧栏'"
            :type="sidebarVisible ? 'primary' : 'default'"
            @click="emit('toggleSidebar')"
          >
            <template #icon>
              <NIcon :size="16"><PanelLeft /></NIcon>
            </template>
          </NButton>
        </template>
        {{ sidebarVisible ? '收起侧栏' : '展开侧栏' }}
      </NTooltip>

      <div
        class="mx-[4px] h-[16px] w-[1px]"
        :class="settingsStore.isDark ? 'bg-[rgba(255,255,255,0.1)]' : 'bg-[rgba(15,23,42,0.12)]'"
      />

      <NTooltip>
        <template #trigger>
          <NButton
            quaternary
            size="small"
            class="!h-[30px] !w-[30px] !px-0"
            :disabled="!canGoBack"
            aria-label="返回"
            @click="emit('navigateBack')"
          >
            <template #icon>
              <NIcon :size="16"><ArrowLeft /></NIcon>
            </template>
          </NButton>
        </template>
        返回
      </NTooltip>
      <NTooltip>
        <template #trigger>
          <NButton
            quaternary
            size="small"
            class="!h-[30px] !w-[30px] !px-0"
            :disabled="!canGoForward"
            aria-label="前进"
            @click="emit('navigateForward')"
          >
            <template #icon>
              <NIcon :size="16"><ArrowRight /></NIcon>
            </template>
          </NButton>
        </template>
        前进
      </NTooltip>
      <NTooltip>
        <template #trigger>
          <NButton
            quaternary
            size="small"
            class="!h-[30px] !w-[30px] !px-0"
            aria-label="上级目录"
            @click="emit('navigateUp')"
          >
            <template #icon>
              <NIcon :size="16"><ArrowUp /></NIcon>
            </template>
          </NButton>
        </template>
        上级目录
      </NTooltip>
      <NTooltip>
        <template #trigger>
          <NButton
            quaternary
            size="small"
            class="!h-[30px] !w-[30px] !px-0"
            aria-label="刷新"
            @click="emit('refresh')"
          >
            <template #icon>
              <NIcon :size="16"><Renew /></NIcon>
            </template>
          </NButton>
        </template>
        刷新
      </NTooltip>
    </div>

    <!-- 中间：一体化地址面包屑栏 -->
    <div
      class="address-bar flex h-[32px] min-w-0 flex-1 items-center gap-[4px] rounded-[7px] border px-[8px] transition-colors"
      :class="[
        settingsStore.isDark
          ? 'border-[rgba(255,255,255,0.09)] bg-[rgba(255,255,255,0.05)] hover:border-[rgba(255,255,255,0.16)]'
          : 'border-[rgba(15,23,42,0.1)] bg-[var(--app-surface-elevated,#f8f9fb)] shadow-[0_1px_2px_rgba(15,23,42,0.03)] hover:border-[rgba(15,23,42,0.2)]',
        editingPath
          ? 'border-[var(--app-primary-border-strong)] ring-1 ring-[var(--app-primary-soft)]'
          : 'cursor-text',
      ]"
      @click="handleAddressSurfaceClick"
    >
      <NIcon
        :size="15"
        class="shrink-0 opacity-75"
        :class="settingsStore.isDark ? 'text-amber-300' : 'text-amber-500'"
      >
        <Home v-if="breadcrumbs.length <= 1" />
        <Folder v-else />
      </NIcon>

      <div
        v-if="!editingPath"
        class="flex min-w-0 flex-1 items-center gap-[2px] overflow-x-auto whitespace-nowrap app-scrollbar app-scrollbar-compact"
        :class="settingsStore.isDark ? 'app-scrollbar-dark' : 'app-scrollbar-light'"
      >
        <template v-for="(item, index) in breadcrumbs" :key="item.path">
          <NIcon
            v-if="index > 0"
            :size="12"
            class="shrink-0 opacity-45"
          >
            <ChevronRight />
          </NIcon>
          <button
            type="button"
            class="btn-reset shrink-0 rounded-[5px] px-[6px] py-[2px] text-[12.5px] transition-colors"
            :class="[
              index === breadcrumbs.length - 1
                ? settingsStore.isDark
                  ? 'font-600 text-[rgba(241,245,249,0.98)] hover:bg-[rgba(255,255,255,0.08)]'
                  : 'font-600 text-[rgba(15,23,42,0.96)] hover:bg-[rgba(15,23,42,0.06)]'
                : settingsStore.isDark
                  ? 'text-[rgba(203,213,225,0.82)] hover:bg-[rgba(255,255,255,0.08)] hover:text-white'
                  : 'text-[rgba(71,85,105,0.88)] hover:bg-[rgba(15,23,42,0.06)] hover:text-[#0f172a]',
            ]"
            @click="emit('navigate', item.path)"
          >
            {{ item.label }}
          </button>
        </template>
      </div>

      <div v-else class="path-editor flex min-w-0 flex-1 items-center">
        <NInput
          ref="pathInputRef"
          :value="currentPathInput"
          size="small"
          :bordered="false"
          placeholder="输入远程路径，按 Enter 跳转"
          @update:value="(value: string) => emit('update:currentPathInput', value)"
          @keyup.enter="emit('submitPath')"
          @keyup.esc="emit('stopEditing')"
          @blur="emit('stopEditing')"
        />
      </div>

      <!-- 地址栏右侧快捷操作 -->
      <div class="flex shrink-0 items-center gap-[2px]">
        <NButton
          v-if="editingPath"
          quaternary
          size="tiny"
          type="primary"
          @mousedown.prevent
          @click="emit('submitPath')"
        >
          跳转
        </NButton>
        <NTooltip v-else>
          <template #trigger>
            <NButton
              quaternary
              size="tiny"
              class="!h-[24px] !w-[24px] !px-0 opacity-70 hover:opacity-100"
              aria-label="编辑路径"
              @click.stop="emit('startEditing')"
            >
              <template #icon>
                <NIcon :size="14"><Edit /></NIcon>
              </template>
            </NButton>
          </template>
          输入路径跳转
        </NTooltip>

        <NTooltip>
          <template #trigger>
            <NButton
              quaternary
              size="tiny"
              class="!h-[24px] !w-[24px] !px-0"
              :type="isCurrentPathFavorite ? 'warning' : 'default'"
              aria-label="收藏当前目录"
              @click.stop="emit('toggleFavorite')"
            >
              <template #icon>
                <NIcon :size="14">
                  <component :is="isCurrentPathFavorite ? StarFilled : Star" />
                </NIcon>
              </template>
            </NButton>
          </template>
          {{ isCurrentPathFavorite ? '取消收藏当前目录' : '收藏当前目录' }}
        </NTooltip>

        <NTooltip>
          <template #trigger>
            <NButton
              quaternary
              size="tiny"
              class="!h-[24px] !w-[24px] !px-0"
              :type="isCurrentPathPinned ? 'primary' : 'default'"
              aria-label="钉到桌面"
              @click.stop="emit('togglePin')"
            >
              <template #icon>
                <NIcon :size="14">
                  <component :is="isCurrentPathPinned ? PinFilled : Pin" />
                </NIcon>
              </template>
            </NButton>
          </template>
          {{ isCurrentPathPinned ? '从桌面移除当前目录' : '将当前目录钉到桌面' }}
        </NTooltip>

        <NPopover v-if="favoritePaths.length > 0" trigger="click" placement="bottom-end">
          <template #trigger>
            <NButton
              quaternary
              size="tiny"
              class="!h-[24px] !w-[24px] !px-0 md:hidden"
              aria-label="收藏目录"
              @click.stop
            >
              <template #icon>
                <NIcon :size="14"><LocationStar /></NIcon>
              </template>
            </NButton>
          </template>
          <div class="w-[min(320px,72vw)]">
            <div
              class="mb-[8px] text-[12px] font-600"
              :class="
                settingsStore.isDark ? 'text-[rgba(226,232,240,0.96)]' : 'text-[rgba(51,65,85,0.96)]'
              "
            >
              收藏目录
            </div>
            <NScrollbar
              class="app-scrollbar app-scrollbar-compact"
              :class="settingsStore.isDark ? 'app-scrollbar-dark' : 'app-scrollbar-light'"
              style="max-height: 240px"
            >
              <div class="flex flex-col gap-[4px] pr-[6px]">
                <div
                  v-for="path in favoritePaths"
                  :key="path"
                  class="flex min-w-0 items-center gap-[6px] rounded-[7px] py-[5px] pl-[8px] pr-[4px]"
                  :class="
                    settingsStore.isDark ? 'bg-[rgba(15,23,42,0.5)]' : 'bg-[rgba(241,245,249,0.92)]'
                  "
                >
                  <button
                    type="button"
                    class="btn-reset truncate-line flex-1 text-left text-[12px] hover:text-[var(--app-primary-color)]"
                    :title="path"
                    @click="emit('navigate', path)"
                  >
                    {{ formatFavoritePath(path) }}
                  </button>
                  <NButton quaternary size="tiny" @click.stop="emit('removeFavorite', path)">
                    <template #icon>
                      <NIcon :size="13"><Close /></NIcon>
                    </template>
                  </NButton>
                </div>
              </div>
            </NScrollbar>
          </div>
        </NPopover>

        <NTooltip>
          <template #trigger>
            <NButton
              quaternary
              size="tiny"
              class="!h-[24px] !w-[24px] !px-0"
              aria-label="在当前目录打开终端"
              @click.stop="emit('openTerminal')"
            >
              <template #icon>
                <NIcon :size="14"><Terminal /></NIcon>
              </template>
            </NButton>
          </template>
          在当前目录打开终端
        </NTooltip>
      </div>
    </div>

    <!-- 右侧：搜索框 -->
    <div class="search-box w-[190px] shrink-0 max-sm:w-[132px]">
      <NInput
        :value="search"
        size="small"
        placeholder="搜索当前目录"
        clearable
        @update:value="(value: string) => emit('update:search', value)"
      >
        <template #prefix>
          <NIcon :size="14" class="opacity-60">
            <Search />
          </NIcon>
        </template>
      </NInput>
    </div>
  </header>
</template>

<style scoped>
.path-editor :deep(.n-input) {
  width: 100%;
  background: transparent !important;
  --n-height: 26px !important;
  --n-padding-left: 4px !important;
  --n-padding-right: 4px !important;
  --n-font-size: 12.5px !important;
}

.search-box :deep(.n-input) {
  --n-border-radius: 8px !important;
  --n-height: 32px !important;
  --n-font-size: 12.5px !important;
}
</style>
