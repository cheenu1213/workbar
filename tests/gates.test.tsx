import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { apply } from '../hooks/actions'
import { afterCompactNote, newGuard } from '../hooks/guard'

// What counts as the person's answer, what a start may jump over, and what /bar-off holds off.

const BAND = {
  plugin: 'workbar',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {}, rows: [] },
} as const
const TOOL = 'mcp__workbar__progress'

// Stands for the engine. The test sets what a question card resolves to, and how many of the
// next appended notes the engine refuses.
const engine = (on: On) => {
  const seen = { card: { result: 'answered' } as unknown, notes: [] as string[], deny: 0 }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', () => ({ value: {} }) as never)
  on('command.run', () => ({}))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.compose', () => ({ sections: [] }))
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('ui.toast', () => ({ value: undefined }) as never)
  on('session.compact', (_, e) => ({ messages: e.messages }) as never)
  on('session.append', (_, e, next) => {
    if (seen.deny > 0) {
      seen.deny -= 1

      return { deny: 'not now' } as never
    }
    seen.notes.push((e as unknown as { message: { content: { text: string }[] } }).message.content[0]?.text ?? '')

    return next(e)
  })
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000, percent: 10 }, rateLimits: [] } }) as never)
  on('tool.call', () => seen.card as never)

  return seen
}
const start = ($: Engine) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
const command = ($: Engine, name: string, args: string) => $.command.run({ command: `workbar:${name}`, args } as never)
const progress = async ($: Engine, input: Record<string, unknown>) => (await $.tool.run({ tool: TOOL, ...input } as never)) as { result: string }
const reply = ($: Engine, text: string) => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
const turnEnds = ($: Engine) => $.turn.complete({ turnId: 't1', reason: 'answer', answer: '', durationMs: 0, isAborted: false })
const ask = ($: Engine) => $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Approve?', header: 'Approve' }] } as never)
const compact = ($: Engine) => $.session.compact({ trigger: 'auto', messages: [{ role: 'user', text: 'Summary', toolUses: [] }] } as never)
const line = async ($: Engine) => {
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const found = await ui.find({ type: 'Text' })
  await ui.unmount()

  return found?.text
}
// /edit, Intake done, and the cut list asked for.
const heldAtRoughCut = async ($: Engine) => {
  await start($)
  await command($, 'edit', 'Client C')
  await progress($, { action: 'done' })
  await progress($, { action: 'wait' })
}

// A question card that was not really answered.

const NOT_AN_ANSWER: [string, unknown][] = [
  ['refused', { deny: 'no' }],
  ['failed', { result: 'interrupted', isError: true }],
  ['closed by itself while the person was away', { result: { answers: {}, afkTimeoutMs: 60000 } }],
  ['a request for more questions', { result: { answers: {}, followUp: true } }],
]

for (const [what, card] of NOT_AN_ANSWER) {
  test(`a question card that was ${what} does not pass an approval`, async ($, on) => {
    const seen = engine(on)
    await heldAtRoughCut($)
    seen.card = card
    await ask($)
    expect((await progress($, { action: 'done' })).result).toContain('Not moved')
    expect(await line($)).toContain('WAITING FOR YOU: approve the cut list | Stage 2 of 11: Rough cut')
  })
}

test('a question card answered with a record passes an approval', async ($, on) => {
  const seen = engine(on)
  await heldAtRoughCut($)
  seen.card = { result: { answers: { 'Approve?': 'Yes' } } }
  await ask($)
  await progress($, { action: 'done' })
  expect(await line($)).toContain('Stage 3 of 11: Audio polish')
})

test('a question card that was not answered leaves a plain wait as it was', async ($, on) => {
  const seen = engine(on)
  await start($)
  await command($, 'audit', 'Client A')
  seen.card = { result: { answers: {}, afkTimeoutMs: 60000 } }
  await ask($)
  expect(await line($)).not.toContain('WAITING FOR YOU')
})

// A prompt no person typed.

const MACHINE = ['task-notification', 'scheduled-trigger', 'peer', 'plugin', 'auto-continuation', 'channel']

for (const kind of MACHINE) {
  test(`a ${kind} prompt is not the person's approval`, async ($, on) => {
    engine(on)
    await heldAtRoughCut($)
    await turnEnds($)
    await $.prompt.submit({ text: 'background task finished', wait: false, origin: { kind } } as never)
    expect((await progress($, { action: 'done' })).result).toContain('Not moved')
    expect(await line($)).toContain('WAITING FOR YOU: approve the cut list | Stage 2 of 11: Rough cut')
  })
}

