import { mount } from '@vue/test-utils'
import { NCollapse, NModal, NSelect, NTag } from 'naive-ui'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it } from 'vitest'
import DockerCreateNetworkModal from '../DockerCreateNetworkModal.vue'
import DockerCreateVolumeModal from '../DockerCreateVolumeModal.vue'

const cleanups: Array<() => void> = []

function mountModal(component: typeof DockerCreateNetworkModal | typeof DockerCreateVolumeModal) {
  const wrapper = mount(component, {
    attachTo: document.body,
    props: { show: true, existingNames: ['in-use'] },
    global: { stubs: { teleport: true } },
  })
  cleanups.push(() => wrapper.unmount())
  return wrapper
}

function clickButton(label: string) {
  const button = [...document.querySelectorAll('button')].find(
    (el) => el.textContent?.trim() === label,
  )
  expect(button, label).toBeDefined()
  button!.click()
}

afterEach(() => {
  cleanups.splice(0).forEach((cleanup) => cleanup())
})

describe('Docker resource create forms', () => {
  it.each([
    { resource: 'network', component: DockerCreateNetworkModal },
    { resource: 'volume', component: DockerCreateVolumeModal },
  ])('toggles $resource advanced settings without losing edits', async ({ component }) => {
    const wrapper = mountModal(component)
    const collapse = wrapper.getComponent(NCollapse)
    const toggle = collapse.get('button[aria-expanded]')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(collapse.find('[role="group"]').exists()).toBe(false)

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    clickButton('添加标签')
    await nextTick()
    const labelKey = 'input[placeholder="请输入标签名"]'
    await collapse.get(labelKey).setValue('app')

    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(collapse.getComponent(NTag).text()).toBe('1')

    await toggle.trigger('click')
    expect(collapse.findComponent(NTag).exists()).toBe(false)
    expect(collapse.get<HTMLInputElement>(labelKey).element.value).toBe('app')
  })

  it('only submits supported network switches and previews the same payload', async () => {
    const wrapper = mountModal(DockerCreateNetworkModal)
    await wrapper.get('input[placeholder="请输入网络名称"]').setValue(' app-net ')
    const driver = wrapper.getComponent(NSelect)
    const [internal, attachable, ingress] = wrapper.findAll('[role="switch"]')
    expect(ingress!.attributes('aria-disabled')).toBe('true')
    expect(ingress!.text()).toContain('关')

    driver.vm.$emit('update:value', 'overlay')
    await nextTick()
    await internal!.trigger('click')
    await attachable!.trigger('click')
    await ingress!.trigger('click')
    expect(ingress!.text()).toContain('开')

    driver.vm.$emit('update:value', 'bridge')
    await nextTick()
    expect(ingress!.attributes('aria-checked')).toBe('false')
    expect(internal!.attributes('aria-checked')).toBe('true')

    driver.vm.$emit('update:value', 'host')
    await nextTick()
    for (const toggle of [internal!, attachable!, ingress!]) {
      expect(toggle.attributes('aria-disabled')).toBe('true')
      expect(toggle.attributes('aria-checked')).toBe('false')
    }

    clickButton('命令预览')
    await nextTick()
    expect(wrapper.get('pre').text()).toContain('--driver host')
    expect(wrapper.get('pre').text()).not.toMatch(/--internal|--attachable|--ingress/)
    clickButton('创建')
    expect(wrapper.emitted('submit')).toEqual([
      [
        {
          name: 'app-net',
          driver: 'host',
          internal: false,
          attachable: false,
          ingress: false,
          options: {},
          labels: {},
        },
      ],
    ])
  })

  it('validates volume fields in place, preserves failed drafts, and prevents re-entry', async () => {
    const wrapper = mountModal(DockerCreateVolumeModal)
    const name = wrapper.get('input[placeholder="请输入存储卷名称"]')
    await name.setValue('in-use')
    clickButton('创建')
    await nextTick()
    expect(wrapper.get('[role="alert"]').text()).toContain('已存在')
    expect(wrapper.emitted('submit')).toBeUndefined()

    await name.setValue(' cache ')
    const toggle = wrapper.getComponent(NCollapse).get('button[aria-expanded]')
    await toggle.trigger('click')
    clickButton('添加选项')
    await nextTick()
    await wrapper.get('input[placeholder="请输入选项名"]').setValue('type')
    await toggle.trigger('click')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    clickButton('创建')
    await nextTick()
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('[role="alert"]').text()).toContain('不能为空')
    expect(wrapper.get('input[placeholder="请输入选项值"]').attributes('aria-invalid')).toBe('true')
    expect(wrapper.emitted('submit')).toBeUndefined()
    await wrapper.get('input[placeholder="请输入选项值"]').setValue(' tmpfs ')

    const form = wrapper.get('form')
    clickButton('创建')
    await form.trigger('submit')
    const expected = { name: 'cache', driver: 'local', options: { type: 'tmpfs' }, labels: {} }
    expect(wrapper.emitted('submit')).toEqual([[expected]])

    await wrapper.setProps({ submitting: true })
    const modal = wrapper.getComponent(NModal)
    expect(modal.props()).toMatchObject({
      show: true,
      closable: false,
      maskClosable: false,
      closeOnEsc: false,
    })
    await form.trigger('submit')
    modal.vm.$emit('update:show', false)
    clickButton('取消')
    expect(wrapper.emitted('submit')).toEqual([[expected]])
    expect(wrapper.emitted('update:show')).toBeUndefined()

    await wrapper.setProps({ submitting: false })
    expect((name.element as HTMLInputElement).value).toBe(' cache ')
    clickButton('创建')
    expect(wrapper.emitted('submit')).toEqual([[expected], [expected]])
  })
})
