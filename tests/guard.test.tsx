import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const FACTS = 'mcp__workbar__facts'
const BAND = {
  plugin: 'workbar',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
    rows: [],
  },
} as const

// Stands for the engine, with a context fill the test sets and a record of what was appended
// and what the summarizer was told.
const engine = (on: On) => {
  const seen = { percent: 10, breakdown: undefined as unknown, weekly: [] as unknown[], notes: [] as string[], instructions: [] as string[] }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', () => ({ value: {} }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.toast', () => ({ value: undefined }) as never)
  on('command.run', () => ({}))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'You are Claude.', scope: 'shared' as const }] }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000, percent: seen.percent, breakdown: seen.breakdown }, rateLimits: seen.weekly },
  }) as never)
  on('ui.invalidate', () => ({ value: undefined }) as never)
  on('session.append', (_, e, next) => {
    const block = (e as unknown as { message: { content: { text: string }[] } }).message.content[0]
    seen.notes.push(block?.text ?? '')

    return next(e)
  })
  on('session.compact', (_, e) => {
    seen.instructions.push(e.instructions ?? '')

    return { messages: e.messages } as never
  })

  return seen
}

const start = ($: Engine) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
const turn = ($: Engine) => $.turn.complete({ turnId: 't1', reason: 'answer', answer: '', durationMs: 0, isAborted: false })
const facts = ($: Engine, input: Record<string, unknown>) => $.tool.run({ tool: FACTS, ...input } as never)
const band = async ($: Engine) => {
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const found = await ui.findAll({ type: 'Text' })
  await ui.unmount()

  return found.map(t => t.text)
}
const compose = ($: Engine) =>
  $.prompt.compose({
    model: 'claude-opus-5-5',
    promptModel: 'claude-opus-5-5',
    surfaces: ['desktop'],
    tools: [FACTS],
    outputStyle: null,
    traits: [],
  } as never)

test('a short session shows nothing and tells Claude nothing', async ($, on) => {
  const seen = engine(on)
  await start($)
  await turn($)

  expect(await band($)).toEqual([])
  expect(seen.notes).toEqual([])
})

test('at 70% and 85% Claude is told once each to save what is missing, and the band says so', async ($, on) => {
  const seen = engine(on)
  await start($)
  seen.percent = 55
  await turn($)
  expect(await band($)).toEqual(['Context 55% to autocompact | 0 facts saved | /health'])
  expect(seen.notes).toEqual([])

  seen.percent = 72
  await turn($)
  await turn($)
  expect(seen.notes.length).toBe(1)
  expect(seen.notes[0]).toContain('70% of the way to autocompact')

  seen.percent = 88
  await turn($)
  await turn($)
  expect(seen.notes.length).toBe(2)
  expect(seen.notes[1]).toContain('compact soon')
  expect(await band($)).toEqual(['AUTOCOMPACT SOON: 88% | 0 facts saved | /health to see them'])
})

test('saved facts are kept word for word, a corrected one replaces the old, and a fact needs a source', async ($, on) => {
  engine(on)
  await start($)
  const first = await facts($, {
    action: 'save',
    facts: [
      { label: '30 day CPL', value: '$37.08', source: 'Ads Manager export', client: 'Client A' },
      { label: 'Spend', value: '$1,297.77', source: '', client: 'Client A' },
    ],
  })
  expect(String(first.result)).toBe('Saved 1. 1 facts on file.')

  await facts($, { action: 'save', facts: [{ label: '30 day CPL', value: '$36.90', source: 'Corrected export', client: 'Client A' }] })
  const list = await facts($, { action: 'list' })
  expect(String(list.result)).toBe('Client A | 30 day CPL: $36.90 (source: Corrected export)')

  const composed = await compose($)
  const section = composed.sections.find(one => one.id === 'workbar:facts')
  expect(section?.text).toContain('Client A | 30 day CPL: $36.90 (source: Corrected export)')
  expect(section?.text).toContain('Never fill it from memory.')
})

test('a compaction tells the summarizer to keep the facts exact, then reminds Claude and resets the warnings', async ($, on) => {
  const seen = engine(on)
  await start($)
  await facts($, { action: 'save', facts: [{ label: 'Leads', value: '1,100+', source: 'Portfolio report', client: '' }] })
  seen.percent = 90
  await turn($)
  expect(seen.notes.length).toBe(1)

  await $.session.compact({
    trigger: 'manual',
    instructions: 'the plan',
    messages: [{ role: 'user', text: 'Summary', toolUses: [] }],
  } as never)
  expect(seen.instructions[0]).toContain('the plan')
  expect(seen.instructions[0]).toContain('Leads: 1,100+ (source: Portfolio report)')
  expect(seen.notes.at(-1)).toContain('just compacted')
  expect(await band($)).toEqual(['Compacted 1x | 1 fact saved carried over | /health'])

  seen.percent = 75
  await turn($)
  expect(seen.notes.at(-1)).toContain('70% of the way to autocompact')
})

test('/facts lists them for the person only', async ($, on) => {
  engine(on)
  await start($)
  await facts($, { action: 'save', facts: [{ label: 'ROAS', value: '4.6x', source: 'Shopify and Ads Manager', client: 'Store' }] })
  const shown = await $.command.run({ command: 'workbar:facts', args: '' } as never)

  expect(shown.text).toBe('Saved facts (1):\n* Store | ROAS: 4.6x (source: Shopify and Ads Manager)')
  expect(shown.isTextDisplayOnly).toBe(true)
})

test('Session health draws the fill, the status and the facts in large text', async ($, on) => {
  const seen = engine(on)
  await start($)
  await facts($, { action: 'save', facts: [{ label: 'CPL', value: '$28.77', source: '30 day report', client: 'Client D' }] })
  seen.percent = 72
  await turn($)
  const ui = await $.ui.mount({
    plugin: 'workbar',
    component: 'Pane',
    requestId: 'workbar-health',
    surface: 'desktop',
    props: { placement: 'dock' },
  } as never)
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()

  expect(texts[0]).toBe('72% to autocompact')
  expect(texts).toContain('Getting long. Claude is saving verified numbers.')
  expect(texts).toContain('Client D | CPL: $28.77 (source: 30 day report)')
})

test('the fill is measured toward autocompact, not the whole window', async ($, on) => {
  const seen = engine(on)
  // A 1M window with autocompact near 400k: 600k is held back as the reserve.
  seen.percent = 30
  seen.breakdown = {
    rawMaxTokens: 1000000,
    categories: [
      { name: 'Messages', tokens: 280000, isDeferred: false, kind: 'used', color: 'x' },
      { name: 'MCP tools', tokens: 20000, isDeferred: false, kind: 'used', color: 'x' },
      { name: 'Free space', tokens: 100000, isDeferred: false, kind: 'free', color: 'x' },
      { name: 'Autocompact buffer', tokens: 600000, isDeferred: false, kind: 'buffer', color: 'x' },
    ],
  }
  seen.weekly = [{ kind: 'seven_day', percentUsed: 41 }]
  await start($)
  await turn($)

  expect(await band($)).toEqual(['Context 75% to autocompact (300k of 400k) | 0 facts saved | /health'])
  expect(seen.notes[0]).toContain('70% of the way to autocompact')
})
