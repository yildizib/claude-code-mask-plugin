import { expect, test } from 'claude-code/testing'

test('a stored rule masks the prompt, a pattern rule too', async ($, on) => {
  const store = new Map<string, unknown>()
  on('store.get', (_, e) => ({ value: store.get((e as { key: string }).key) }))
  on('store.set', (_, e) => {
    const { key, value } = e as { key: string; value: unknown }
    store.set(key, value)
    return { value: { isSet: true, version: 1 } }
  })
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.command.run({ command: 'mask', args: 'add ibrahim yıldız -> MÜŞTERİ_1' } as never)
  await $.command.run({ command: 'mask', args: 'add /ABC-\\d+/ -> [PROJE]' } as never)

  const out = await $.prompt.submit({ text: 'İbrahim Yıldız ABC-42 mail a@b.co' } as never)
  expect(out.text).toBe('MÜŞTERİ_1 [PROJE] mail [MASKED:EMAIL]')
})

test('the pane lists a rule and takes a new one, on every surface', async ($, on) => {
  const store = new Map<string, unknown>()
  on('store.get', (_, e) => ({ value: store.get((e as { key: string }).key) }))
  on('store.set', (_, e) => {
    const { key, value } = e as { key: string; value: unknown }
    store.set(key, value)
    return { value: { isSet: true, version: 1 } }
  })
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('ui.open', () => ({ value: { isPlaced: true } }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({
      plugin: 'mask',
      surface,
      component: 'Pane',
      requestId: 'mask',
      props: { title: 'Mask', isFocused: true, bodyColumns: 60, placement: 'dock', scroll: { offset: 0, bodyRows: 20 }, view: {} },
    })
    expect(await ui.find({ type: 'Text', text: /Henüz kural yok|→/ })).toBeDefined()
    const field = await ui.find({ type: 'Input' })
    expect(field).toBeDefined()
    await ui.input({ plugin: 'mask', key: String(field?.key), text: `Proje Atlas ${surface}` })
    expect(await ui.find({ type: 'Text', text: new RegExp(`Proje Atlas ${surface}`) })).toBeDefined()
    await ui.unmount()
  }
})

test('a file with sensitive data asks first; "Vazgeç" drops the prompt', async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'ali@firma.com 0532 123 45 67', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  let asked = ''
  // The dialog is AskUserQuestion's tool call; a dismissed one rejects, which counts as "no".
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    asked = JSON.stringify(e)
    return { deny: 'dismissed' }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.prompt.submit({ text: 'özetle @/tmp/rapor.xlsx' } as never)

  expect(asked).toContain('rapor.xlsx')
  expect(asked).toContain('1 EMAIL')
  expect('drop' in out).toBe(true)
})

test('with NER on, people the local server finds are masked after the rules', { options: { nerPython: '/x/python', nerLabels: 'PER' } }, async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('process.run', (_, e) => {
    const argv = (e as { argv: string[] }).argv
    const out = argv[0] === 'curl' && argv.includes('@-')
      ? JSON.stringify([{ s: 4, e: 15, l: 'PER', p: 0.9 }, { s: 0, e: 4, l: 'ORG', p: 0.99 }])
      : '200'
    return { value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('ui.toast', () => ({ value: undefined }))
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.prompt.submit({ text: 'Koç ibni haldun mail a@b.co' } as never)

  // PER only by default: the ORG span stays, the person and the e-mail go
  expect(out.text).toBe('Koç [MASKED:PERSON] mail [MASKED:EMAIL]')
})

const nerMock = (on: any, text: string) => {
  on('process.run', (_: unknown, e: unknown) => {
    const argv = (e as { argv: string[] }).argv
    const isNer = argv[0] === 'curl' && argv.includes('@-')
    const out = isNer ? JSON.stringify([{ s: 0, e: 12, l: 'PER', p: 0.95 }]) : argv[0] === 'curl' ? '200' : text
    return { value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
}

test('with NER on, shell output is masked for people too', { options: { nerPython: '/x/python' } }, async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', () => ({ value: undefined }))
  nerMock(on, '')
  on('tool.call', () => ({ result: { stdout: 'Ahmet Yılmaz geldi', stderr: '' } }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.tool.call({ tool: 'Bash', command: 'echo hi' })

  expect((out as { result: { stdout: string } }).result.stdout).toBe('[MASKED:PERSON] geldi')
})

test('with NER on, a file with only a name in it still asks first', { options: { nerPython: '/x/python' } }, async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', () => ({ value: undefined }))
  nerMock(on, 'Ahmet Yılmaz geldi')
  let asked = ''
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    asked = JSON.stringify(e)
    return { deny: 'dismissed' }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.prompt.submit({ text: 'bak @/tmp/liste.csv' } as never)

  expect(asked).toContain('1 PERSON')
  expect('drop' in out).toBe(true)
})

test('choosing "Maskeli gönder" hands the model the masked text, never the original', async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', () => ({ value: undefined }))
  on('process.run', () => ({ value: { exitCode: 0, stdout: 'ali@firma.com 2 milyon tl', stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }))
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    const q = (e as { questions: { question: string }[] }).questions[0]?.question ?? ''
    return { result: { questions: (e as { questions: unknown[] }).questions, answers: { [q]: 'Maskeli gönder' } } as never }
  })
  let seen = ''
  on('prompt.submit', (_, e) => {
    seen = JSON.stringify(e)
    return { text: e.text }
  })

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'bak @/tmp/liste.csv' } as never)

  expect(seen).toContain('[MASKED:EMAIL]')
  expect(seen).toContain('[MASKED:AMOUNT]')
  expect(seen).not.toContain('ali@firma.com')
})
