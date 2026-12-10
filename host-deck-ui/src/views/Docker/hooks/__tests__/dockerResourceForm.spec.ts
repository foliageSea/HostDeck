import { describe, expect, it } from 'vitest'
import type { DockerComposeCreatePayload } from '@/api/docker'
import {
  buildCreateNetworkPayload,
  buildCreateVolumePayload,
  buildDockerComposePreview,
  buildDockerNetworkCreatePreview,
  buildDockerVolumeCreatePreview,
  countEnvEntries,
  createInitialNetworkFormState,
  createInitialVolumeFormState,
  deriveComposeProjectName,
  isNetworkSwitchDisabled,
  isValidComposeFileName,
  serializeKeyValueRows,
  validateComposeForm,
  validateComposeYaml,
  validateKeyValueRows,
  validateNetworkForm,
  validateVolumeForm,
} from '../dockerResourceForm'

const composeForm: DockerComposeCreatePayload = {
  projectName: 'my_app-2',
  workingDir: '/srv/my app',
  fileName: 'compose.yaml',
  content: 'services:\n  web:\n    image: nginx:alpine\n',
}

function row(id: string, key: string, value: string) {
  return { id, key, value }
}

describe('Compose forms', () => {
  it.each([
    ['  /srv/..My App.01--///  ', 'my-app-01'],
    ['C:\\work\\Inventory_App\\', 'inventory_app'],
    ['1st-project', '1st-project'],
    [' / ', ''],
    ['/srv/_-.', ''],
  ])('derives a project name from %j', (path, expected) => {
    expect(deriveComposeProjectName(path)).toBe(expected)
  })

  it.each(['docker-compose.yml', ' compose.yaml ', 'staging.v2.YAML'])(
    'accepts a standalone YAML filename: %j',
    (name) => {
      expect(isValidComposeFileName(name)).toBe(true)
    },
  )

  it.each([
    ' ',
    'composeyml',
    'compose#yaml',
    'compose.json',
    'subdir/compose.yml',
    'subdir\\compose.yml',
    'compose\u0000.yaml',
  ])('rejects invalid Compose filenames: %j', (name) => {
    expect(isValidComposeFileName(name)).toBe(false)
  })

  it('accepts a YAML map, including maps using anchors and aliases', () => {
    expect(validateComposeYaml(composeForm.content)).toBeUndefined()
    expect(
      validateComposeYaml('x-common: &common {image: nginx}\nservices: {web: *common}'),
    ).toBeUndefined()
  })

  it.each(['- web', 'nginx', '!!timestamp 2026-01-02', '# only a comment'])(
    'rejects non-map YAML roots: %j',
    (content) => {
      expect(validateComposeYaml(content)).toMatch(/根节点/)
    },
  )

  it('reports empty content and includes the position of YAML syntax errors', () => {
    expect(validateComposeYaml(' \n ')).toMatch(/不能为空/)
    expect(validateComposeYaml('services: [\n')).toMatch(/YAML 语法错误.*第 \d+ 行，第 \d+ 列/)
  })

  it('accepts trim-padded valid form fields and rejects a blank working directory', () => {
    expect(
      validateComposeForm({ ...composeForm, projectName: ' my_app-2 ', fileName: ' compose.yaml ' })
        .valid,
    ).toBe(true)
    for (const workingDir of [' ', 'relative/directory']) {
      expect(validateComposeForm({ ...composeForm, workingDir })).toMatchObject({
        valid: false,
        workingDirError: expect.any(String),
      })
    }
  })

  it.each([' ', 'MyApp', '_app', '-app', 'my.app'])('rejects invalid project names: %j', (name) => {
    expect(validateComposeForm({ ...composeForm, projectName: name })).toMatchObject({
      valid: false,
      projectNameError: expect.any(String),
    })
  })

  it('returns independent filename and YAML errors together', () => {
    expect(
      validateComposeForm({ ...composeForm, fileName: 'compose#yaml', content: '[]' }),
    ).toMatchObject({
      valid: false,
      fileNameError: expect.any(String),
      contentError: expect.any(String),
    })
  })

  it('counts nonblank, noncomment .env lines with mixed line endings', () => {
    expect(countEnvEntries(' # comment\r\n\r\nA=1\n  B=two=three\r\nEMPTY=\n')).toBe(3)
  })

  it.each([
    [true, 'up -d'],
    [false, 'config --quiet'],
  ])(
    'previews Compose with startAfterCreate=%s and an explicit project directory',
    (startAfterCreate, command) => {
      const preview = buildDockerComposePreview({
        ...composeForm,
        workingDir: ' /srv/my app ',
        writeEnvFile: startAfterCreate,
        startAfterCreate,
      })

      expect(preview).toContain('docker compose')
      expect(preview).toContain('-p my_app-2')
      expect(preview).toContain("-f '/srv/my app/compose.yaml'")
      expect(preview).toContain("--project-directory '/srv/my app'")
      expect(preview.endsWith(command)).toBe(true)
      expect(preview.includes('/srv/my app/.env')).toBe(startAfterCreate)
    },
  )
})

