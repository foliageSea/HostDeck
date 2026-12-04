<script setup lang="ts">
import { computed, h, type Component } from 'vue'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Checkmark,
  Grid,
  Help,
  List,
  Renew,
  SortAscending,
  SortDescending,
} from '@vicons/carbon'
import { Columns3 } from '@lucide/vue'
import type { DropdownDividerOption, DropdownOption } from 'naive-ui'
import type { FileSortKey, FileViewMode } from '@/stores/file'
import { useSettingsStore } from '@/stores/settings'

const props = defineProps<{
  canGoBack: boolean
  canGoForward: boolean
  search: string
  sortDirection: 'asc' | 'desc'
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
const sortFields = [
  { label: '名称', key: 'name' },
  { label: '大小', key: 'size' },
  { label: '修改时间', key: 'modifyTime' },
] as const satisfies readonly { label: string; key: FileSortKey }[]

function sortOption(label: string, key: string, selected: boolean): DropdownOption {
  return {
    key,
    label: () => h('span', { class: 'flex items-center justify-between gap-[16px]' }, [
      label,
      selected ? h(Checkmark, { class: 'h-[16px] w-[16px] opacity-65', 'aria-hidden': 'true' }) : null,
    ]),
    props: {
      role: 'menuitemradio',
      'aria-checked': selected,
    },
  }
}

const sortOptions = computed<(DropdownOption | DropdownDividerOption)[]>(() => [
  ...sortFields.map(({ label, key }) => sortOption(label, key, props.sortKey === key)),
  { type: 'divider', key: 'sort-divider' },
  sortOption('升序', 'asc', props.sortDirection === 'asc'),
  sortOption('降序', 'desc', props.sortDirection === 'desc'),
])

function selectSortOption(key: string | number) {
  if (key === 'asc' || key === 'desc') {
    if (key !== props.sortDirection) emit('toggleSortDirection')
    return
  }

  const field = sortFields.find((option) => option.key === key)
  if (field && field.key !== props.sortKey) emit('update:sortKey', field.key)
}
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
      <NDropdown
        trigger="click"
        placement="bottom-end"
        size="small"
        :options="sortOptions"
        :menu-props="() => ({ role: 'menu', 'aria-label': '排序' })"
        @select="selectSortOption"
      >
        <NButton quaternary aria-label="排序" aria-haspopup="menu">
          <template #icon>
            <NIcon :size="18" aria-hidden="true">
              <SortAscending v-if="sortDirection === 'asc'" />
              <SortDescending v-else />
            </NIcon>
          </template>
        </NButton>
      </NDropdown>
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
