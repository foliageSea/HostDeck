<script setup lang="ts">
import { computed, h, type Component } from 'vue'
import {
  AddAlt,
  Archive,
  Checkmark,
  ChevronDown,
  Copy,
  Cut,
  Download,
  Edit,
  Grid,
  Help,
  List,
  Locked,
  Paste,
  TrashCan,
  Upload,
  Zip,
} from '@vicons/carbon'
import { Columns3 } from '@lucide/vue'
import type { DropdownOption } from 'naive-ui'
import type { FileSortDirection, FileSortKey, FileViewMode } from '@/stores/file'
import { useSettingsStore } from '@/stores/settings'
import FileSortMenu from './FileSortMenu.vue'

const props = defineProps<{
  canCompress: boolean
  canExtract: boolean
  canPaste: boolean
  clipboardPasteLabel?: string
  isUploading: boolean
  selectedCount: number
  sortDirection: FileSortDirection
  sortKey: FileSortKey
  viewMode: FileViewMode
}>()

const emit = defineEmits<{
  compress: []
  copy: []
  create: [mode: 'directory' | 'file']
  cut: []
  delete: []
  download: []
  extract: []
  paste: []
  permission: []
  rename: []
  toggleSortDirection: []
  'update:sortKey': [value: FileSortKey]
  'update:viewMode': [value: FileViewMode]
  upload: [kind: 'file' | 'directory']
}>()

const settingsStore = useSettingsStore()

const createOptions = [
  { label: '新建目录', key: 'directory' },
  { label: '新建文件', key: 'file' },
]
const uploadOptions = [
  { label: '上传文件', key: 'file' },
  { label: '上传目录', key: 'directory' },
]

const viewModeMeta: Record<FileViewMode, { label: string; icon: Component }> = {
  list: { label: '列表视图', icon: List },
  grid: { label: '网格视图', icon: Grid },
  columns: { label: '分栏视图', icon: Columns3 },
}

const viewModeOptions = computed<DropdownOption[]>(() =>
  (['list', 'grid', 'columns'] as const).map((mode) => ({
    key: mode,
    label: () =>
      h('span', { class: 'flex items-center justify-between gap-[16px]' }, [
        viewModeMeta[mode].label,
        props.viewMode === mode
          ? h(Checkmark, { class: 'h-[15px] w-[15px] opacity-70', 'aria-hidden': 'true' })
          : null,
      ]),
    props: {
      role: 'menuitemradio',
      'aria-checked': props.viewMode === mode,
    },
  })),
)

function handleCreate(key: string | number) {
  if (key === 'directory' || key === 'file') emit('create', key)
}

function handleUpload(key: string | number) {
  if (key === 'directory' || key === 'file') emit('upload', key)
}

function handleViewModeSelect(key: string | number) {
  if (key === 'list' || key === 'grid' || key === 'columns') {
    emit('update:viewMode', key)
  }
}
</script>

