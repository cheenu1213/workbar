import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import type { PathRequest } from '../types'

import { detailOf, mask, startRequest, startsRequest, tokensOf } from '../hooks/path'

const PANE = 'workbar-health'

// Stands for the engine. It counts the opens of Session health and records every state write.
const engine = (on: On) => {
  const seen = {
    opens: [] as { id: string; placement?: string }[],
    closes: [] as { id: string; origin?: { kind: string } }[],
    writes: [] as { key: string; lasts?: string }[],
    path: [] as PathRequest[],
  }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', () => ({ value: {} }) as never)
  on('command.register', () => ({ value: undefined }) as never)
  on('command.run', () => ({}))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))
  on('ui.toast', () => ({ value: undefined }) as never)
  on('ui.open', (_, e) => {
    seen.opens.push(e as never)

    return { value: { isPlaced: true } } as never
  })
  on('ui.close', (_, e) => {
    seen.closes.push(e as never)

    return { value: undefined } as never
  })
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000, percent: 10 }, rateLimits: [] } }) as never)
  on('state.set', (_, e, next) => {
    const write = e as unknown as { key: string; lasts?: string; value: { value: PathRequest[] } }
    seen.writes.push({ key: write.key, lasts: write.lasts })
    if (write.key === 'path') seen.path = write.value.value

    return next(e)
  })

  return seen
}

const start = ($: Engine, surface: string | null = 'terminal', isInteractive = true) => $.session.start({ cwd: '/', surface, isInteractive } as never)
const submit = ($: Engine, input: Record<string, unknown>) => $.prompt.submit(input as never)
const call = ($: Engine, input: Record<string, unknown>) => $.tool.call(input as never)
const mount = ($: Engine, placement = 'dock') =>
  $.ui.mount({ plugin: 'workbar', component: 'Pane', requestId: PANE, surface: 'desktop', props: { placement } } as never)
const shownPath = async ($: Engine) => {
  const ui = await mount($)
  await ui.press({ key: 'tab-path' })
  const texts = (await ui.findAll({ type: 'Text' })).map(t => t.text)
  await ui.unmount()

  return texts
}

test('Session health opens at the start of a session a person can see, and not in a run with no screen', async ($, on) => {
  const seen = engine(on)
  mock.store(on)

  await start($, null, false)
  expect(seen.opens.length).toBe(0)
  await start($, 'terminal', false)
  expect(seen.opens.length).toBe(0)
  await start($, null, true)
  expect(seen.opens.length).toBe(0)

  await start($, 'terminal', true)
  expect(seen.opens.length).toBe(1)
  expect(seen.opens[0]?.id).toBe(PANE)
  expect(seen.opens[0]?.placement).toBe(undefined)
})

test('a store that cannot be read still lets Session health open', async ($, on) => {
  const seen = engine(on)

  await start($)
  expect(seen.opens.length).toBe(1)
})

test('Keep closed closes Session health and keeps it closed in later sessions until /health', async ($, on) => {
  const seen = engine(on)
  mock.store(on)

  await start($)
  expect(seen.opens.length).toBe(1)

  const ui = await mount($)
  expect((await ui.findAll({ type: 'Text' })).map(t => t.text)).toContain('Closes this pane in every new session. Type /health to bring it back.')
  await ui.press({ key: 'keep-closed' })
  await ui.unmount()
  expect(seen.closes.map(c => c.id)).toEqual([PANE])
  await start($)
  await start($)
  expect(seen.opens.length).toBe(1)

  await $.command.run({ command: 'workbar:health', args: '' } as never)
  expect(seen.opens.length).toBe(2)
  expect(seen.opens[1]?.placement).toBe('full')
  await start($)
  expect(seen.opens.length).toBe(3)
})

test('the small form of Session health has no Keep closed button', async ($, on) => {
  const seen = engine(on)
  mock.store(on)
  await start($)

  const ui = await mount($, 'widget')
  expect(await ui.find({ key: 'keep-closed' })).toBe(undefined)
  await ui.unmount()
})

