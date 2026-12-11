import { mount, DOMWrapper } from '@vue/test-utils'
import { NButton, NDropdown, NIcon, NPopover, NTooltip } from 'naive-ui'
import { expect, it, vi } from 'vitest'
import FileActionToolbar from '../FileActionToolbar.vue'

vi.mock('@/stores/settings', () => ({
  useSettingsStore: () => ({ isDark: true }),
}))

it('groups the sort field and direction in one menu and marks both selections', async () => {
  const wrapper = mount(FileActionToolbar, {
    attachTo: document.body,
    props: {
      canCompress: false,
      canExtract: false,
      canPaste: false,
      isUploading: false,
      selectedCount: 0,
      sortDirection: 'asc',
      sortKey: 'name',
      viewMode: 'grid',
    },
    global: { components: { NButton, NDropdown, NIcon, NPopover, NTooltip } },
  })

  try {
    const trigger = wrapper.get('button[aria-label="排序"]')
    await trigger.trigger('click')
    const menu = () => new DOMWrapper(document.body).get('[role="menu"][aria-label="排序"]')
    const options = menu().findAll('[role="menuitemradio"]')
    expect(options.map((option) => option.text())).toEqual(['名称', '大小', '修改时间', '升序', '降序'])
    expect(menu().findAll('[aria-checked="true"]').map((option) => option.text())).toEqual(['名称', '升序'])
    expect(menu().findAll('[aria-checked="true"] svg')).toHaveLength(2)

    await options.find((option) => option.text() === '大小')!.trigger('click')
    expect(wrapper.emitted('update:sortKey')).toEqual([['size']])
    await wrapper.setProps({ sortKey: 'size' })

    await trigger.trigger('click')
    await menu().findAll('[role="menuitemradio"]').find((option) => option.text() === '降序')!.trigger('click')
    expect(wrapper.emitted('toggleSortDirection')).toEqual([[]])
    await wrapper.setProps({ sortDirection: 'desc' })

    await trigger.trigger('click')
    expect(menu().findAll('[aria-checked="true"]').map((option) => option.text())).toEqual(['大小', '降序'])
  } finally {
    wrapper.unmount()
  }
})