<template>
  <div
    class="files-command-bar flex min-h-[42px] shrink-0 flex-wrap items-center justify-between gap-[8px] border-b px-[12px] py-[4px]"
    :class="
      settingsStore.isDark
        ? 'border-[rgba(255,255,255,0.07)] bg-transparent'
        : 'border-[rgba(15,23,42,0.08)] bg-[rgba(237,240,245,0.88)]'
    "
  >
    <!-- 左侧：文件操作组 -->
    <div class="flex flex-wrap items-center gap-[2px]">
      <NDropdown trigger="click" size="small" :options="createOptions" @select="handleCreate">
        <NButton quaternary size="small" class="!h-[30px] !px-[9px] text-[12.5px]">
          <template #icon>
            <NIcon :size="15"><AddAlt /></NIcon>
          </template>
          <span class="flex items-center gap-[4px]">
            新建
            <NIcon :size="11" class="opacity-65"><ChevronDown /></NIcon>
          </span>
        </NButton>
      </NDropdown>

      <NDropdown
        trigger="click"
        size="small"
        :options="uploadOptions.map((option) => ({ ...option, disabled: isUploading }))"
        @select="handleUpload"
      >
        <NButton
          quaternary
          size="small"
          class="!h-[30px] !px-[9px] text-[12.5px]"
          :disabled="isUploading"
          :loading="isUploading"
        >
          <template #icon>
            <NIcon :size="15"><Upload /></NIcon>
          </template>
          <span class="flex items-center gap-[4px]">
            上传
            <NIcon :size="11" class="opacity-65"><ChevronDown /></NIcon>
          </span>
        </NButton>
      </NDropdown>

      <div
        class="mx-[6px] h-[16px] w-[1px]"
        :class="settingsStore.isDark ? 'bg-[rgba(255,255,255,0.1)]' : 'bg-[rgba(15,23,42,0.12)]'"
      />

      <!-- 剪贴板与编辑操作 -->
      <NTooltip>
        <template #trigger>
          <NButton
            quaternary
            size="small"
            class="!h-[30px] !w-[30px] !px-0"
            :disabled="selectedCount === 0"
            aria-label="剪切"
            @click="emit('cut')"
          >
            <template #icon>
              <NIcon :size="15"><Cut /></NIcon>
            </template>
          </NButton>
        </template>
        剪切 (Ctrl+X)
      </NTooltip>

      <NTooltip>
        <template #trigger>
          <NButton
            quaternary
            size="small"
            class="!h-[30px] !w-[30px] !px-0"
            :disabled="selectedCount === 0"
            aria-label="复制"
            @click="emit('copy')"
          >
            <template #icon>
              <NIcon :size="15"><Copy /></NIcon>
            </template>
          </NButton>
        </template>
        复制 (Ctrl+C)
      </NTooltip>

      <NTooltip>
        <template #trigger>
          <NButton
            quaternary
            size="small"
            class="!h-[30px] !w-[30px] !px-0"
            :disabled="!canPaste"
            aria-label="粘贴"
            @click="emit('paste')"
          >
            <template #icon>
              <NIcon :size="15"><Paste /></NIcon>
            </template>
          </NButton>
        </template>
        {{ clipboardPasteLabel || '粘贴 (Ctrl+V)' }}
      </NTooltip>

      <NTooltip>
        <template #trigger>
          <NButton
            quaternary
            size="small"
            class="!h-[30px] !w-[30px] !px-0"
            :disabled="selectedCount !== 1"
            aria-label="重命名"
            @click="emit('rename')"
          >
            <template #icon>
              <NIcon :size="15"><Edit /></NIcon>
            </template>
          </NButton>
        </template>
        重命名 (F2)
      </NTooltip>

      <NTooltip>
        <template #trigger>
          <NButton
            quaternary
            size="small"
            class="!h-[30px] !w-[30px] !px-0"
            :disabled="selectedCount !== 1"
            aria-label="修改权限"
            @click="emit('permission')"
          >
            <template #icon>
              <NIcon :size="15"><Locked /></NIcon>
            </template>
          </NButton>
        </template>
        修改权限
      </NTooltip>

      <NTooltip>
        <template #trigger>
          <NButton
            quaternary
            size="small"
            class="!h-[30px] !w-[30px] !px-0"
            :disabled="selectedCount === 0"
            aria-label="下载"
            @click="emit('download')"
          >
            <template #icon>
              <NIcon :size="15"><Download /></NIcon>
            </template>
          </NButton>
        </template>
        下载 (Ctrl+D)
      </NTooltip>

      <NTooltip>
        <template #trigger>
          <NButton
            quaternary
            size="small"
            class="!h-[30px] !w-[30px] !px-0"
            :disabled="selectedCount === 0"
            :type="selectedCount > 0 ? 'error' : 'default'"
            aria-label="删除"
            @click="emit('delete')"
          >
            <template #icon>
              <NIcon :size="15"><TrashCan /></NIcon>
            </template>
          </NButton>
        </template>
        删除 (Delete)
      </NTooltip>

      <template v-if="canExtract || canCompress">
        <div
          class="mx-[6px] h-[16px] w-[1px]"
          :class="settingsStore.isDark ? 'bg-[rgba(255,255,255,0.1)]' : 'bg-[rgba(15,23,42,0.12)]'"
        />

        <NButton
          v-if="canExtract"
          quaternary
          size="small"
          class="!h-[30px] !px-[9px] text-[12.5px]"
          @click="emit('extract')"
        >
          <template #icon>
            <NIcon :size="15"><Archive /></NIcon>
          </template>
          解压
        </NButton>

        <NTooltip v-if="canCompress">
          <template #trigger>
            <NButton
              quaternary
              size="small"
              class="!h-[30px] !px-[9px] text-[12.5px]"
              @click="emit('compress')"
            >
              <template #icon>
                <NIcon :size="15"><Zip /></NIcon>
              </template>
              压缩
            </NButton>
          </template>
          压缩选中项
        </NTooltip>
      </template>
    </div>

    <!-- 右侧：排序、视图切换、快捷键帮助 -->
    <div class="flex shrink-0 items-center gap-[2px]">
      <FileSortMenu
        button-size="small"
        :sort-key="sortKey"
        :sort-direction="sortDirection"
        @update:sort-key="emit('update:sortKey', $event)"
        @update:sort-direction="emit('toggleSortDirection')"
      />

      <NDropdown
        trigger="click"
        placement="bottom-end"
        size="small"
        :options="viewModeOptions"
        :menu-props="() => ({ role: 'menu', 'aria-label': '视图' })"
        @select="handleViewModeSelect"
      >
        <NButton
          quaternary
          size="small"
          class="!h-[30px] !px-[7px]"
          :aria-label="`视图：${viewModeMeta[viewMode].label}`"
          aria-haspopup="menu"
        >
          <template #icon>
            <NIcon :size="16" aria-hidden="true">
              <component :is="viewModeMeta[viewMode].icon" />
            </NIcon>
          </template>
          <NIcon :size="11" class="ml-[2px] opacity-65"><ChevronDown /></NIcon>
        </NButton>
      </NDropdown>

      <NPopover trigger="hover" placement="bottom-end">
        <template #trigger>
          <NButton quaternary size="small" class="!h-[30px] !w-[30px] !px-0" aria-label="快捷键">
            <template #icon>
              <NIcon :size="15"><Help /></NIcon>
            </template>
          </NButton>
        </template>
        <div
          class="flex flex-col gap-[5px] text-[12px]"
          :class="
            settingsStore.isDark ? 'text-[rgba(226,232,240,0.96)]' : 'text-[rgba(51,65,85,0.96)]'
          "
        >
          <div>Ctrl/Cmd + Click：多选</div>
          <div>Shift + Click：范围选择</div>
          <div>Ctrl/Cmd + A：全选</div>
          <div>Ctrl/Cmd + C / X / V：复制 / 移动 / 粘贴</div>
          <div>Ctrl/Cmd + U / D：上传 / 下载</div>
          <div>Space：快速预览</div>
          <div>F2：重命名 · Delete：删除</div>
          <div>Enter：打开选中项</div>
        </div>
      </NPopover>
    </div>
  </div>
</template>
