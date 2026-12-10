<script setup lang="ts">
import { computed, nextTick, ref, useId, watch } from 'vue'
import {
  NButton,
  NForm,
  NFormItem,
  NIcon,
  NInput,
  NModal,
  NSelect,
  NSwitch,
  NTag,
  useThemeVars,
} from 'naive-ui'
import { CodeSlashOutline, CopyOutline } from '@vicons/ionicons5'
import type { DockerCreateNetworkPayload } from '@/api/docker'
import { getUiApi } from '@/lib/ui'
import DockerKeyValueEditor from './DockerKeyValueEditor.vue'
import {
  buildCreateNetworkPayload,
  buildDockerNetworkCreatePreview,
  createInitialNetworkFormState,
  isKeyValueRowEmpty,
  isNetworkSwitchDisabled,
  NETWORK_DRIVER_OPTIONS,
  validateNetworkForm,
} from '../hooks/dockerResourceForm'

const props = withDefaults(
  defineProps<{
    show: boolean
    submitting?: boolean
    existingNames?: string[]
  }>(),
  {
    submitting: false,
    existingNames: () => [],
  },
)

const emit = defineEmits<{
  'update:show': [show: boolean]
  submit: [payload: DockerCreateNetworkPayload]
}>()

const themeVars = useThemeVars()
const formId = useId()
const nameId = `${formId}-name`
const driverId = `${formId}-driver`
const previewId = `${formId}-preview`
const form = ref(createInitialNetworkFormState())
const submitted = ref(false)
const submitQueued = ref(false)
const advancedExpanded = ref(false)
const showCommandPreview = ref(false)

const pending = computed(() => props.submitting || submitQueued.value)
const driverOptions = computed(() => {
  const current = form.value.driver
  if (current && !NETWORK_DRIVER_OPTIONS.some((option) => option.value === current)) {
    return [{ label: current, value: current }, ...NETWORK_DRIVER_OPTIONS]
  }
  return NETWORK_DRIVER_OPTIONS
})

const switches = [
  { field: 'internal', label: '内部网络' },
  { field: 'attachable', label: '允许独立容器接入' },
  { field: 'ingress', label: '入口网络' },
] as const
const switchesDisabled = computed(() => isNetworkSwitchDisabled(form.value.driver))
const ingressDisabled = computed(() => form.value.driver.trim() !== 'overlay')

const validation = computed(() => validateNetworkForm(form.value, props.existingNames))
const nameError = computed(() => (submitted.value ? validation.value.nameError : undefined))
const driverError = computed(() => (submitted.value ? validation.value.driverError : undefined))
const activeAdvancedCount = computed(
  () =>
    [...form.value.options, ...form.value.labels].filter((row) => !isKeyValueRowEmpty(row)).length,
)
const commandPreview = computed(() => buildDockerNetworkCreatePreview(form.value))

watch(
  () => props.show,
  (visible) => {
    if (!visible) return
    form.value = createInitialNetworkFormState()
    submitted.value = false
    advancedExpanded.value = false
    showCommandPreview.value = false
  },
)

watch(switchesDisabled, (disabled) => {
  if (disabled) {
    form.value.internal = false
    form.value.attachable = false
  }
})

watch(ingressDisabled, (disabled) => {
  if (disabled) form.value.ingress = false
})

function updateAdvanced(event: Event) {
  if (event.currentTarget instanceof HTMLDetailsElement) {
    advancedExpanded.value = event.currentTarget.open
  }
}

function updateVisibility(visible: boolean) {
  if (!pending.value) emit('update:show', visible)
}

function handleSubmit() {
  if (!props.show || pending.value) return

  submitted.value = true
  const result = validation.value
  if (!result.valid) {
    if (Object.keys(result.optionRowErrors).length || Object.keys(result.labelRowErrors).length) {
      advancedExpanded.value = true
    }
    if (result.nameError || result.driverError) {
      void nextTick(() => document.getElementById(result.nameError ? nameId : driverId)?.focus())
    }
    return
  }

  // Guard the current tick, before the tab can reflect its in-flight state back as a prop.
  submitQueued.value = true
  emit('submit', buildCreateNetworkPayload(form.value))
  void nextTick(() => {
    submitQueued.value = false
  })
}

async function copyCommandPreview() {
  try {
    await navigator.clipboard.writeText(commandPreview.value)
    getUiApi().message.success('命令已复制')
  } catch {
    getUiApi().message.error('复制失败，请手动复制')
  }
}
</script>