test('a session that starts with Keep closed on file does not open Session health', async ($, on) => {
  const seen = engine(on)
  mock.store(on, { 'health-closed': true })

  await start($)
  expect(seen.opens.length).toBe(0)
})

test('a secret in a command or a prompt is hidden before it is stored', async ($, on) => {
  const seen = engine(on)
  on('tool.call', () => ({ result: 'ok' }) as never)
  await start($)
  await submit($, { text: 'Audit Client A, CPL target $45, login pw hunter2' })
  await call($, { tool: 'Bash', command: 'curl -H "Authorization: Bearer sk-live-123" https://x', tool_use_id: 'a' })
  await call($, { tool: 'Bash', command: 'deploy --api-key=abc123 --password "two words" https://bob:s3cret@host/x', tool_use_id: 'b' })

  const stored = JSON.stringify(seen.path)
  for (const secret of ['sk-live-123', 'hunter2', 'abc123', 'two words', 's3cret']) expect(stored.includes(secret)).toBe(false)
  expect(stored).toContain('Audit Client A, CPL target $45, login pw ***')
  expect(stored).toContain('Bearer ***')

  const shown = (await shownPath($)).join('\n')
  expect(shown.includes('sk-live-123')).toBe(false)
  expect(shown.includes('hunter2')).toBe(false)
})

test('the mask hides tokens and keeps ordinary words, file names and money', () => {
  expect(mask('token: abcdef and SECRET=xyz')).toBe('token: *** and SECRET=***')
  expect(mask('export OPENAI_API_KEY=sk-proj-abcdef123456')).toBe('export OPENAI_API_KEY=***')
  expect(mask('use sk-live-abcdef123 now')).toBe('use *** now')
  expect(mask(`hash ${'a1b2c3d4'.repeat(5)} done`)).toBe('hash *** done')
  expect(mask('password is tiger and pwd=lion')).toBe('password is *** and pwd=***')

  const plain = 'Read /exports/client-a-weekly-review-2026-12-04-final-numbers.csv for Client A, spend $1,240.50, CPL $37.08'
  expect(mask(plain)).toBe(plain)
  expect(mask('Check the keyword report and the tokens used')).toBe('Check the keyword report and the tokens used')
})

test('a secret that the cut would split is still hidden whole', () => {
  const list = startRequest([], `${'word '.repeat(24)}${'a1b2c3d4'.repeat(5)}`)

  expect(list[0]?.prompt.includes('a1b2')).toBe(false)
  expect(list[0]?.prompt.endsWith('***')).toBe(true)
})

test('a call with no description, file, query, link, skill, command or prompt gets no detail line', async ($, on) => {
  const seen = engine(on)
  on('tool.call', () => ({ result: 'ok' }) as never)
  await start($)
  await submit($, { text: 'Send the report' })
  await call($, { tool: 'mcp__Gmail__send_message', to: ['someone'], tool_use_id: 'a' })
  await call($, { tool: 'TaskList', tool_use_id: 'b' })
  await call($, { tool_use_id: 'toolu_zz', tool: 'mcp__Gmail__send_message', body: 'the private body of a message' })
  await call($, { tool: 'Read', file_path: '/exports/client-a.csv', tool_use_id: 'c' })

  const steps = (seen.path)[0]?.steps ?? []
  expect(steps.map(s => s.detail)).toEqual(['', '', '', '/exports/client-a.csv'])
  expect(steps.map(s => s.tool)).toEqual(['Gmail: send message', 'TaskList', 'Gmail: send message', 'Read'])
  expect(detailOf({ tool: 'X', tool_use_id: 'toolu_1', body: 'private' })).toBe('')
  expect((await shownPath($)).join('\n').includes('private body')).toBe(false)
})