test('a prompt no person typed ends a plain wait, since Claude is back at work', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'audit', 'Client A')
  await turnEnds($)
  expect(await line($)).toContain('WAITING FOR YOU: your reply to carry on')
  await $.prompt.submit({ text: 'background task finished', wait: false, origin: { kind: 'task-notification' } } as never)
  expect(await line($)).not.toContain('WAITING FOR YOU')
})

test("another plugin's prompt sent as the person's own words is an answer", async ($, on) => {
  engine(on)
  await heldAtRoughCut($)
  await $.prompt.submit({ text: 'approved', wait: false, origin: { kind: 'plugin', asUser: true } } as never)
  await progress($, { action: 'done' })
  expect(await line($)).toContain('Stage 3 of 11: Audio polish')
})

// start with at.

test('start with at never jumps an open bar past an approval nobody gave', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'edit', 'Client C')
  await progress($, { action: 'done' })
  const jump = await progress($, { action: 'start', task: 'edit', at: 10 })
  expect(jump.result).toContain('Not moved: "Rough cut" needs the person\'s approval first (approve the cut list).')
  expect(await line($)).toContain('Stage 2 of 11: Rough cut')
  expect((await progress($, { action: 'finish', what: 'x' })).result).toContain('Not finished')

  // Up to the approval stage itself is still fine, and so is a jump once the person approved.
  await progress($, { action: 'clear' })
  await command($, 'edit', 'Client C')
  await progress($, { action: 'done' })
  await progress($, { action: 'wait' })
  await reply($, 'approved')
  expect((await progress($, { action: 'start', task: 'edit', at: 5 })).result).toContain('Started at stage 5')
  expect((await progress($, { action: 'start', task: 'edit', at: 11 })).result).toContain('Not moved: "Review"')
  expect((await progress($, { action: 'start', task: 'edit', at: 9 })).result).toContain('Started at stage 9')
})

// /bar-off.

test("/bar-off during a task is not undone by Claude's next progress call", async ($, on) => {
  engine(on)
  await heldAtRoughCut($)
  await command($, 'bar-off', '')
  const told = 'The person turned the bar off for this task.'
  expect((await progress($, { action: 'done' })).result).toContain(told)
  expect((await progress($, { action: 'start', task: 'edit', at: 3 })).result).toContain(told)
  expect((await progress($, { action: 'start', task: 'edit', client: 'Client C' })).result).toContain(told)
  expect(await line($)).toBeUndefined()
})

test('after /bar-off another task or a task command brings the bar back', async ($, on) => {
  engine(on)
  await heldAtRoughCut($)
  await command($, 'bar-off', '')
  await progress($, { action: 'start', task: 'Landing page', client: 'Client C', stages: ['Plan', 'Build'] })
  expect(await line($)).toBe('Client C | Landing page | Stage 1 of 2: Plan [..........] 0%')
  expect((await progress($, { action: 'done' })).result).toContain('Stage 2 of 2')

  await command($, 'bar-off', '')
  await command($, 'edit', 'Client C')
  expect(await line($)).toBe('Client C | Video edit | Stage 1 of 11: Intake [..........] 0%')
  expect((await progress($, { action: 'done' })).result).toContain('Stage 2 of 11')

  // The same task for another client is another task.
  await command($, 'bar-off', '')
  await progress($, { action: 'start', task: 'edit', client: 'Client D' })
  expect(await line($)).toContain('Client D | Video edit | Stage 1 of 11')
})

test('/bar-off on a finished bar holds nothing off', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'report', 'Client A')
  await progress($, { action: 'finish', what: 'deck built', saved_to: 'Drive' })
  await command($, 'bar-off', '')
  await progress($, { action: 'start', task: 'report', client: 'Client A' })
  expect(await line($)).toContain('Client A | Client report | Stage 1 of 8')
})

// An approval given after Claude stopped without sending wait first.

