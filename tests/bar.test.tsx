import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

import { apply } from '../hooks/actions'
import { PRESETS, barLine, clientOf, newBar, weeklyStages } from '../hooks/stages'

const BAND = {
  plugin: 'workbar',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: true, maxRows: 10, bodyColumns: 120, scroll: { offset: 0, bodyRows: 10 }, view: {}, rows: [] },
} as const
const TOOL = 'mcp__workbar__progress'

// Stands for the engine. A question card answers at once unless the test says it was dismissed.
const engine = (on: On, question: 'answered' | 'dismissed' = 'answered') => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', () => ({ value: {} }) as never)
  on('command.run', () => ({}))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.compose', () => ({ sections: [] }))
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.append', () => ({ value: { uuid: 'x' } }) as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000, percent: 10 }, rateLimits: [] } }) as never)
  on('tool.call', () => {
    if (question === 'dismissed') throw new Error('dismissed')

    return { result: 'answered' } as never
  })
}
const start = ($: Engine) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
const command = ($: Engine, name: string, args: string) => $.command.run({ command: `workbar:${name}`, args } as never)
const progress = async ($: Engine, input: Record<string, unknown>) => (await $.tool.run({ tool: TOOL, ...input } as never)) as { result: string }
const reply = ($: Engine, text: string) => $.prompt.submit({ text, wait: false, origin: { kind: 'composer' } })
const turnEnds = ($: Engine) => $.turn.complete({ turnId: 't1', reason: 'answer', answer: '', durationMs: 0, isAborted: false })
const ask = ($: Engine) => $.tool.call({ tool: 'AskUserQuestion', questions: [{ question: 'Approve?', header: 'Approve' }] } as never)
const line = async ($: Engine) => {
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const found = await ui.find({ type: 'Text' })
  await ui.unmount()

  return found?.text
}
const guideOf = async ($: Engine) => {
  const composed = await $.prompt.compose({ model: 'm', promptModel: 'm', surfaces: ['desktop'], tools: [TOOL], outputStyle: null, traits: [] } as never)

  return composed.sections.find(one => one.id === 'workbar:guide')?.text ?? ''
}

const EDIT_STAGES = ['Intake', 'Rough cut', 'Audio polish', 'Grade', 'Graphics and captions', 'Sound effects', 'Music bed', 'QC and 5P', 'Review', 'Export and save', 'Bake it in']

// The meter.

test('the meter is never full and never 100% while a stage is still open', () => {
  let bar = newBar('weekly', 'All accounts', weeklyStages(Array.from({ length: 19 }, (_, i) => `Account ${i + 1}`)))
  for (let i = 0; i < 19; i += 1) bar = apply(bar, { action: 'done' }).bar ?? bar
  expect(barLine(bar)).toContain('[#########.] 95%')

  let audit = newBar('audit', 'Client A', PRESETS.audit?.stages ?? [])
  for (let i = 0; i < 7; i += 1) audit = apply(audit, { action: 'done' }).bar ?? audit
  audit = apply(audit, { action: 'step', steps_done: 399, steps_total: 400 }).bar ?? audit
  expect(barLine(audit)).toContain('[#########.] 99%')
})

test('the meter shows one slot as soon as anything is done', () => {
  let bar = newBar('custom', '', Array.from({ length: 30 }, (_, i) => `Part ${i + 1}`), 'Big job')
  expect(barLine(bar)).toContain('[..........] 0%')
  bar = apply(bar, { action: 'done' }).bar ?? bar
  expect(barLine(bar)).toContain('[#.........] 3%')

  let tiny = newBar('custom', '', ['Only'], 'Big job')
  tiny = apply(tiny, { action: 'step', steps_done: 1, steps_total: 400 }).bar ?? tiny
  expect(barLine(tiny)).toContain('[#.........] 1%')
})

// Small things that used to break the line.

test('task names such as constructor and __proto__ start a normal bar', () => {
  for (const task of ['constructor', '__proto__', 'toString']) {
    const out = apply(null, { action: 'start', task, client: 'Client A', stages: ['Plan', 'Build'] })
    expect(out.bar?.stages).toEqual(['Plan', 'Build'])
    expect(out.bar?.kind).toBe('custom')
  }
  expect(barLine(newBar('constructor', 'Client A', ['Plan']))).toBe('Client A | constructor | Stage 1 of 1: Plan [..........] 0%')
})

