import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Bar, Guard } from '../types'

import { apply } from './actions'
import type { ProgressInput } from './actions'
import {
  AFTER_COMPACT_NOTE,
  FACTS_TOOL,
  FACTS_TOOL_ID,
  HEALTH_PANE,
  SOON_AT,
  compactInstructions,
  factLine,
  factsSection,
  guardLine,
  kTokens,
  meter,
  newGuard,
  noteFor,
  removeFacts,
  saveFacts,
  status,
  toCompact,
  usageRows,
} from './guard'
import { PRESETS, WEEKLY_CALLS, barLine, newBar } from './stages'

// The bar above the prompt. Change the shape tag when Bar's fields change, so a value an
// earlier version stored is declined rather than misread.
const bar = atom({ plugin: 'workbar', key: 'bar' } as const, null as Bar | null, { shape: 'bar-1' })

// The long session guard: context fill, saved facts. Kept with the transcript, so a resumed
// session still has its facts and /clear starts clean.
const guard = atom({ plugin: 'workbar', key: 'guard' } as const, newGuard(), { shape: 'guard-2' })

const TOOL = 'progress'
const TOOL_ID = 'mcp__workbar__progress'
const COMMANDS = new Set(['audit', 'weekly', 'brief', 'video', 'research', 'report'])

const stageList = (key: string) => (PRESETS[key]?.stages ?? []).join(' > ')

// What Claude reads in its instructions: when and how to move the bar.
export const GUIDE = `# Workbar

A one line progress bar above the person's prompt shows the task you are working on. Keep it true with the ${TOOL_ID} tool, from the main conversation only. Never mention the bar or these calls in the chat.

Use it for the person's daily tasks and any job with more than two steps: an account audit, a weekly review, a creative brief, a video, a research pack, a client report, any other skill or mode, or anything else that runs in stages. Skip it for quick questions.

Actions:
- start: when you begin a task. task is a preset key (audit, weekly, brief, video, research, report) plus client. A preset always uses the person's own stages, so pass none. For weekly, call start again as soon as you know the accounts, with the account names as stages; the bar adds "${WEEKLY_CALLS}" at the end. For any other skill or mode, pass its own steps as stages and a short task name. For anything else, split the task into stages (and steps) yourself before you start, then pass the stages. Starting replaces the bar: call it again when the person switches tasks, and not otherwise. A slash command (/audit, /weekly, /brief, /video, /research, /report) has already started its bar.
- done: the current stage really finished. Only when its work is complete, never ahead of the work and never to show movement. skip: a stage that does not apply this time.
- step: optional, for a stage you split into steps: steps_done of steps_total, sent only after a step really finishes.
- wait: whenever you stop at a gate for the person's pick, approval, or input, with need: a few words on what you need from them. Send it before you ask.
- findings: audits and research packs only. Each time you label findings, add how many new ones of each label: observed, pattern, inference, gap.
- finish: when the task is done, with what (what got finished, a few words) and saved_to (where it was saved, or empty when it was not saved).

The presets and the skill each runs:
- audit (senior-media-buyer, Account audit): ${stageList('audit')}
- weekly (senior-media-buyer, Weekly review): one stage per account, then ${WEEKLY_CALLS}
- brief (creative-brief, full brief): ${stageList('brief')}
- video (ai-ugc-workflow): ${stageList('video')}
- research (market-research, full research pack): ${stageList('research')}
- report (client-report): ${stageList('report')}`

