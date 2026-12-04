import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { MAX_FACTS, afterCompactNote, factsSection, newGuard, removeFacts, saveFacts, saveNote, soonNote, soonToast, toCompact } from '../hooks/guard'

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
  const seen = {
    percent: 10,
    breakdown: undefined as unknown,
    weekly: [] as unknown[],
    notes: [] as string[],
    instructions: [] as string[],
    toasts: [] as string[],
    schemas: [] as string[],
    // How many of the next notes the engine refuses.
    deny: 0,
  }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', (_, e) => {
    seen.schemas.push(JSON.stringify(e))

    return { value: {} } as never
  })
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.toast', (_, e) => {
    seen.toasts.push(JSON.stringify(e))

    return { value: undefined } as never
  })
  on('command.run', () => ({}))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'You are Claude.', scope: 'shared' as const }] }))
  on('session.usage', () => ({
    value: { startedAt: 0, context: { window: 200000, percent: seen.percent, breakdown: seen.breakdown }, rateLimits: seen.weekly },
  }) as never)
  on('ui.invalidate', () => ({ value: undefined }) as never)
  on('session.append', (_, e, next) => {
    if (seen.deny > 0) {
      seen.deny -= 1

      return { deny: 'not now' } as never
    }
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

// A reading as the engine sends it with autocompact on: a 400k window that compacts at 367k.
const fill = (percent: number) => ({
  rawMaxTokens: 400000,
  autoCompactThreshold: 367000,
  isAutoCompactEnabled: true,
  categories: [
    { name: 'Messages', tokens: Math.round(3670 * percent), isDeferred: false, kind: 'used', color: 'x' },
    { name: 'Autocompact buffer', tokens: 33000, isDeferred: false, kind: 'buffer', color: 'x' },
  ],
})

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
  seen.breakdown = fill(55)
  await turn($)
  expect(await band($)).toEqual(['Context 55% to autocompact (202k of 367k) | 0 facts saved | /health'])
  expect(seen.notes).toEqual([])

  seen.breakdown = fill(72)
  await turn($)
  await turn($)
  expect(seen.notes.length).toBe(1)
  expect(seen.notes[0]).toContain('70% of the way to autocompact')

  seen.breakdown = fill(88)
  await turn($)
  await turn($)
  expect(seen.notes.length).toBe(2)
  expect(seen.notes[1]).toContain('compact soon')
  expect(await band($)).toEqual(['AUTOCOMPACT SOON: 88% (323k of 367k) | 0 facts saved | /health to see them'])
  expect(seen.toasts.length).toBe(1)
  expect(seen.toasts[0]).toContain('Claude is saving the verified numbers before it compacts.')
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
  expect(String(first.result)).toBe('Saved 1. Not saved "Spend": it needs a label, a value and a source. 1 fact on file.')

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
  seen.breakdown = fill(90)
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
  expect(seen.notes.at(-1)).toContain('Facts on file now (1):\n- Leads: 1,100+ (source: Portfolio report)')
  expect(await band($)).toEqual(['Compacted 1x | 1 fact saved carried over | /health'])

  seen.breakdown = fill(75)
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
  seen.breakdown = fill(72)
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
  expect(texts).toContain('264k used of 367k before it compacts')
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

const pane = ($: Engine) =>
  $.ui.mount({ plugin: 'workbar', component: 'Pane', requestId: 'workbar-health', surface: 'desktop', props: { placement: 'full' } } as never)
const texts = async (ui: Awaited<ReturnType<typeof pane>>) => (await ui.findAll({ type: 'Text' })).map(t => t.text)

test('Context flow shows what is in use, inside Messages, and the heaviest tools, in large text', async ($, on) => {
  const seen = engine(on)
  seen.breakdown = {
    rawMaxTokens: 1000000,
    categories: [
      { name: 'Messages', tokens: 120000, isDeferred: false, kind: 'used', color: 'x' },
      { name: 'MCP tools', tokens: 30000, isDeferred: false, kind: 'used', color: 'x' },
      { name: 'Free space', tokens: 250000, isDeferred: false, kind: 'free', color: 'x' },
      { name: 'Autocompact buffer', tokens: 600000, isDeferred: false, kind: 'buffer', color: 'x' },
    ],
    messageBreakdown: {
      toolCallTokens: 10000,
      toolResultTokens: 80000,
      attachmentTokens: 0,
      assistantMessageTokens: 20000,
      userMessageTokens: 10000,
      redirectedContextTokens: 0,
      unattributedTokens: 0,
      toolCallsByType: [{ name: 'mcp__Facebook_Meta_Ads_Connector__ads_get_ad_entities', callTokens: 1000, resultTokens: 60000 }],
      attachmentsByType: [],
    },
  }
  await start($)
  await turn($)
  const ui = await pane($)
  await ui.press({ key: 'tab-flow' })
  const shown = await texts(ui)
  await ui.unmount()

  expect(shown).toContain('In use')
  expect(shown).toContain('████████████ 120k Messages')
  expect(shown).toContain('████████████ 80k Tool results')
  expect(shown).toContain('████████████ 61k Facebook_Meta_Ads_Connector ads_get_ad_entities')
  expect(shown).toContain('600k Autocompact buffer')
})

test('Path shows each prompt and every step Claude took, and walks between requests', async ($, on) => {
  engine(on)
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('tool.call', () => ({ result: 'x'.repeat(4000) }) as never)
  await start($)
  await $.prompt.submit({ text: 'Audit Client A' } as never)
  await $.tool.call({ tool: 'Read', file_path: '/exports/client-a.csv', tool_use_id: 'a' } as never)
  await $.prompt.submit({ text: 'Now the brief' } as never)
  await $.tool.call({ tool: 'Skill', skill: 'creative-brief', tool_use_id: 'b' } as never)
  await $.tool.call({ tool: 'mcp__Google_Drive__search_files', query: 'Client A briefs', tool_use_id: 'c' } as never)
  const ui = await pane($)
  await ui.press({ key: 'tab-path' })
  let shown = await texts(ui)

  expect(shown).toContain('Request 2 of 2')
  expect(shown).toContain('Now the brief')
  expect(shown).toContain('1. Skill (1k)')
  expect(shown).toContain('2. Google Drive: search files (1k)')
  expect(shown).toContain('Client A briefs')

  await ui.press({ key: 'path-earlier' })
  shown = await texts(ui)
  await ui.unmount()
  expect(shown).toContain('Request 1 of 2')
  expect(shown).toContain('1. Read (1k)')
  expect(shown).toContain('/exports/client-a.csv')
})

const read = (path: string) => ($: Engine, placement = 'full') =>
  $.ui.mount({ plugin: 'workbar', component: 'Pane', requestId: path, surface: 'desktop', props: { placement } } as never)
const health = async ($: Engine) => {
  const ui = await read('workbar-health')($)
  const shown = await texts(ui)
  await ui.unmount()

  return shown
}
const listed = async ($: Engine) => String((await facts($, { action: 'list' })).result)
const save = ($: Engine, ...list: Record<string, unknown>[]) => facts($, { action: 'save', facts: list }).then(r => String(r.result))

test('with no breakdown the percent is called a share of the window, and the notes still go out', async ($, on) => {
  const seen = engine(on)
  await start($)
  seen.percent = 55
  await turn($)
  expect(await band($)).toEqual(['Context 55% of the window | 0 facts saved | /health'])

  seen.percent = 72
  await turn($)
  expect(seen.notes).toEqual([saveNote('window')])
  expect(seen.notes[0]).toContain('The context window is 70% full.')
  expect(seen.notes[0]).not.toContain('autocompact')

  seen.percent = 88
  await turn($)
  expect(seen.notes[1]).toBe(soonNote('window'))
  expect(await band($)).toEqual(['CONTEXT ALMOST FULL: 88% of the window | 0 facts saved | /health to see them'])
  const shown = await health($)
  expect(shown[0]).toBe('88% of the window')
  expect(shown).toContain('Almost full. Saved facts carry over word for word.')
})

test('the engine\'s own autocompact point is used when it reports one', async ($, on) => {
  // No buffer row: the old sum read this as 83% of 200k and never reached the 85% note.
  const reading = {
    rawMaxTokens: 200000,
    autoCompactThreshold: 167000,
    isAutoCompactEnabled: true,
    categories: [{ name: 'Messages', tokens: 166000, isDeferred: false, kind: 'used', color: 'x' }],
  }
  expect(toCompact(reading, 83)).toEqual({ percent: 99, used: 166000, compactAt: 167000, isAuto: true })

  const seen = engine(on)
  seen.breakdown = reading
  await start($)
  await turn($)
  expect(await band($)).toEqual(['AUTOCOMPACT SOON: 99% (166k of 167k) | 0 facts saved | /health to see them'])
  expect(seen.notes).toEqual([soonNote('auto')])
})

test('with autocompact off nothing says it will compact: the band, the pane, the note and the toast say run /compact', async ($, on) => {
  const seen = engine(on)
  const off = (used: number) => ({
    rawMaxTokens: 200000,
    isAutoCompactEnabled: false,
    categories: [
      { name: 'Messages', tokens: used, isDeferred: false, kind: 'used', color: 'x' },
      { name: 'Compact buffer', tokens: 3000, isDeferred: false, kind: 'buffer', color: 'x' },
    ],
  })
  await start($)
  seen.breakdown = off(120000)
  await turn($)
  expect(await band($)).toEqual(['Context 61% full (120k of 197k) | 0 facts saved | /health'])

  seen.breakdown = off(180000)
  await turn($)
  expect(await band($)).toEqual(['Context 91% full (180k of 197k) | 0 facts saved | run /compact soon'])
  expect(seen.notes).toEqual([soonNote('manual')])
  expect(seen.notes[0]).toContain('Autocompact is off, so the person will need to run /compact.')
  expect(seen.notes[0]).not.toContain('compact soon')
  expect(seen.toasts[0]).toContain(soonToast('manual'))
  const shown = await health($)
  expect(shown[0]).toBe('91% full')
  expect(shown).toContain('180k used of 197k. Autocompact is off')
  expect(shown.join(' ')).not.toContain('before it compacts')
  expect(saveNote('manual')).toContain('Autocompact is off')
})

test('a reserve as big as the window, or a row with no token count, gives no made up percent', () => {
  const row = (tokens: unknown, kind: string) => ({ name: kind, tokens, isDeferred: false, kind }) as never
  // The reserve swallows the window: fall back to the share of the window.
  expect(toCompact({ rawMaxTokens: 200000, categories: [row(50000, 'used'), row(200000, 'buffer')] }, 25)).toEqual({
    percent: 25,
    used: null,
    compactAt: null,
    isAuto: true,
  })
  expect(toCompact({ rawMaxTokens: 200000, categories: [row(undefined, 'used'), row(50000, 'used')] }, 25).percent).toBe(25)
  expect(toCompact(undefined, undefined).percent).toBe(null)
})

test('a long turn of tool calls gets the note without waiting for the turn to end', async ($, on) => {
  const seen = engine(on)
  on('tool.call', () => ({ result: 'ok' }) as never)
  await start($)
  seen.breakdown = fill(92)
  for (let i = 0; i < 5; i += 1) await $.tool.call({ tool: 'Read', file_path: '/exports/a.csv', tool_use_id: `r${i}` } as never)

  expect(seen.notes).toEqual([soonNote('auto')])
  expect(await band($)).toEqual(['AUTOCOMPACT SOON: 92% (338k of 367k) | 0 facts saved | /health to see them'])
  // The turn's end does not repeat it.
  await turn($)
  expect(seen.notes.length).toBe(1)
})

test('one very large tool result is checked straight away', async ($, on) => {
  const seen = engine(on)
  on('tool.call', () => ({ result: 'x'.repeat(40000) }) as never)
  await start($)
  seen.breakdown = fill(74)
  await $.tool.call({ tool: 'Read', file_path: '/exports/big.csv', tool_use_id: 'big' } as never)

  expect(seen.notes).toEqual([saveNote('auto')])
})

test('a note the engine refused is sent again at the next check, and the toast waits for it', async ($, on) => {
  const seen = engine(on)
  await start($)
  seen.breakdown = fill(90)
  seen.deny = 1
  await turn($)
  expect(seen.notes).toEqual([])
  expect(seen.toasts).toEqual([])

  await turn($)
  await turn($)
  expect(seen.notes).toEqual([soonNote('auto')])
  expect(seen.toasts.length).toBe(1)
})

test('a summary worked out ahead of time is told the facts too, and counts as no compaction yet', async ($, on) => {
  const seen = engine(on)
  await start($)
  await save($, { label: 'Leads', value: '1,100+', source: 'Portfolio report' })
  seen.breakdown = fill(90)
  await turn($)
  await $.session.compact({ trigger: 'precompute', instructions: 'the plan', messages: [{ role: 'user', text: 'Summary', toolUses: [] }] } as never)

  expect(seen.instructions[0]).toContain('the plan')
  expect(seen.instructions[0]).toContain('Leads: 1,100+ (source: Portfolio report)')
  expect(seen.notes.length).toBe(1)
  expect(await band($)).toEqual(['AUTOCOMPACT SOON: 90% (330k of 367k) | 1 fact saved | /health to see them'])
})

test('after a compaction the pane shows no old token counts', async ($, on) => {
  const seen = engine(on)
  await start($)
  seen.breakdown = fill(82)
  await turn($)
  expect(await health($)).toContain('301k used of 367k before it compacts')
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'Summary', toolUses: [] }] } as never)

  const shown = await health($)
  expect(shown[0]).toBe('No reading yet')
  expect(shown.filter(t => t.includes('used of'))).toEqual([])
})

