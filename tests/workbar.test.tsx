import { expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On } from 'claude-code'

const BAND = {
  plugin: 'workbar',
  component: 'AbovePrompt',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: true,
    maxRows: 10,
    bodyColumns: 120,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
    rows: [],
  },
} as const

const TOOL = 'mcp__workbar__progress'

// Stands for the engine: the session, the tool's registration, a command's own run, prompts,
// a turn's end, and the system prompt.
const engine = (on: On) => {
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', () => ({ value: {} }) as never)
  on('command.run', () => ({}))
  on('prompt.submit', (_, e) => ({ text: e.text }))
  on('turn.complete', () => ({ text: '' }))
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'You are Claude.', scope: 'shared' as const }] }))
  on('command.register', () => ({ value: undefined }) as never)
  on('ui.open', () => ({ value: { isPlaced: true } }) as never)
  on('session.append', () => ({ value: { uuid: 'x' } }) as never)
  on('session.usage', () => ({ value: { startedAt: 0, context: { window: 200000, percent: 10 }, rateLimits: [] } }) as never)
}

const start = ($: Engine) => $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
const command = ($: Engine, name: string, args: string) => $.command.run({ command: `workbar:${name}`, args } as never)
const progress = ($: Engine, input: Record<string, unknown>) => $.tool.run({ tool: TOOL, ...input } as never)
const line = async ($: Engine) => {
  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const found = await ui.find({ type: 'Text' })
  await ui.unmount()

  return found?.text
}

test('/audit Client A starts the bar on the audit stages, and only finished stages fill it', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'audit', 'Client A')

  expect(await line($)).toBe(
    'Client A | Account audit | Stage 1 of 8: Tracking [..........] 0% | Observed 0, Pattern 0, Inference 0, Gap 0',
  )
  for (let i = 0; i < 3; i += 1) await progress($, { action: 'done' })
  await progress($, { action: 'findings', observed: 4, pattern: 1, gap: 2 })

  expect(await line($)).toBe(
    'Client A | Account audit | Stage 4 of 8: FAST diagnosis [####......] 38% | Observed 4, Pattern 1, Inference 0, Gap 2',
  )
})

test('every command starts its own stages', async ($, on) => {
  engine(on)
  await start($)

  await command($, 'brief', 'Client B')
  expect(await line($)).toBe('Client B | Creative brief | Stage 1 of 10: Inputs [..........] 0%')
  await command($, 'video', 'Client C')
  expect(await line($)).toBe('Client C | Video edit | Stage 1 of 7: Brief [..........] 0%')
  await command($, 'research', 'Client D')
  expect(await line($)).toContain('Client D | Research pack | Stage 1 of 9: Scope and evidence [..........] 0% | Observed 0')
  await command($, 'report', 'Client A')
  expect(await line($)).toBe('Client A | Client report | Stage 1 of 8: Dates and scope [..........] 0%')
})

test('/weekly lists the accounts first, then has one stage per account and the calls', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'weekly', '')

  expect(await line($)).toBe('All accounts | Weekly review | Listing the accounts [..........] 0%')
  await progress($, { action: 'start', task: 'weekly', stages: ['Client A', 'Client B', 'Client C'] })
  await progress($, { action: 'done' })

  expect(await line($)).toBe('All accounts | Weekly review | Stage 2 of 4: Client B [###.......] 25%')
})

test('a gate shows WAITING FOR YOU until the person answers', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'audit', 'Client A')
  await progress($, { action: 'wait', need: 'confirm the CPL target' })

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  const waiting = await ui.find({ type: 'Text' })
  expect(waiting?.text).toContain('Client A | Account audit | WAITING FOR YOU: confirm the CPL target | Stage 1 of 8: Tracking')
  expect(waiting?.props.bold).toBe(true)
  await ui.unmount()

  await $.prompt.submit({ text: 'Target is $45', wait: false, origin: { kind: 'composer' } })
  expect(await line($)).toContain('Client A | Account audit | Stage 1 of 8: Tracking [..........] 0%')
})

test('when Claude stops mid task without saying why, the bar waits on the person', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'brief', 'Client B')
  await progress($, { action: 'done' })
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: '', durationMs: 0, isAborted: false })

  expect(await line($)).toContain('WAITING FOR YOU: your reply to carry on | Stage 2 of 10: Insight summary')
})

test('the done line stays, and switching tasks starts a new bar', async ($, on) => {
  engine(on)
  await start($)
  await command($, 'report', 'Client A')
  await progress($, { action: 'finish', what: '22 slide call deck', saved_to: 'Drive > 02 Clients and Ad Account Scenarios > Client A' })

  expect(await line($)).toBe(
    'Client A | Client report | DONE: 22 slide call deck | Saved to: Drive > 02 Clients and Ad Account Scenarios > Client A',
  )
  await $.turn.complete({ turnId: 't1', reason: 'answer', answer: '', durationMs: 0, isAborted: false })
  expect(await line($)).toContain('DONE: 22 slide call deck')

  await progress($, { action: 'start', task: 'Landing page copy', client: 'Client B', stages: ['Offer', 'Draft', 'QC and 5P'] })
  expect(await line($)).toBe('Client B | Landing page copy | Stage 1 of 3: Offer [..........] 0%')
})

test('no bar, no row above the prompt', async ($, on) => {
  engine(on)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine</Text>
  })
  await start($)
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })

  expect((await ui.find({ type: 'Text' }))?.text).toBe('engine')
  await ui.unmount()
})

test("a subagent's call moves nothing", async ($, on) => {
  engine(on)
  await start($)
  await command($, 'audit', 'Client A')
  await progress($, { action: 'done', agentId: 'helper-1' })

  expect(await line($)).toContain('Stage 1 of 8: Tracking')
})

test("the bar's own tool rows add nothing to the chat, and show in the full view", async ($, on) => {
  engine(on)
  on('ui.render', ($, e) => {
    const { Text } = $.ui.resolve(e)

    return <Text>engine row</Text>
  })
  await start($)
  const row = (tool: string, isExpanded: boolean) => ({
    plugin: 'workbar',
    component: 'ToolUse',
    surface: 'desktop',
    props: { tool_use_id: 'x', tool, input: {}, isRunning: false, isErrored: false, isInterrupted: false, isExpanded },
  })

  const hidden = await $.ui.mount(row(TOOL, false) as never)
  expect(await hidden.find({ type: 'Text' })).toBeUndefined()
  await hidden.unmount()

  const full = await $.ui.mount(row(TOOL, true) as never)
  expect((await full.find({ type: 'Text' }))?.text).toBe('engine row')
  await full.unmount()

  const other = await $.ui.mount(row('Bash', false) as never)
  expect((await other.find({ type: 'Text' }))?.text).toBe('engine row')
  await other.unmount()
})

test("Claude's instructions carry the Workbar section, after the engine's own", async ($, on) => {
  engine(on)
  await start($)
  const composed = await $.prompt.compose({
    model: 'claude-opus-5-5',
    promptModel: 'claude-opus-5-5',
    surfaces: ['desktop'],
    tools: [TOOL],
    outputStyle: null,
    traits: [],
  } as never)
  const ids = composed.sections.map(one => one.id)
  const last = composed.sections.at(-2)

  expect(ids[0]).toBe('intro')
  expect(ids.slice(-2)).toEqual(['workbar:guide', 'workbar:facts'])
  expect(last?.scope).toBe('session')
  expect(last?.text).toContain('Never mention the bar or these calls in the chat.')
  expect(last?.text).toContain('Tracking > 5P policy check > Targets from client economics > FAST diagnosis')
})
