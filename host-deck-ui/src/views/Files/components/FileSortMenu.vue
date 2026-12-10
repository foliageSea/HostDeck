<script setup lang="ts">
import { computed, h } from 'vue'
import { Checkmark, SortAscending, SortDescending } from '@vicons/carbon'
import type { DropdownDividerOption, DropdownOption } from 'naive-ui'
import type { FileSortDirection, FileSortKey } from '@/stores/file'

const props = defineProps<{
  sortKey: FileSortKey
  sortDirection: FileSortDirection
  disabled?: boolean
  buttonSize?: 'small' | 'medium'
}>()

const emit = defineEmits<{
  'update:sortKey': [value: FileSortKey]
  'update:sortDirection': [value: FileSortDirection]
}>()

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
    if (key !== props.sortDirection) emit('update:sortDirection', key)
    return
  }

  const field = sortFields.find((option) => option.key === key)
  if (field && field.key !== props.sortKey) emit('update:sortKey', field.key)
}
</script>

<template>
  <NDropdown
    trigger="click"
    :disabled="disabled"
    placement="bottom-end"
    size="small"
    :options="sortOptions"
    :menu-props="() => ({ role: 'menu', 'aria-label': '排序' })"
    @select="selectSortOption"
  >
    <NButton quaternary :size="buttonSize" :disabled="disabled" aria-label="排序" aria-haspopup="menu">
      <template #icon>
        <NIcon :size="18" aria-hidden="true">
          <SortAscending v-if="sortDirection === 'asc'" />
          <SortDescending v-else />
        </NIcon>
      </template>
    </NButton>
  </NDropdown>
</template>