const SCHEMA = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ['start', 'step', 'done', 'skip', 'wait', 'findings', 'finish', 'clear'],
      description: 'What happened. See the Workbar section of your instructions.',
    },
    task: {
      type: 'string',
      description: 'start: audit, weekly, brief, video, research or report, or a short name for any other task.',
    },
    client: { type: 'string', description: 'start: the client, as the person names it.' },
    stages: {
      type: 'array',
      items: { type: 'string' },
      description: "start: weekly's account names, another skill's own steps, or your own split. Not for the other presets.",
    },
    steps_done: { type: 'integer', minimum: 0, description: 'step: steps finished in the current stage.' },
    steps_total: { type: 'integer', minimum: 1, description: 'step: steps in the current stage.' },
    need: { type: 'string', description: 'wait: a few words on what you need from the person.' },
    observed: { type: 'integer', minimum: 0, description: 'findings: new OBSERVED findings.' },
    pattern: { type: 'integer', minimum: 0, description: 'findings: new PATTERN findings.' },
    inference: { type: 'integer', minimum: 0, description: 'findings: new INFERENCE findings.' },
    gap: { type: 'integer', minimum: 0, description: 'findings: new GAP findings.' },
    what: { type: 'string', description: 'finish: what got finished, in a few words.' },
    saved_to: { type: 'string', description: 'finish: where it was saved, or empty.' },
  },
  required: ['action'],
}

const FACTS_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['save', 'remove', 'list'], description: 'save new or corrected facts, remove wrong ones, or list what is on file.' },
    facts: {
      type: 'array',
      description: 'save: the verified facts.',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: 'What it is, such as "Client A roofing, 30 day CPL".' },
          value: { type: 'string', description: 'The exact value as verified, with units and dates, such as "$37.08 (Aug 24 to Sep 22)".' },
          source: { type: 'string', description: 'Where it came from: the export, screenshot, file or message.' },
          client: { type: 'string', description: 'The client it belongs to, or empty.' },
        },
        required: ['label', 'value', 'source'],
      },
    },
    labels: { type: 'array', items: { type: 'string' }, description: 'remove: the labels to remove.' },
    client: { type: 'string', description: 'remove: the client of those labels, or empty.' },
  },
  required: ['action'],
}

// Reads the context window's fill and breakdown; nothing changes when the engine has no reading.
const measure = async ($: EngineInterface) => {
  const usage = await $.session.usage({ breakdown: 'summary' })
  const weekly = (usage.rateLimits ?? []).find((r: { kind: string }) => r.kind === 'seven_day')

  return {
    ...toCompact(usage.context.breakdown, usage.context.percent),
    rows: usageRows(usage.context.breakdown?.categories ?? []),
    weekly: weekly === undefined ? null : Math.round(weekly.percentUsed),
  }
}

// /health asks for the whole window; at session start it takes the ordinary seat beside the chat.
const openHealth = ($: EngineInterface, isFull = false) =>
  $.ui.open({ id: HEALTH_PANE, title: 'Session health', columns: 60, ...(isFull ? { placement: 'full' as const } : {}) })