test('a blank task, a client that is not text, and a repeated calls stage do not break the line', () => {
  const blank = apply(null, { action: 'start', task: '   ', stages: ['a', 'b'] }).bar
  expect(blank === null ? '' : barLine(blank)).toBe('Task | Stage 1 of 2: a [..........] 0%')

  const odd = apply(null, { action: 'start', task: 'audit', client: 42 as never }).bar
  expect(odd?.client).toBe('')

  expect(weeklyStages(['Client A', 'Calls for flagged accounts'])).toEqual(['Client A', 'Calls for flagged accounts'])
})

test('skipped stages are counted on the line', () => {
  let bar = newBar('custom', 'Client A', ['One', 'Two', 'Three'], 'Job')
  bar = apply(bar, { action: 'skip' }).bar ?? bar
  expect(barLine(bar)).toBe('Client A | Job | Stage 2 of 3: Two [###.......] 33% | 1 skipped')
})

// Gates.

test('wait, then an answered question card, puts the bar back to work', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'audit', 'Client A')
  await progress($, { action: 'wait', need: 'confirm the CPL target' })
  expect(await line($)).toContain('WAITING FOR YOU: confirm the CPL target')
  await ask($)
  expect(await line($)).not.toContain('WAITING FOR YOU')
})

test('/facts, /health and /bar-off typed at a gate leave the gate up, and any other reply clears it', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'audit', 'Client A')
  await progress($, { action: 'wait', need: 'approve the save to Drive' })
  for (const name of ['workbar:facts', 'health']) {
    await $.prompt.submit({ text: `/${name}`, command: { name, args: '' }, wait: false, origin: { kind: 'composer' } } as never)
    expect(await line($)).toContain('WAITING FOR YOU: approve the save to Drive')
  }
  await $.prompt.submit({ text: '/senior-media-buyer approved', command: { name: 'senior-media-buyer', args: 'approved' }, wait: false, origin: { kind: 'composer' } } as never)
  expect(await line($)).not.toContain('WAITING FOR YOU')
})

// Start.

test('start again for the same task and client keeps the progress and says how to start over', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'audit', 'Client A')
  for (let i = 0; i < 3; i += 1) await progress($, { action: 'done' })
  const again = await progress($, { action: 'start', task: 'audit', client: 'Client A' })
  expect(again.result).toContain('call clear, then start')
  expect(await line($)).toContain('Stage 4 of 8')
  await progress($, { action: 'start', task: 'audit' })
  expect(await line($)).toContain('Stage 4 of 8')

  // Another client, or clear first, still starts a new bar.
  await progress($, { action: 'start', task: 'audit', client: 'Client B' })
  expect(await line($)).toContain('Client B | Account audit | Stage 1 of 8')
  await progress($, { action: 'clear' })
  await progress($, { action: 'start', task: 'audit', client: 'Client B' })
  expect(await line($)).toContain('Client B | Account audit | Stage 1 of 8')
})

test('/weekly keeps its progress when start is sent again with the same accounts', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'weekly', '')
  await progress($, { action: 'start', task: 'weekly', stages: ['Client A', 'Client B'] })
  await progress($, { action: 'done' })
  await progress($, { action: 'start', task: 'weekly', stages: ['Client A', 'Client B'] })
  expect(await line($)).toBe('All accounts | Weekly review | Stage 2 of 3: Client B [###.......] 33%')
})

test('/weekly notes do not become the client name', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'weekly', 'skip Client C this week, they paused')
  expect(await line($)).toBe('All accounts | Weekly review | Listing the accounts [..........] 0%')
  await progress($, { action: 'start', task: 'weekly', stages: ['Client A', 'Client B'] })
  expect(await line($)).toContain('All accounts | Weekly review | Stage 1 of 3: Client A')
})