test('a fact corrected after a compaction: the reminder carries the file as it stands and the section says newer saves win', async ($, on) => {
  const seen = engine(on)
  await start($)
  await save($, { label: '30 day CPL', value: '$37.08', source: 'Ads Manager export', client: 'Client A' })
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'Summary', toolUses: [] }] } as never)
  await save($, { label: '30 day CPL', value: '$36.90', source: 'Corrected export', client: 'Client A' })
  await $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'Summary', toolUses: [] }] } as never)

  expect(seen.notes.at(-1)).toContain('Facts on file now (1):\n- Client A | 30 day CPL: $36.90 (source: Corrected export)')
  expect(seen.notes.at(-1)).not.toContain('$37.08')
  const section = (await compose($)).sections.find(one => one.id === 'workbar:facts')?.text ?? ''
  expect(section).toContain('The list below is the file as it stood at the last compaction, or at the start of the session.')
  expect(section).toContain('Anything you saved, corrected or removed with the tool since then is newer and wins.')
  expect(section).toContain('call the tool with action list')
  expect(section).not.toContain('source of truth')
  expect(afterCompactNote(newGuard())).toContain('Facts on file now (0):\nNone saved yet.')
})

test('a corrected number replaces the old one however the label is punctuated, and the reply names both', async ($, on) => {
  const seen = engine(on)
  await start($)
  await save($, { label: '30 day CPL', value: '$37.08', source: 'Ads Manager export', client: 'Client A' })
  const fixed = await save($, { label: '30-Day CPL.', value: '$36.90', source: 'Corrected export', client: 'client a' })

  expect(fixed).toBe('Saved 1. Replaced Client A | 30 day CPL: $37.08 with $36.90. 1 fact on file.')
  expect(await listed($)).toBe('client a | 30-Day CPL.: $36.90 (source: Corrected export)')
  // The example Claude reads keeps the client out of the label.
  const schema = seen.schemas.find(one => one.includes('"name":"facts"')) ?? ''
  expect(schema).toContain('such as \\"30 day CPL\\". The client goes in client, not here.')
  expect(schema).not.toContain('Client A roofing')
})

