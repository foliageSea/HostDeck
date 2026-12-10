<script setup lang="ts">
import { computed, type Component } from 'vue'
import { ArrowLeft, ArrowRight, ArrowUp, Grid, Help, List, Renew } from '@vicons/carbon'
import { Columns3 } from '@lucide/vue'
import type { FileSortDirection, FileSortKey, FileViewMode } from '@/stores/file'
import { useSettingsStore } from '@/stores/settings'
import FileSortMenu from './FileSortMenu.vue'

const props = defineProps<{
  canGoBack: boolean
  canGoForward: boolean
  search: string
  sortDirection: FileSortDirection
  sortKey: FileSortKey
  viewMode: FileViewMode
}>()

const emit = defineEmits<{
  navigateBack: []
  navigateForward: []
  navigateUp: []
  refresh: []
  toggleSortDirection: []
  'update:search': [value: string]
  'update:sortKey': [value: FileSortKey]
  'update:viewMode': [value: FileViewMode]
}>()

const viewModes: Record<FileViewMode, { label: string; icon: Component; next: FileViewMode }> = {
  columns: { label: '分栏视图', icon: Columns3, next: 'list' },
  list: { label: '列表视图', icon: List, next: 'grid' },
  grid: { label: '网格视图', icon: Grid, next: 'columns' },
}

const viewModeHint = computed(() => {
  const current = viewModes[props.viewMode]
  return '当前：' + current.label + '，点击切换到' + viewModes[current.next].label
})

function cycleViewMode() {
  emit('update:viewMode', viewModes[props.viewMode].next)
}

const settingsStore = useSettingsStore()
</script>

<template>
  <div class="flex flex-wrap items-center justify-between gap-[12px]">
    <NSpace align="center" wrap>
      <NTooltip>
        <template #trigger>
          <NButton quaternary :disabled="!canGoBack" @click="emit('navigateBack')">
            <template #icon
              ><NIcon><ArrowLeft /></NIcon
            ></template>
          </NButton>
        </template>
        返回
      </NTooltip>
      <NTooltip>
        <template #trigger>
          <NButton quaternary :disabled="!canGoForward" @click="emit('navigateForward')">
            <template #icon
              ><NIcon><ArrowRight /></NIcon
            ></template>
          </NButton>
        </template>
        前进
      </NTooltip>
      <NTooltip>
        <template #trigger>
          <NButton quaternary @click="emit('navigateUp')">
            <template #icon
              ><NIcon><ArrowUp /></NIcon
            ></template>
          </NButton>
        </template>
        上级目录
      </NTooltip>
      <NTooltip>
        <template #trigger>
          <NButton quaternary @click="emit('refresh')">
            <template #icon
              ><NIcon><Renew /></NIcon
            ></template>
          </NButton>
        </template>
        刷新
      </NTooltip>
    </NSpace>

    <div class="flex items-center gap-[8px]">
      <NInput
        :value="search"
        placeholder="搜索当前目录"
        clearable
        style="width: min(160px, 45vw); max-width: 160px; min-width: 0"
        @update:value="(value: string) => emit('update:search', value)"
      />
      <FileSortMenu
        :sort-key="sortKey"
        :sort-direction="sortDirection"
        @update:sort-key="emit('update:sortKey', $event)"
        @update:sort-direction="emit('toggleSortDirection')"
      />
      <div class="flex items-center gap-[8px]">
        <NTooltip>
          <template #trigger>
            <NButton quaternary :aria-label="viewModeHint" @click="cycleViewMode">
              <template #icon>
                <NIcon :size="18" aria-hidden="true">
                  <component :is="viewModes[viewMode].icon" />
                </NIcon>
              </template>
            </NButton>
          </template>
          {{ viewModeHint }}
        </NTooltip>
        <NPopover trigger="hover" placement="bottom-end">
          <template #trigger>
            <NButton quaternary
              ><template #icon
                ><NIcon><Help /></NIcon></template
            ></NButton>
          </template>
          <div
            class="flex flex-col gap-[6px] text-[12px]"
            :class="
              settingsStore.isDark ? 'text-[rgba(226,232,240,0.96)]' : 'text-[rgba(51,65,85,0.96)]'
            "
          >
            <div>Ctrl/Cmd + Click：多选</div>
            <div>Shift + Click：范围选择</div>
            <div>Ctrl/Cmd + A：全选</div>
            <div>Ctrl/Cmd + C：复制</div>
            <div>Ctrl/Cmd + X：移动</div>
            <div>Ctrl/Cmd + V：粘贴</div>
            <div>Ctrl/Cmd + U：上传</div>
            <div>Ctrl/Cmd + D：下载</div>
            <div>Delete：删除</div>
            <div>F2：重命名</div>
            <div>Enter：打开选中项</div>
          </div>
        </NPopover>
      </div>
    </div>
  </div>
</template>