describe('Docker key/value rows', () => {
  it('ignores blank rows and reports partial rows and trimmed duplicates by row ID', () => {
    const errors = validateKeyValueRows([
      row('blank', ' ', '\t'),
      row('missing-key', ' ', 'value'),
      row('missing-value', 'key', ' '),
      row('first', ' env ', 'dev'),
      row('duplicate', 'env', 'prod'),
    ])
    expect(errors).toEqual({
      'missing-key': expect.any(String),
      'missing-value': expect.any(String),
      duplicate: expect.stringContaining('env'),
    })
  })

  it('trims complete rows, skips incomplete rows and preserves __proto__ as data', () => {
    const result = serializeKeyValueRows([
      row('type', ' type ', ' nfs '),
      row('missing-key', '', 'ignored'),
      row('missing-value', 'ignored', ' '),
      row('literal-key', ' __proto__ ', ' literal '),
    ])
    expect(Object.entries(result)).toEqual([
      ['type', 'nfs'],
      ['__proto__', 'literal'],
    ])
    expect(JSON.stringify(result)).toContain('"__proto__":"literal"')
  })
})

describe('Docker network forms', () => {
  it('reports duplicate names, missing drivers, and invalid option and label rows', () => {
    const result = validateNetworkForm(
      {
        ...createInitialNetworkFormState(),
        name: ' existing ',
        driver: ' ',
        options: [row('option', 'mtu', '')],
        labels: [row('label', '', 'team')],
      },
      ['existing'],
    )

    expect(result).toMatchObject({
      valid: false,
      nameError: expect.stringContaining('existing'),
      driverError: expect.any(String),
      optionRowErrors: { option: expect.any(String) },
      labelRowErrors: { label: expect.any(String) },
    })
  })

  it.each([
    [' host ', false, false],
    ['none', false, false],
    ['bridge', true, false],
    ['macvlan', true, false],
    ['ipvlan', true, false],
    ['custom', true, false],
    [' overlay ', true, true],
  ])(
    'uses the %j driver to gate network switches in payload and preview',
    (driver, general, ingress) => {
      const state = {
        ...createInitialNetworkFormState(),
        name: ' shared-net ',
        driver,
        internal: true,
        attachable: true,
        ingress: true,
        options: [row('option', ' mtu ', ' 1400 ')],
        labels: [row('label', ' owner ', ' platform team ')],
      }

      expect(isNetworkSwitchDisabled(driver)).toBe(!general)
      expect(buildCreateNetworkPayload(state)).toEqual({
        name: 'shared-net',
        driver: driver.trim(),
        internal: general,
        attachable: general,
        ingress,
        options: { mtu: '1400' },
        labels: { owner: 'platform team' },
      })
      const preview = buildDockerNetworkCreatePreview(state)
      expect(preview).toContain('docker network create')
      expect(preview).toContain('--driver ' + driver.trim())
      expect(preview.includes('--internal')).toBe(general)
      expect(preview.includes('--attachable')).toBe(general)
      expect(preview.includes('--ingress')).toBe(ingress)
      expect(preview).toContain('--opt mtu=1400')
      expect(preview).toContain("--label 'owner=platform team'")
      expect(preview.endsWith('shared-net')).toBe(true)
    },
  )

  it('does not enable overlay switches that the user left off', () => {
    const state = { ...createInitialNetworkFormState(), name: 'shared-net', driver: 'overlay' }
    expect(buildCreateNetworkPayload(state)).toMatchObject({
      internal: false,
      attachable: false,
      ingress: false,
    })
    expect(buildDockerNetworkCreatePreview(state)).not.toMatch(
      /--(?:internal|attachable|ingress)\b/,
    )
  })
})

describe('Docker volume forms', () => {
  it('validates resource names and duplicate labels', () => {
    const state = { ...createInitialVolumeFormState(), name: ' Cache.v1_test-2 ' }
    expect(validateVolumeForm(state).valid).toBe(true)
    expect(validateVolumeForm(state, ['Cache.v1_test-2']).nameError).toContain('Cache.v1_test-2')
    expect(
      validateVolumeForm({
        ...state,
        name: '-bad-name',
        labels: [row('first', 'owner', 'team'), row('duplicate', ' owner ', 'other team')],
      }),
    ).toMatchObject({
      valid: false,
      nameError: expect.any(String),
      labelRowErrors: { duplicate: expect.stringContaining('owner') },
    })
  })

  it('builds a trimmed payload and shell-quotes volume options and labels in the preview', () => {
    const state = {
      ...createInitialVolumeFormState(),
      name: ' data-store ',
      driver: ' local ',
      options: [row('device', ' device ', ' /srv/my data '), row('empty', '', '')],
      labels: [row('owner', ' owner ', " team's data ")],
    }

    expect(buildCreateVolumePayload(state)).toEqual({
      name: 'data-store',
      driver: 'local',
      options: { device: '/srv/my data' },
      labels: { owner: "team's data" },
    })
    expect(buildDockerVolumeCreatePreview(state)).toBe(
      [
        'docker volume create',
        '  --driver local',
        "  --opt 'device=/srv/my data'",
        "  --label 'owner=team'\\''s data'",
        '  data-store',
      ].join(' \\\n'),
    )
  })
})