test('a near match is never merged: both stay and the reply points at the other one', async ($, on) => {
  engine(on)
  await start($)
  await save($, { label: 'Client A roofing, 30 day CPL', value: '$37.08', source: 'Export' })
  await save($, { label: 'Client A solar, 30 day CPL', value: '$52.10', source: 'Export' })
  const reply = await save($, { label: '30 day CPL', value: '$36.90', source: 'Corrected export', client: 'Client A' })

  expect(reply).toBe(
    'Saved 1. Similar fact still on file: Client A roofing, 30 day CPL: $37.08. Remove it if this corrects it. Similar fact still on file: Client A solar, 30 day CPL: $52.10. Remove it if this corrects it. 3 facts on file.',
  )
  // The same label under another client is a different fact, with no warning.
  expect(await save($, { label: '30 day CPL', value: '$20.00', source: 'Export', client: 'Client B' })).toBe('Saved 1. 4 facts on file.')
  // The same label saved once with no client and once with one may be the same fact.
  await save($, { label: 'Target CPA', value: '$90', source: 'Kickoff call' })
  expect(await save($, { label: 'Target CPA', value: '$85', source: 'Follow up call', client: 'Client B' })).toBe(
    'Saved 1. Similar fact still on file: Target CPA: $90. Remove it if this corrects it. 6 facts on file.',
  )
})