<template>
  <NModal
    :show="show"
    preset="card"
    title="新建 Docker 网络"
    aria-label="新建 Docker 网络"
    style="width: min(620px, calc(100vw - 24px))"
    :closable="!pending"
    :mask-closable="!pending"
    :close-on-esc="!pending"
    @update:show="updateVisibility"
  >
    <NForm
      :id="formId"
      :disabled="pending"
      :aria-busy="pending"
      label-placement="top"
      size="medium"
      class="flex flex-col gap-[16px]"
      @submit.prevent="handleSubmit"
    >
      <div class="resource-fields grid grid-cols-2 items-start gap-[12px]">
        <NFormItem
          label="网络名称"
          required
          :label-props="{ for: nameId }"
          :show-feedback="Boolean(nameError)"
          :validation-status="nameError ? 'error' : undefined"
        >
          <NInput
            v-model:value="form.name"
            :input-props="{
              id: nameId,
              'aria-required': true,
              'aria-invalid': Boolean(nameError),
              'aria-describedby': nameError ? nameId + '-error' : undefined,
            }"
            clearable
            placeholder="请输入网络名称"
          />
          <template #feedback>
            <span :id="nameId + '-error'" role="alert">{{ nameError }}</span>
          </template>
        </NFormItem>

        <NFormItem
          label="驱动"
          required
          :label-props="{ for: driverId }"
          :show-feedback="Boolean(driverError)"
          :validation-status="driverError ? 'error' : undefined"
        >
          <NSelect
            :value="form.driver || null"
            :options="driverOptions"
            :input-props="{
              id: driverId,
              'aria-required': true,
              'aria-invalid': Boolean(driverError),
              'aria-describedby': driverError ? driverId + '-error' : undefined,
            }"
            filterable
            tag
            placeholder="选择或输入"
            @update:value="(value: string | null) => (form.driver = value?.trim() ?? '')"
          />
          <template #feedback>
            <span :id="driverId + '-error'" role="alert">{{ driverError }}</span>
          </template>
        </NFormItem>
      </div>

      <div class="network-switches grid grid-cols-3 gap-[12px]">
        <div
          v-for="{ field, label } in switches"
          :key="field"
          class="flex min-h-[34px] items-center justify-between gap-[8px]"
        >
          <span :id="formId + '-' + field">{{ label }}</span>
          <NSwitch
            v-model:value="form[field]"
            :aria-labelledby="formId + '-' + field"
            :aria-describedby="
              field === 'ingress' && ingressDisabled && !switchesDisabled
                ? formId + '-ingress-hint'
                : undefined
            "
            :aria-disabled="pending || switchesDisabled || (field === 'ingress' && ingressDisabled)"
            :disabled="pending || switchesDisabled || (field === 'ingress' && ingressDisabled)"
          >
            <template #checked>开</template>
            <template #unchecked>关</template>
          </NSwitch>
        </div>
        <p
          v-if="ingressDisabled && !switchesDisabled"
          :id="formId + '-ingress-hint'"
          class="network-switch-hint col-span-full m-0 text-[12px]"
          :style="{ color: themeVars.textColor2 }"
        >
          入口网络仅支持 overlay 驱动
        </p>
      </div>

      <details
        :open="advancedExpanded"
        class="rounded-[10px] border"
        :style="{ borderColor: themeVars.borderColor }"
        @toggle="updateAdvanced"
      >
        <summary class="cursor-pointer rounded-[10px] px-[12px] py-[10px]">
          高级配置
          <NTag
            v-if="!advancedExpanded && activeAdvancedCount"
            class="ml-[4px]"
            size="small"
            round
            :bordered="false"
          >
            {{ activeAdvancedCount }}
          </NTag>
        </summary>

        <div class="flex flex-col gap-[16px] px-[12px] pb-[12px]">
          <DockerKeyValueEditor
            v-model:rows="form.options"
            title="驱动选项"
            prefix="net-opt"
            key-label="选项名"
            value-label="选项值"
            add-text="添加选项"
            :errors="submitted ? validation.optionRowErrors : undefined"
            :disabled="pending"
          />
          <DockerKeyValueEditor
            v-model:rows="form.labels"
            title="标签"
            prefix="net-label"
            key-label="标签名"
            value-label="标签值"
            add-text="添加标签"
            :errors="submitted ? validation.labelRowErrors : undefined"
            :disabled="pending"
          />
        </div>
      </details>

      <div v-if="showCommandPreview" :id="previewId" class="flex flex-col gap-[8px]">
        <pre
          class="m-0 max-h-[200px] overflow-auto rounded-[8px] p-[12px] text-[12px] leading-[1.6]"
          :style="{ backgroundColor: themeVars.codeColor }"
          aria-label="命令预览"
          tabindex="0"
        ><code>{{ commandPreview }}</code></pre>
        <NButton round ghost class="self-end" :disabled="pending" @click="copyCommandPreview">
          <template #icon
            ><NIcon><CopyOutline /></NIcon
          ></template>
          复制命令
        </NButton>
      </div>
    </NForm>

    <template #action>
      <div class="flex flex-wrap items-center justify-between gap-[8px]">
        <NButton
          round
          ghost
          :disabled="pending"
          :aria-expanded="showCommandPreview"
          :aria-controls="showCommandPreview ? previewId : undefined"
          @click="showCommandPreview = !showCommandPreview"
        >
          <template #icon
            ><NIcon><CodeSlashOutline /></NIcon
          ></template>
          命令预览
        </NButton>
        <div class="ml-auto flex gap-[8px]">
          <NButton round quaternary :disabled="pending" @click="updateVisibility(false)">取消</NButton>
          <NButton
            round
            type="primary"
            attr-type="submit"
            :form="formId"
            :loading="pending"
            :disabled="pending"
          >
            创建
          </NButton>
        </div>
      </div>
    </template>
  </NModal>
</template>

<style scoped>
.network-switch-hint {
  margin-top: -6px;
  text-align: right;
}

@media (max-width: 520px) {
  .resource-fields,
  .network-switches {
    grid-template-columns: minmax(0, 1fr);
  }

  .network-switches {
    gap: 4px;
  }

  .network-switch-hint {
    margin-top: 0;
    text-align: left;
  }
}
</style>
