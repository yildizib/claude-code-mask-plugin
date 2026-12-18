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
  await $.command.run({ command: 'mask', args: 'add ali veli -> MÜŞTERİ_1' } as never)
  await $.command.run({ command: 'mask', args: 'add /ABC-\\d+/ -> [PROJE]' } as never)

  const out = await $.prompt.submit({ text: 'Ali Veli ABC-42 mail a@b.co' } as never)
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

test('with the local model on, people it finds are masked after the rules', { options: { llmModel: 'gemma4:e2b' } }, async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', () => ({ value: undefined }))
  llmMock(on, ['kemal aksoy'], '')
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.prompt.submit({ text: 'Koç kemal aksoy mail a@b.co' } as never)

  // PER only by default: the ORG span stays, the person and the e-mail go
  expect(out.text).toBe('Koç [MASKED:PERSON] mail [MASKED:EMAIL]')
})

// curl to Ollama answers with `people`; any other process (the file extractor) answers `text`.
const llmMock = (on: any, people: string[], text: string) => {
  on('process.run', (_: unknown, e: unknown) => {
    const argv = (e as { argv: string[] }).argv
    const out = argv[0] === 'curl'
      ? JSON.stringify({ message: { content: JSON.stringify({ items: people.map(text => ({ text, type: 'PERSON' })) }) } })
      : text
    return { value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
}

test('with the local model on, shell output is masked for people too', { options: { llmModel: 'gemma4:e2b' } }, async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', () => ({ value: undefined }))
  llmMock(on, ['Ahmet Yılmaz'], '')
  on('tool.call', () => ({ result: { stdout: 'Ahmet Yılmaz geldi', stderr: '' } }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.tool.call({ tool: 'Bash', command: 'echo hi' })

  expect((out as { result: { stdout: string } }).result.stdout).toBe('[MASKED:PERSON] geldi')
})

test('with the local model on, a file with only a name in it still asks first', { options: { llmModel: 'gemma4:e2b' } }, async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('ui.toast', () => ({ value: undefined }))
  llmMock(on, ['Ahmet Yılmaz'], 'Ahmet Yılmaz geldi')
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

test('the model gets the skill file plus the person\'s extra rules', { options: { llmModel: 'gemma4:e2b', llmGuide: 'Müşterilerimiz: Atlas Lojistik' } }, async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('fs.read', () => ({ value: 'SKILL-METNI' }))
  let sent = ''
  on('process.run', (_, e) => {
    sent = JSON.stringify(e)
    const reply = { message: { content: JSON.stringify({ items: [{ text: 'Atlas Lojistik', type: 'CUSTOMER' }] }) } }
    return { value: { exitCode: 0, stdout: JSON.stringify(reply), stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.prompt.submit({ text: 'Atlas Lojistik faturası' } as never)

  expect(sent).toContain('SKILL-METNI')
  expect(sent).toContain('Müşterilerimiz: Atlas Lojistik')
  expect(out.text).toBe('[MASKED:CUSTOMER] faturası')
})

const pictureMock = (on: any, ocrText: string) => {
  on('process.run', (_: unknown, e: unknown) => {
    const raw = JSON.stringify(e)
    const argv = (e as { argv: string[] }).argv
    const out = argv[0] === 'curl'
      ? JSON.stringify({ message: { content: raw.includes('images') ? ocrText : JSON.stringify({ items: [] }) } })
      : 'QUJD' // base64 of the picture file
    return { value: { exitCode: 0, stdout: out, stderr: '', isStdoutTruncated: false, isStderrTruncated: false } }
  })
}

test('a picture with sensitive text asks first (vision model reads it)', { options: { llmModel: 'gemma4:e2b' } }, async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  pictureMock(on, 'Tel: 0532 123 45 67 ali@firma.com')
  let asked = ''
  on('tool.call', { tool: 'AskUserQuestion' }, (_, e) => {
    asked = JSON.stringify(e)
    return { deny: 'dismissed' }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.prompt.submit({ text: 'bu ekran görüntüsüne bak @/tmp/foto.png' } as never)

  expect(asked).toContain('foto.png')
  expect(asked).toContain('1 PHONE')
  expect(asked).toContain('maskelenemez') // a picture cannot be masked: only send as is or cancel
  expect('drop' in out).toBe(true)
})

test('a picture with nothing sensitive goes through without a question', { options: { llmModel: 'gemma4:e2b' } }, async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('ui.toast', () => ({ value: undefined }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  pictureMock(on, 'Toplanti 12:30. Surum 2.1.352.')
  let asked = ''
  on('tool.call', { tool: 'AskUserQuestion' }, () => {
    asked = 'asked'
    return { deny: 'dismissed' }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  const out = await $.prompt.submit({ text: 'bak @/tmp/temiz.png' } as never)

  expect(asked).toBe('')
  expect('drop' in out).toBe(false)
})

test('without the local model a picture cannot be read, so it passes unchecked', async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('store.set', () => ({ value: { isSet: true, version: 1 } }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  pictureMock(on, 'ali@firma.com')
  let asked = ''
  on('tool.call', { tool: 'AskUserQuestion' }, () => {
    asked = 'asked'
    return { deny: 'dismissed' }
  })
  on('prompt.submit', (_, e) => ({ text: e.text }))

  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  await $.prompt.submit({ text: 'bak @/tmp/foto.png' } as never)

  expect(asked).toBe('')
})

test('invoice blocks, labelled names, addresses and ids are masked', async ($, on) => {
  on('store.get', () => ({ value: undefined }))
  on('command.register', () => ({ value: { command: 'mask' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })

  const text = [
    'FATURA SAH?B?',
    '?brahim YILDIZ',
    'didim',
    'aydin, Aydin 09275',
    'VERG? B?LG?LER?',
    'Ad Soyad: Ali Veli size borç',
    'Adres: Atatürk Mah. 12. Sok. No 4 Kadıköy',
    'Nuh Kuyusu Cad. No: 219/4',
    'Abone no: 12345678',
    'kullanıcı adı: staj01',
    'Müşteri tarafında görüşme yapıldı.',
  ].join('\n')
  const out = await $.prompt.submit({ text } as never)
  expect(out.text).toBe(
    [
      'FATURA SAH?B?',
      '[MASKED:CONTACT]',
      'VERG? B?LG?LER?',
      'Ad Soyad: [MASKED:PERSON] size borç',
      'Adres: [MASKED:ADDRESS]',
      '[MASKED:ADDRESS]',
      'Abone no: [MASKED:ID]',
      'kullanıcı adı: [MASKED:USER]',
      'Müşteri tarafında görüşme yapıldı.',
    ].join('\n'),
  )
})