test('a fact too long for the file is refused whole, never cut, and the rest of the call is saved', async ($, on) => {
  engine(on)
  await start($)
  const long = Array.from({ length: 12 }, (_, i) => `Campaign ${i} $1,00${i}.77`).join(', ')
  const reply = await save(
    $,
    { label: 'Spend by campaign', value: long, source: 'Export', client: 'Client A' },
    { label: 'Spend', value: '$12,063.24', source: 'Export', client: 'Client A' },
    { label: 'L'.repeat(121), value: '1', source: 'Export' },
  )

  expect(long.length).toBe(266)
  expect(reply).toBe(
    `Saved 1. Not saved "Spend by campaign": value is 266 characters, limit 200. Save one fact per number. Not saved "${'L'.repeat(40)}": label is 121 characters, limit 120. 1 fact on file.`,
  )
  expect(await listed($)).toBe('Client A | Spend: $12,063.24 (source: Export)')
})

test('a full file refuses a new fact and keeps the oldest, and a correction still goes in', () => {
  let guard = newGuard()
  guard = saveFacts(guard, [{ label: 'Target CPL', value: '$30', source: 'Kickoff call', client: 'Client A' }]).guard
  for (let i = 1; i < MAX_FACTS; i += 1) guard = saveFacts(guard, [{ label: `Campaign ${i} CPL`, value: `$${i}.08`, source: 'Export', client: 'Client A' }]).guard
  expect(guard.facts.length).toBe(MAX_FACTS)

  const over = saveFacts(guard, [{ label: 'New metric', value: '5', source: 'Export', client: 'Client A' }])
  expect(over.reply).toBe('Nothing saved. Not saved (file is full at 300): New metric. Remove facts you no longer need, then save again. 300 facts on file.')
  expect(over.guard.facts[0]?.label).toBe('Target CPL')
  expect(over.guard.facts.length).toBe(MAX_FACTS)

  const fixed = saveFacts(over.guard, [{ label: 'Target CPL', value: '$28', source: 'Follow up call', client: 'Client A' }])
  expect(fixed.reply).toBe('Saved 1. Replaced Client A | Target CPL: $30 with $28. 300 facts on file.')
  const freed = removeFacts(fixed.guard, ['Campaign 1 CPL'], 'Client A').guard
  expect(saveFacts(freed, [{ label: 'New metric', value: '5', source: 'Export', client: 'Client A' }]).reply).toBe('Saved 1. 300 facts on file.')
})