// After each reply: read the context fill, and at 70% and 85% tell Claude to save what is missing.
const checkGuard = async ($: EngineInterface) => {
  try {
    const reading = await measure($)
    let due: { note: string; level: number } | null = null
    await update(
      $,
      guard,
      g => {
        const next = { ...g, percent: reading.percent, used: reading.used, compactAt: reading.compactAt, rows: reading.rows.length > 0 ? reading.rows : g.rows, weekly: reading.weekly }
        const found = reading.percent === null ? null : noteFor(g, reading.percent)
        due = found

        return found === null ? next : { ...next, warnedAt: found.level }
      },
      { lasts: 'transcript' },
    )
    const fired = due as { note: string; level: number } | null
    if (fired !== null) {
      await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: fired.note }] } })
      if (fired.level >= SOON_AT) {
        $.ui.toast('Context almost full. Claude is saving the verified numbers before it compacts.')
      }
    }
  } catch {
    // No reading this time: the guard keeps its last one.
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: TOOL,
      description:
        "Moves the workbar, the progress bar above the person's prompt: start, step, done, skip, wait, findings, finish, clear. The Workbar section of your instructions says when.",
      inputSchema: SCHEMA,
      isDeferred: false,
    })
    await $.tool.register({
      name: FACTS_TOOL,
      description:
        'Keeps verified numbers and decisions on file, word for word, so they survive when a long conversation is compacted: save, remove, list. The Saved facts section of your instructions says when.',
      inputSchema: FACTS_SCHEMA,
      isDeferred: false,
    })
    await $.command.register({ name: 'health', description: 'Show the context window and the saved facts in large text' })
    await $.command.register({ name: 'facts', description: 'List the facts Claude saved this session' })
    void openHealth($).catch(() => undefined)

    return next(e)
  })

  // Claude's instructions carry the Workbar and Saved facts sections, after everything else.
  // The facts section goes out fresh when the conversation compacts, not every turn.
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    const current = await read($, guard)

    return {
      sections: [
        ...composed.sections,
        { id: 'workbar:guide', text: GUIDE, scope: 'session' as const },
        { id: 'workbar:facts', text: factsSection(current), scope: 'session' as const },
      ],
    }
  })

  // The facts tool. Only the main conversation keeps the file.
  on('tool.run', { tool: FACTS_TOOL_ID }, async ($, e) => {
    if (e.agentId !== undefined) {
      return { result: 'Only the main conversation keeps the facts file.' }
    }
    const input = e as unknown as { action?: string; facts?: unknown; labels?: unknown; client?: unknown }
    if (input.action === 'list') {
      const current = await read($, guard)

      return { result: current.facts.length === 0 ? 'No facts on file.' : current.facts.map(factLine).join('\n') }
    }
    let reply = ''
    await update(
      $,
      guard,
      current => {
        const outcome = input.action === 'remove' ? removeFacts(current, input.labels, input.client) : saveFacts(current, input.facts)
        reply = outcome.reply

        return outcome.guard
      },
      { lasts: 'transcript' },
    )
    $.ui.invalidate('prompt.section')

    return { result: reply }
  }).catch(() => ({ result: 'The facts file could not update this time.' }))

  // Before a compaction, the summarizer is told to keep every saved number exact. After it,
  // Claude is reminded that the facts section is the source of truth.
  on('session.compact', async ($, e, next) => {
    if (e.agentId !== undefined || e.trigger === 'precompute') return next(e)
    const current = await read($, guard)
    const done = await next({ ...e, instructions: compactInstructions(current, e.instructions) })

    if (done.skip === undefined) {
      await update($, guard, g => ({ ...g, compactions: g.compactions + 1, warnedAt: 0, percent: null }), { lasts: 'transcript' })
      await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: AFTER_COMPACT_NOTE }] } }).catch(() => undefined)
    }

    return done
  }).catch(($, e, next) => next(e))



  // Session health: big, plain text, readable at any pane size.
  on('ui.render', { component: 'Pane', requestId: HEALTH_PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const g = await read($, guard)
    const total = g.rows.reduce((n, r) => n + r.tokens, 0)
    const small = e.props.placement === 'widget'

    return (
      <Box flexDirection="column" gap={2} padding={2}>
        <Box flexDirection="column">
          <Text size="title" weight="bold">
            {g.percent === null ? 'No reading yet' : `${g.percent}% to autocompact`}
          </Text>
          {g.percent !== null && (
            <Text size="title" weight="bold">
              {meter(g.percent, small ? 12 : 24)}
            </Text>
          )}
          {g.used !== null && g.compactAt !== null && (
            <Text size="heading">
              {kTokens(g.used)} used of {kTokens(g.compactAt)} before it compacts
            </Text>
          )}
          <Text size="heading" weight="semibold">
            {status(g.percent)}
          </Text>
        </Box>
        {!small && (g.weekly !== null || g.compactions > 0) && (
          <Box flexDirection="column">
            {g.weekly !== null && <Text size="heading">Weekly limit: {g.weekly}% used</Text>}
            {g.compactions > 0 && <Text size="heading">Compacted {g.compactions}x this session</Text>}
          </Box>
        )}
        {!small && g.rows.length > 0 && (
          <Box flexDirection="column">
            <Text size="title" weight="bold">
              Where it goes
            </Text>
            {g.rows.map(r => (
              <Text size="heading">
                {meter(total === 0 ? 0 : (r.tokens / total) * 100, 12)} {r.name}: {kTokens(r.tokens)}
              </Text>
            ))}
          </Box>
        )}
        <Box flexDirection="column">
          <Text size="title" weight="bold">
            Saved facts: {g.facts.length}
          </Text>
          {g.facts.length === 0 && <Text size="heading">Claude saves each number here as it verifies it.</Text>}
          {!small && g.facts.slice(-40).map(f => <Text size="heading">{factLine(f)}</Text>)}
        </Box>
      </Box>
    )
  })

  // The progress tool. A subagent's call moves nothing: the bar follows the main conversation.
  on('tool.run', { tool: TOOL_ID }, async ($, e) => {
    if (e.agentId !== undefined) {
      return { result: 'Only the main conversation moves the workbar.' }
    }
    let reply = ''
    await update($, bar, current => {
      const outcome = apply(current, e as unknown as ProgressInput)
      reply = outcome.reply

      return outcome.bar
    })

    return { result: reply }
  }).catch(() => ({ result: 'The workbar could not update this time.' }))

  // A slash command starts its task's bar, then runs as written (its prompt runs the skill).
  on('command.run', async ($, e, next) => {
    const key = e.command.replace(/^workbar:/, '')

    if (key === 'health') {
      try {
        const reading = await measure($)
        await update($, guard, g => ({ ...g, ...reading, rows: reading.rows.length > 0 ? reading.rows : g.rows }), { lasts: 'transcript' })
      } catch {
        // Show the last reading.
      }
      await openHealth($, true)

      return { text: 'Session health is open.', isTextDisplayOnly: true as const }
    }
    if (key === 'facts') {
      const current = await read($, guard)
      const text = current.facts.length === 0 ? 'No facts saved yet.' : `Saved facts (${current.facts.length}):\n${current.facts.map(f => `* ${factLine(f)}`).join('\n')}`

      return { text, isTextDisplayOnly: true as const }
    }


    if (COMMANDS.has(key)) {
      const preset = PRESETS[key]
      const client = e.args.trim()
      const started =
        key === 'weekly' ? newBar('weekly', client || 'All accounts', []) : newBar(key, client, preset?.stages ?? [])
      await update($, bar, () => started)
    }

    return next(e)
  }).catch(($, e, next) => next(e))

  // A question to the person is a gate: the bar waits on it until it is answered.
  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const asked = (e as unknown as { questions?: { header?: string; question?: string }[] }).questions?.[0]
    const need = (asked?.question ?? asked?.header ?? 'your pick').replace(/\s+/g, ' ').trim().slice(0, 80)
    let didSet = false
    await update($, bar, current => {
      didSet = current !== null && current.finished === null && current.waiting === null

      return didSet && current !== null ? { ...current, waiting: need } : current
    })

    try {
      return await next(e)
    } finally {
      if (didSet) {
        await update($, bar, current => (current === null || current.waiting !== need ? current : { ...current, waiting: null }))
      }
    }
  }).catch(($, e, next) => next(e))

  // When Claude stops mid-task, it is waiting on the person.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      await update($, bar, current =>
        current === null || current.finished !== null || current.waiting !== null
          ? current
          : { ...current, waiting: 'your reply to carry on' },
      )
    }
    const done = await next(e)
    if (e.agentId === undefined) await checkGuard($)

    return done
  })

  // The person answered: back to work.
  on('prompt.submit', async ($, e, next) => {
    if (e.isMeta !== true) {
      await update($, bar, current => (current === null || current.waiting === null ? current : { ...current, waiting: null }))
    }

    return next(e)
  }).catch(($, e, next) => next(e))

  // The bar: one plain text line above the prompt.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const current = await read($, bar)

    const extra = guardLine(await read($, guard))

    if ((current === null && extra === null) || e.props.hasSurvey) {
      return next(e)
    }
    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {current !== null && <Text bold={current.waiting !== null}>{barLine(current)}</Text>}
        {extra !== null && <Text bold={extra.startsWith('AUTOCOMPACT')}>{extra}</Text>}
      </Box>
    )
  })

  // The bar's own tool calls add nothing to the chat; the full view (ctrl+o) still shows them.
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if ((e.props.tool !== TOOL_ID && e.props.tool !== FACTS_TOOL_ID) || e.props.isExpanded === true) {
      return next(e)
    }
    const { Box } = $.ui.resolve(e)

    return <Box />
  })
}
