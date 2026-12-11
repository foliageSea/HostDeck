<script setup lang="ts">
import { Grid, List } from '@vicons/carbon'
import { Columns3 } from '@lucide/vue'
import type { FileViewMode } from '@/stores/file'
import { useSettingsStore } from '@/stores/settings'

defineProps<{
  selectedCount: number
  selectedSizeText?: string
  totalCount: number
  viewMode: FileViewMode
}>()

const emit = defineEmits<{
  'update:viewMode': [value: FileViewMode]
}>()

const settingsStore = useSettingsStore()

const viewButtons = [
  { key: 'list', label: '列表视图', icon: List },
  { key: 'grid', label: '网格视图', icon: Grid },
  { key: 'columns', label: '分栏视图', icon: Columns3 },
] as const
</script>

<template>
  <footer
    class="files-status-bar flex h-[30px] shrink-0 items-center justify-between gap-[12px] border-t px-[14px] text-[11.5px]"
    :class="
      settingsStore.isDark
        ? 'border-[rgba(255,255,255,0.07)] bg-[rgba(18,22,30,0.62)] text-[rgba(148,163,184,0.92)]'
        : 'border-[rgba(15,23,42,0.07)] bg-[#f8fafc]/95 text-[#64748b]'
    "
  >
    <div class="flex min-w-0 items-center gap-[14px]">
      <span>{{ totalCount }} 项</span>
      <template v-if="selectedCount > 0">
        <span
          class="h-[11px] w-[1px]"
          :class="settingsStore.isDark ? 'bg-[rgba(255,255,255,0.12)]' : 'bg-[rgba(15,23,42,0.14)]'"
        />
        <span>已选 {{ selectedCount }} 项</span>
        <span v-if="selectedSizeText" class="opacity-85">{{ selectedSizeText }}</span>
      </template>
    </div>

    <div class="flex shrink-0 items-center gap-[2px]">
      <NTooltip v-for="btn in viewButtons" :key="btn.key">
        <template #trigger>
          <button
            type="button"
            class="btn-reset inline-flex h-[22px] w-[24px] items-center justify-center rounded-[5px] transition-colors"
            :class="[
              viewMode === btn.key
                ? settingsStore.isDark
                  ? 'bg-[rgba(255,255,255,0.11)] text-white'
                  : 'bg-[rgba(15,23,42,0.08)] text-[#111827]'
                : settingsStore.isDark
                  ? 'text-[rgba(148,163,184,0.75)] hover:bg-[rgba(255,255,255,0.06)] hover:text-white'
                  : 'text-[#64748b] hover:bg-[rgba(15,23,42,0.05)] hover:text-[#0f172a]',
            ]"
            :aria-label="btn.label"
            :aria-pressed="viewMode === btn.key"
            @click="emit('update:viewMode', btn.key)"
          >
            <NIcon :size="13"><component :is="btn.icon" /></NIcon>
          </button>
        </template>
        {{ btn.label }}
      </NTooltip>
    </div>
  </footer>
</template>