test('start can begin at a later stage, for a job picked up again', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'edit', 'Client C')
  const moved = await progress($, { action: 'start', task: 'edit', at: 6 })
  expect(moved.result).toContain('Started at stage 6')
  expect(await line($)).toBe('Client C | Video edit | Stage 6 of 11: Sound effects [#####.....] 45%')

  const custom = apply(null, { action: 'start', task: 'Landing page', stages: ['Plan', 'Build', 'Check'], at: 3 }).bar
  expect(custom === null ? '' : barLine(custom)).toBe('Landing page | Stage 3 of 3: Check [#######...] 67%')
  // A number past the end lands on the last stage, never past it.
  expect(apply(null, { action: 'start', task: 'report', client: 'Client A', at: 99 }).bar?.done).toBe(7)
})

// The client label.

test('the client label drops a file path, a link or a brief ID, and keeps real names whole', async ($, on) => {
  for (const name of ["Joe's Roofing", 'Smith, Jones and Co', "O'Brien Plumbing", 'The Brief Agency']) {
    expect(clientOf(name)).toBe(name)
  }
  expect(clientOf('Client C, brief CB1: "C:\\clips\\take one.mp4"')).toBe('Client C')
  expect(clientOf('Client C brief CB1 C:\\clips\\take.mp4')).toBe('Client C')
  expect(clientOf('Client C /clips/take.mp4')).toBe('Client C')
  expect(clientOf('Client C: https://example.com/clip')).toBe('Client C')
  expect(clientOf("O'Brien Plumbing brief CB2")).toBe("O'Brien Plumbing")

  engine(on)
  await start($)
  await command($, 'edit', 'Client C, brief CB1: "C:\\clips\\take one.mp4"')
  expect(await line($)).toBe('Client C | Video edit | Stage 1 of 11: Intake [..........] 0%')
  await command($, 'audit', 'Smith, Jones and Co')
  expect(await line($)).toContain('Smith, Jones and Co | Account audit |')
})

// /bar-off.

test('/bar-off removes the bar, and the next task brings it back', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'audit', 'Client A')
  const off = (await command($, 'bar-off', '')) as { text?: string; isTextDisplayOnly?: boolean }
  expect(off.text).toBe('The progress bar is off. It comes back with the next task.')
  expect(off.isTextDisplayOnly).toBe(true)
  expect(await line($)).toBeUndefined()
  expect(((await command($, 'bar-off', '')) as { text?: string }).text).toBe('No progress bar is showing.')
  await command($, 'report', 'Client A')
  expect(await line($)).toContain('Client A | Client report |')
})

// /edit, the Claude Video Editor.

test('/video is the AI UGC video and /edit is the Video edit with the 11 steps', async ($, on) => {
  expect(PRESETS.video?.label).toBe('AI UGC video')
  expect(PRESETS.video?.skill).toBe('ai-ugc-workflow')
  expect(PRESETS.video?.stages.length).toBe(7)
  expect(PRESETS.edit?.label).toBe('Video edit')
  expect(PRESETS.edit?.skill).toBe('edit-video')
  expect(PRESETS.edit?.stages).toEqual(EDIT_STAGES)
  expect(PRESETS.brief?.stages.indexOf('Formats')).toBe((PRESETS.brief?.stages.indexOf('Hooks') ?? 0) + 1)

  engine(on)
  await start($)
  for (const key of Object.keys(PRESETS)) {
    await command($, key, 'Client Z')
    expect(await line($)).toContain(`| ${PRESETS[key]?.label} |`)
  }
})

