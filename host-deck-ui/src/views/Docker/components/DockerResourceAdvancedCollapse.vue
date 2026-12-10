<script setup lang="ts">
import { NButton, NCollapse, NCollapseItem, NTag, useThemeVars } from 'naive-ui'

defineProps<{ activeCount: number }>()
const expandedNames = defineModel<Array<string | number>>('expandedNames', { required: true })
const themeVars = useThemeVars()
</script>

<template>
  <NCollapse
    v-model:expanded-names="expandedNames"
    class="rounded-[10px] border px-[12px] py-[10px]"
    :style="{ borderColor: themeVars.borderColor }"
  >
    <NCollapseItem name="advanced">
      <template #header="{ collapsed }">
        <div class="flex items-center gap-[4px]">
          <NButton text :aria-expanded="!collapsed">高级配置</NButton>
          <NTag v-if="collapsed && activeCount" size="small" round :bordered="false">
            {{ activeCount }}
          </NTag>
        </div>
      </template>

      <div class="flex flex-col gap-[16px]">
        <slot />
      </div>
    </NCollapseItem>
  </NCollapse>
</template>