test('a reply after Claude stopped on an approval stage counts as the answer', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'edit', 'Client C')
  await progress($, { action: 'done' })
  await turnEnds($)
  expect(await line($)).toContain('WAITING FOR YOU: approve the cut list | Stage 2 of 11: Rough cut')
  expect((await progress($, { action: 'done' })).result).toContain('Not moved')
  await reply($, 'approved')
  await progress($, { action: 'done' })
  expect(await line($)).toContain('Stage 3 of 11: Audio polish')
})

test('an answered question card on an approval stage counts as the answer, and an unanswered one keeps it open', async ($, on) => {
  const seen = engine(on)
  await start($)
  await command($, 'edit', 'Client C')
  await progress($, { action: 'done' })
  seen.card = { result: { answers: {}, afkTimeoutMs: 60000 } }
  await ask($)
  expect(await line($)).toContain('WAITING FOR YOU: approve the cut list | Stage 2 of 11: Rough cut')
  expect((await progress($, { action: 'done' })).result).toContain('Not moved')
  seen.card = { result: 'answered' }
  await ask($)
  await progress($, { action: 'done' })
  expect(await line($)).toContain('Stage 3 of 11: Audio polish')
})

// Starting the same task again.

test('a second start for the same custom task keeps its progress', () => {
  const input = { action: 'start', task: 'Landing page', client: 'Client A', stages: ['Plan', 'Build', 'Check'] }
  let bar = apply(null, input).bar
  bar = apply(bar, { action: 'done' }).bar
  const again = apply(bar, input)
  expect(again.bar?.done).toBe(1)
  expect(again.reply).toContain('Already started, kept as it is.')
  expect(apply(bar, { ...input, client: undefined }).bar?.done).toBe(1)

  // Other stages, another client, or a stage to pick up at, start it anew.
  expect(apply(bar, { ...input, stages: ['Plan', 'Build'] }).bar?.done).toBe(0)
  expect(apply(bar, { ...input, client: 'Client B' }).bar?.done).toBe(0)
  expect(apply(bar, { ...input, at: 3 }).bar?.done).toBe(2)
})

test('typing the same command for the same client again keeps the progress', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'audit', 'Client A')
  await progress($, { action: 'done' })
  await progress($, { action: 'done' })
  await command($, 'audit', 'Client A')
  expect(await line($)).toContain('Client A | Account audit | Stage 3 of 8')

  // Another client, or a finished bar, starts at stage 1.
  await command($, 'audit', 'Client B')
  expect(await line($)).toContain('Client B | Account audit | Stage 1 of 8')
  await progress($, { action: 'finish', what: 'audit', saved_to: '' })
  await command($, 'audit', 'Client B')
  expect(await line($)).toContain('Client B | Account audit | Stage 1 of 8')
})

test('typing /edit again for the same client keeps an approval that was asked for', async ($, on) => {
  engine(on)
  await heldAtRoughCut($)
  await command($, 'edit', 'Client C')
  expect(await line($)).toContain('WAITING FOR YOU: approve the cut list | Stage 2 of 11: Rough cut')
})

// One step only.

test('the guide says a single step needs the client and a task name that is not a preset key', async ($, on) => {
  engine(on)
  await start($)
  const composed = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['desktop'], tools: [TOOL], outputStyle: null, traits: [] } as never)
  const guide = composed.sections.find(one => one.id === 'workbar:guide')?.text ?? ''
  expect(guide).toContain('- One step only: when the person asks for a single step of a preset, do not use the preset. Call start with the client, a short task name that is not a preset key (such as Captions), and that one step as its only stage.')

  // Done as the guide says, the bar shows the one step and the client.
  await command($, 'edit', 'Client C')
  await progress($, { action: 'start', task: 'Captions', client: 'Client C', stages: ['Graphics and captions'] })
  expect(await line($)).toBe('Client C | Captions | Stage 1 of 1: Graphics and captions [..........] 0%')
})

// The reminder after a compaction.

test('the reminder after a compaction is sent again when its append is refused', async ($, on) => {
  const seen = engine(on)
  await start($)
  seen.deny = 1
  await compact($)
  expect(seen.notes.length).toBe(0)
  await turnEnds($)
  expect(seen.notes).toEqual([afterCompactNote({ ...newGuard(), compactions: 1 })])
  await turnEnds($)
  expect(seen.notes.length).toBe(1)
})

test('the reminder after a compaction is sent once when its append works', async ($, on) => {
  const seen = engine(on)
  await start($)
  await compact($)
  await turnEnds($)
  expect(seen.notes.length).toBe(1)
})