test('/edit holds both approvals: done twice with no answer does not pass a gate', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'edit', 'Client C')
  expect(await line($)).toBe('Client C | Video edit | Stage 1 of 11: Intake [..........] 0%')
  await progress($, { action: 'done' })

  // Rough cut cannot be skipped, finished past, or passed by calling done again and again.
  expect((await progress($, { action: 'skip' })).result).toContain('cannot be skipped')
  expect((await progress($, { action: 'finish', what: 'x' })).result).toContain('Not finished')
  for (let i = 0; i < 3; i += 1) expect((await progress($, { action: 'done' })).result).toContain('Not moved')
  expect((await progress($, { action: 'step', steps_done: 1, steps_total: 2 })).result).toContain('WAITING FOR YOU: approve the cut list')
  expect((await progress($, { action: 'start', task: 'edit', at: 5 })).result).toContain('Not moved')
  await turnEnds($)
  expect((await progress($, { action: 'done' })).result).toContain('Not moved')
  expect(await line($)).toContain('WAITING FOR YOU: approve the cut list | Stage 2 of 11: Rough cut')

  // A reply that is not the approval: Claude sends wait again, and the gate holds again.
  await reply($, 'why did you cut the intro?')
  await progress($, { action: 'wait' })
  expect((await progress($, { action: 'done' })).result).toContain('Not moved')
  expect(await line($)).toContain('WAITING FOR YOU: approve the cut list | Stage 2 of 11: Rough cut')

  // The approval. After it the bar does not ask for it again when a turn ends before done.
  await reply($, 'approved')
  await turnEnds($)
  expect(await line($)).toContain('WAITING FOR YOU: your reply to carry on | Stage 2 of 11: Rough cut')
  await reply($, 'go on')
  await progress($, { action: 'done' }) // Rough cut
  await progress($, { action: 'done' }) // Audio polish
  await progress($, { action: 'skip' }) // Grade
  expect(await line($)).toBe('Client C | Video edit | Stage 5 of 11: Graphics and captions [####......] 36% | 1 skipped')
  await progress($, { action: 'done' })
  await progress($, { action: 'done' }) // Sound effects
  await progress($, { action: 'skip' }) // Music bed
  await progress($, { action: 'done' }) // QC and 5P
  expect(await line($)).toBe('Client C | Video edit | Stage 9 of 11: Review [#######...] 73% | 2 skipped')

  // Review: the first done turns into the question, and export waits for the person.
  await progress($, { action: 'done' })
  await progress($, { action: 'done' })
  expect(await line($)).toContain('WAITING FOR YOU: say export it | Stage 9 of 11: Review')
  await reply($, 'export it')
  await progress($, { action: 'done' }) // Review
  await progress($, { action: 'done' }) // Export and save
  expect(await line($)).toBe('Client C | Video edit | Stage 11 of 11: Bake it in [#########.] 91% | 2 skipped')
  await progress($, { action: 'finish', what: 'final cut exported', saved_to: 'Claude Video Editor > exports' })
  expect(await line($)).toBe('Client C | Video edit | DONE: final cut exported | Saved to: Claude Video Editor > exports')
})

test('an answered question card passes an approval, and a dismissed one does not', async ($, on) => {
  engine(on, 'dismissed')
  await start($)
  await command($, 'edit', 'Client C')
  await progress($, { action: 'done' })
  await progress($, { action: 'wait' })
  await ask($).catch(() => undefined)
  expect((await progress($, { action: 'done' })).result).toContain('Not moved')
  expect(await line($)).toContain('WAITING FOR YOU: approve the cut list | Stage 2 of 11: Rough cut')
})

test('an answered question card passes an approval', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'edit', 'Client C')
  await progress($, { action: 'done' })
  await progress($, { action: 'wait' })
  await ask($)
  await progress($, { action: 'done' })
  expect(await line($)).toContain('Stage 3 of 11: Audio polish')
})

// What Claude is told.

test('the guide explains clear, one step only and resuming, and takes its skill names from the presets', async ($, on) => {
  engine(on)
  await start($)
  const guide = await guideOf($)

  expect(guide).toContain('- clear: removes the bar.')
  expect(guide).toContain('- One step only:')
  expect(guide).toContain('- start with at:')
  expect(guide).toContain('Approvals: Rough cut (approve the cut list) and Review (say export it). Skip when not needed: Grade, Music bed')
  expect(guide).toContain('name ends with the named skill')
  for (const key of Object.keys(PRESETS)) {
    expect(guide).toContain(`- ${key} (${PRESETS[key]?.skill}`)
    expect(guide).toContain(`/${key}`)
  }
})

test('the guide uses no semicolon and no dash as punctuation', async ($, on) => {
  engine(on)
  await start($)
  const guide = await guideOf($)
  expect(/;| - | -- |\u2014|\u2013/.test(guide)).toBe(false)
})