test('a step counts the text Claude read once, and a screenshot is not counted by its data', async ($, on) => {
  const seen = engine(on)
  let answer: unknown = { ref: 1, result: { file: { content: 'y'.repeat(4000) } }, text: 'y'.repeat(4000) }
  on('tool.call', () => answer as never)
  await start($)
  await submit($, { text: 'Read two files' })
  await call($, { tool: 'Read', file_path: '/notes.txt', tool_use_id: 'a' })
  answer = { result: { content: [{ type: 'image', source: { type: 'base64', data: 'A'.repeat(400000) } }] } }
  await call($, { tool: 'Read', file_path: '/shot.png', tool_use_id: 'b' })

  const steps = (seen.path)[0]?.steps ?? []
  expect(steps[0]?.tokens).toBe(1000)
  expect((steps[1]?.tokens ?? 0) < 100).toBe(true)
  expect(await shownPath($)).toContain('2 steps, about 1k tokens brought back')

  expect(tokensOf({ result: 'x'.repeat(4000) })).toBe(1000)
  expect(tokensOf('x'.repeat(40))).toBe(10)
  expect(tokensOf(undefined)).toBe(0)
  expect(tokensOf({ deny: 'no' }) < 10).toBe(true)
})

test('a long prompt that ends in an emoji is cut without a broken character', async ($, on) => {
  const seen = engine(on)
  await start($)
  await submit($, { text: `${'a '.repeat(69)}\u{1F600}tail` })

  const prompt = (seen.path)[0]?.prompt ?? ''
  expect(prompt.endsWith('…')).toBe(true)
  expect(prompt.length <= 140).toBe(true)
  expect(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(prompt)).toBe(false)
  expect((await shownPath($)).join('\n').includes('�')).toBe(false)
})

test('only the prompts of the person start a request on the Path', async ($, on) => {
  const seen = engine(on)
  on('tool.call', () => ({ result: 'x' }) as never)
  await start($)
  await submit($, { text: 'Audit Client A', origin: { kind: 'composer' } })
  await call($, { tool: 'Read', file_path: 'one.csv', tool_use_id: 'a' })
  await submit($, { text: '<task-notification> background shell done', origin: { kind: 'task-notification' } })
  await submit($, { text: 'the nightly check', origin: { kind: 'scheduled-trigger' } })
  await submit($, { text: 'another plugin says hello', origin: { kind: 'plugin', name: 'other' } })
  await submit($, { text: '/health', command: { name: 'health', args: '' }, origin: { kind: 'composer' } })
  await submit($, { text: '/facts', command: { name: 'workbar:facts', args: '' }, origin: { kind: 'composer' } })
  await submit($, { text: '/bar-off', command: { name: 'bar-off', args: '' }, origin: { kind: 'composer' } })
  await call($, { tool: 'Read', file_path: 'two.csv', tool_use_id: 'b' })

  let list = seen.path
  expect(list.map(r => r.prompt)).toEqual(['Audit Client A'])
  expect(list[0]?.steps.map(s => s.detail)).toEqual(['one.csv', 'two.csv'])

  await submit($, { text: 'from my phone', origin: { kind: 'bridge' } })
  await submit($, { text: 'from a script', origin: { kind: 'sdk' } })
  await submit($, { text: 'sent as my own words', origin: { kind: 'plugin', name: 'other', asUser: true } })
  await submit($, { text: '/audit Client B', command: { name: 'audit', args: 'Client B' }, origin: { kind: 'composer' } })
  await submit($, { text: 'no origin at all' })
  list = seen.path
  expect(list.map(r => r.prompt)).toEqual(['Audit Client A', 'from my phone', 'from a script', 'sent as my own words', '/audit Client B', 'no origin at all'])

  expect(startsRequest({ kind: 'channel' })).toBe(false)
  expect(startsRequest({ kind: 'unclassified' })).toBe(true)
})

test('the Path is kept for the running session only, never with the transcript', async ($, on) => {
  const seen = engine(on)
  on('tool.call', () => ({ result: 'x' }) as never)
  await start($)
  await submit($, { text: 'Audit Client A' })
  await call($, { tool: 'Read', file_path: 'one.csv', tool_use_id: 'a' })
  await shownPath($)

  const kept = seen.writes.filter(w => w.key === 'path' || w.key === 'view')
  expect(kept.some(w => w.key === 'path')).toBe(true)
  expect(kept.some(w => w.key === 'view')).toBe(true)
  expect(kept.every(w => w.lasts === undefined)).toBe(true)
})