test('only text and numbers go on file, with colour codes and hidden characters taken out', async ($, on) => {
  engine(on)
  await start($)
  const reply = await save(
    $,
    { label: 'Object', value: { a: 1 }, source: 'Export' },
    { label: 'List', value: '1', source: ['a', 'b'] },
    { label: 'CPL\u001b[31m\u200b\u0007', value: 42.5, source: 'Export\nof\tSep 23', client: 'Client A' },
    { label: 'CPL (source: export)', value: '1', source: 'Export' },
    { label: 'Spend', value: '1', source: 'Export', client: 'Client A | Client B' },
    { label: 'Split', value: 'Leads 40 | Spend $1,200 (source: sheet)', source: 'Export' },
  )

  expect(reply).toBe(
    'Saved 2. Not saved "Object": value must be text or a number. Not saved "List": source must be text or a number. Not saved "CPL (source: export)": the label cannot hold "(source:". Put the source in source. Not saved "Spend": the client cannot hold " | ". 2 facts on file.',
  )
  expect(await listed($)).toBe('Client A | CPL: 42.5 (source: Export of Sep 23)\nSplit: Leads 40 | Spend $1,200 (source: sheet) (source: Export)')
})

test('an unknown action changes nothing, a remove says which client holds the label, and counts are true', async ($, on) => {
  engine(on)
  await start($)
  expect(String((await facts($, { action: 'delete', facts: [{ label: 'CPL', value: '1', source: 'Export' }] })).result)).toBe(
    'Unknown action. Nothing changed. Use save, remove or list.',
  )
  expect(await listed($)).toBe('No facts on file.')

  expect(await save($, { label: 'CPL', value: '1', source: 'Export', client: 'Client A' }, { label: 'cpl', value: '2', source: 'Export', client: 'Client A' })).toBe(
    'Saved 1. Replaced Client A | CPL: 1 with 2. 1 fact on file.',
  )
  expect(String((await facts($, { action: 'remove', labels: ['CPL', 'ROAS'] })).result)).toBe(
    'Removed 0. "CPL" is on file under Client A. Pass that client to remove it. Not on file: "ROAS". 1 fact on file.',
  )
  expect(String((await facts($, { action: 'remove', labels: ['C.P.L'], client: 'client a' })).result)).toBe('Removed 0. Not on file: "C.P.L". 1 fact on file.')
  expect(String((await facts($, { action: 'remove', labels: ['cpl.'], client: 'client a' })).result)).toBe('Removed 1. 0 facts on file.')
  expect(saveFacts(newGuard(), []).reply).toBe('Nothing saved: each fact needs a label, a value and a source.')
})

