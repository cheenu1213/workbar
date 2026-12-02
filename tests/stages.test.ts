import { expect, test } from 'claude-code/testing'

import { apply } from '../hooks/actions'
import { PRESETS, WEEKLY_CALLS, barLine, newBar, weeklyStages } from '../hooks/stages'

const audit = () => newBar('audit', 'Client A', PRESETS.audit?.stages ?? [])

test('the line matches the example: stage 4 of 8 after three stages finish', () => {
  let bar = audit()

  for (let i = 0; i < 3; i += 1) bar = apply(bar, { action: 'done' }).bar ?? bar

  expect(barLine({ ...bar, findings: null })).toBe('Client A | Account audit | Stage 4 of 8: FAST diagnosis [####......] 38%')
})

test('each preset carries the stages asked for, in order', () => {
  expect(PRESETS.audit?.stages.length).toBe(8)
  expect(PRESETS.brief?.stages).toEqual([
    'Inputs',
    'Insight summary',
    '7C offer check',
    'Concepts',
    'Angles',
    'Hooks',
    'Video, static, or form brief',
    'QC and 5P',
    'Ready check',
    'Save to Drive once I approve',
  ])
  expect(PRESETS.video?.stages.at(-1)).toBe("Save to the client's Video Assets folder")
  expect(PRESETS.research?.stages.length).toBe(9)
  expect(PRESETS.report?.stages.at(-1)).toBe('Check every slide')
  expect(weeklyStages(['Client A', 'Client B'])).toEqual(['Client A', 'Client B', WEEKLY_CALLS])
})

test('audits and research packs count findings next to the bar; other tasks do not', () => {
  let bar = audit()
  bar = apply(bar, { action: 'findings', observed: 3, gap: 1 }).bar ?? bar
  bar = apply(bar, { action: 'findings', observed: 2, pattern: 1, inference: 1 }).bar ?? bar

  expect(barLine(bar)).toBe(
    'Client A | Account audit | Stage 1 of 8: Tracking [..........] 0% | Observed 5, Pattern 1, Inference 1, Gap 1',
  )
  const brief = newBar('brief', 'Client B', PRESETS.brief?.stages ?? [])
  expect(apply(brief, { action: 'findings', observed: 2 }).reply).toContain('audits and research packs only')
  expect(barLine(brief)).not.toContain('Observed')
})

test('a gate switches the bar to WAITING FOR YOU, and the next finished stage clears it', () => {
  let bar = apply(audit(), { action: 'wait', need: 'confirm the CPL target' }).bar ?? audit()

  expect(barLine(bar)).toContain('Client A | Account audit | WAITING FOR YOU: confirm the CPL target | Stage 1 of 8: Tracking')
  bar = apply(bar, { action: 'done' }).bar ?? bar
  expect(bar.waiting).toBeNull()
  expect(barLine(bar)).toContain('Stage 2 of 8: 5P policy check')
})

test('steps inside a stage fill the bar only as each step finishes', () => {
  let bar = newBar('custom', '', ['Plan', 'Build'], 'Landing page')
  bar = apply(bar, { action: 'step', steps_done: 1, steps_total: 4 }).bar ?? bar

  expect(barLine(bar)).toBe('Landing page | Stage 1 of 2: Plan (step 2 of 4) [#.........] 13%')
})

test('finish leaves one line: what got finished and where it was saved', () => {
  const bar = apply(audit(), {
    action: 'finish',
    what: 'audit approved, 3 calls',
    saved_to: 'Drive > 02 Clients and Ad Account Scenarios > Client A',
  }).bar

  expect(bar === null ? '' : barLine(bar)).toBe(
    'Client A | Account audit | DONE: audit approved, 3 calls | Saved to: Drive > 02 Clients and Ad Account Scenarios > Client A',
  )
})

test("a preset keeps the person's stages; any other task must bring its own", () => {
  const preset = apply(null, { action: 'start', task: 'audit', client: 'Client A', stages: ['Something else'] }).bar
  expect(preset?.stages).toEqual(PRESETS.audit?.stages)

  const missing = apply(null, { action: 'start', task: 'Landing page' })
  expect(missing.bar).toBeNull()
  expect(missing.reply).toContain('give the stages')

  const custom = apply(null, { action: 'start', task: 'Landing page', client: 'Client A', stages: ['Plan', 'Build', 'Check'] }).bar
  expect(custom === null ? '' : barLine(custom)).toBe('Client A | Landing page | Stage 1 of 3: Plan [..........] 0%')
})

test('the bar never runs past the last stage, and nothing moves it without a bar', () => {
  let bar = newBar('custom', '', ['Only'], 'Task')
  bar = apply(bar, { action: 'done' }).bar ?? bar

  expect(barLine(bar)).toBe('Task | The stage is done [##########] 100%')
  expect(apply(bar, { action: 'done' }).reply).toContain('Call finish')
  expect(apply(null, { action: 'done' }).reply).toContain('Call start first')
})
