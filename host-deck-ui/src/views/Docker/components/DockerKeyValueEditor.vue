<script setup lang="ts">
import { useId } from 'vue'
import { NButton, NIcon, NInput, useThemeVars } from 'naive-ui'
import { AddOutline, TrashOutline } from '@vicons/ionicons5'
import { createEmptyKeyValueRow, type KeyValueRow } from '../hooks/dockerResourceForm'

const props = withDefaults(
  defineProps<{
    title: string
    rows: KeyValueRow[]
    errors?: Record<string, string>
    disabled?: boolean
    keyLabel: string
    valueLabel: string
    addText: string
    prefix: string
  }>(),
  {
    errors: () => ({}),
    disabled: false,
  },
)

const emit = defineEmits<{
  'update:rows': [rows: KeyValueRow[]]
}>()

const titleId = useId()
const themeVars = useThemeVars()

function addRow() {
  if (props.disabled) return
  emit('update:rows', [...props.rows, createEmptyKeyValueRow(props.prefix)])
}

function removeRow(id: string) {
  if (props.disabled) return
  emit(
    'update:rows',
    props.rows.filter((row) => row.id !== id),
  )
}

function updateRow(id: string, field: 'key' | 'value', value: string) {
  if (props.disabled) return
  emit(
    'update:rows',
    props.rows.map((row) => (row.id === id ? { ...row, [field]: value } : row)),
  )
}

function hasFieldError(row: KeyValueRow, field: 'key' | 'value') {
  if (!props.errors[row.id]) return false
  const missingValue = row.key.trim() && !row.key.includes('=') && !row.value.trim()
  return field === (missingValue ? 'value' : 'key')
}
</script>

<template>
  <div role="group" :aria-labelledby="titleId" class="flex flex-col gap-[8px]">
    <div class="flex items-center justify-between gap-[8px]">
      <span :id="titleId" class="text-[13px] font-500">{{ title }}</span>
      <NButton round ghost size="small" :disabled="disabled" @click="addRow">
        <template #icon
          ><NIcon><AddOutline /></NIcon
        ></template>
        {{ addText }}
      </NButton>
    </div>

    <div v-for="(row, index) in rows" :key="row.id" class="flex flex-col gap-[4px]">
      <div class="kv-grid grid items-center gap-[8px]">
        <NInput
          v-for="field in ['key', 'value'] as const"
          :key="field"
          :value="row[field]"
          :placeholder="'请输入' + (field === 'key' ? keyLabel : valueLabel)"
          :input-props="{
            'aria-label': (field === 'key' ? keyLabel : valueLabel) + ' ' + (index + 1),
            'aria-invalid': hasFieldError(row, field),
            'aria-describedby': hasFieldError(row, field) ? row.id + '-error' : undefined,
          }"
          :disabled="disabled"
          :status="hasFieldError(row, field) ? 'error' : undefined"
          size="medium"
          class="min-w-0 font-mono"
          @update:value="(value: string) => updateRow(row.id, field, value)"
        />
        <NButton
          quaternary
          circle
          type="error"
          size="medium"
          :disabled="disabled"
          :aria-label="'删除' + title + ' ' + (index + 1)"
          @click="removeRow(row.id)"
        >
          <template #icon
            ><NIcon><TrashOutline /></NIcon
          ></template>
        </NButton>
      </div>

      <span
        v-if="errors[row.id]"
        :id="row.id + '-error'"
        role="alert"
        class="pl-[2px] text-[12px] [overflow-wrap:anywhere]"
        :style="{ color: themeVars.errorColor }"
      >
        {{ errors[row.id] }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.kv-grid {
  grid-template-columns: minmax(0, 1fr) minmax(0, 1.3fr) auto;
}
</style>