test('past 40 facts the Overview says how many it shows and where the rest are', async ($, on) => {
  engine(on)
  await start($)
  await facts($, { action: 'save', facts: Array.from({ length: 45 }, (_, i) => ({ label: `metric ${i}`, value: `${i}`, source: 'export' })) })
  const shown = await health($)

  expect(shown).toContain('Saved facts: 45')
  expect(shown).toContain('Showing the newest 40 of 45. /facts lists all.')
  expect(shown.filter(t => t.startsWith('metric')).length).toBe(40)
  expect(shown).not.toContain('metric 4: 4 (source: export)')
})

test('what the guard tells Claude and the person uses no semicolon and no dash as punctuation', () => {
  const said = [
    factsSection(newGuard()),
    afterCompactNote(newGuard()),
    ...(['auto', 'manual', 'window'] as const).flatMap(mode => [saveNote(mode), soonNote(mode), soonToast(mode)]),
    saveFacts(newGuard(), [{ label: 'L'.repeat(121), value: { a: 1 }, source: 'x' }, { label: 'a (source: b)', value: '1', source: 'x' }, { label: 'a', value: '1', source: 'x', client: 'a | b' }]).reply,
    removeFacts(newGuard(), ['x'], '').reply,
  ]
  for (const text of said) expect(/;|\s-\s|--|\u2014|\u2013/.test(text)).toBe(false)
})
