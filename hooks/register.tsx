import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Bar, Guard, PathRequest, UsageRow, UsageView } from '../types'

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
  messageRows,
  meter,
  newGuard,
  noteFor,
  removeFacts,
  saveFacts,
  status,
  toCompact,
  toolRows,
  usageRows,
} from './guard'
import { addStep, detailOf, startRequest, tokensOf, toolName } from './path'
import { PRESETS, WEEKLY_CALLS, barLine, newBar } from './stages'

// The bar above the prompt. Change the shape tag when Bar's fields change, so a value an
// earlier version stored is declined rather than misread.
const bar = atom({ plugin: 'workbar', key: 'bar' } as const, null as Bar | null, { shape: 'bar-1' })

// The long session guard: context fill, saved facts. Kept with the transcript, so a resumed
// session still has its facts and /clear starts clean.
const guard = atom({ plugin: 'workbar', key: 'guard' } as const, newGuard(), { shape: 'guard-3' })
// Claude's path, and which tab of Session health shows.
const path = atom({ plugin: 'workbar', key: 'path' } as const, [] as PathRequest[], { shape: 'path-1' })
const view = atom({ plugin: 'workbar', key: 'view' } as const, { tab: 'overview', request: null } as UsageView, { shape: 'view-1' })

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
    messages: messageRows(usage.context.breakdown?.messageBreakdown),
    tools: toolRows(usage.context.breakdown?.messageBreakdown),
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
        const next = {
          ...g,
          percent: reading.percent,
          used: reading.used,
          compactAt: reading.compactAt,
          rows: reading.rows.length > 0 ? reading.rows : g.rows,
          messages: reading.messages.length > 0 ? reading.messages : g.messages,
          tools: reading.tools.length > 0 ? reading.tools : g.tools,
          weekly: reading.weekly,
        }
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



  // Every tool call of the main conversation joins Claude's path, with the size of its result.
  on('tool.call', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId === undefined && e.tool !== TOOL_ID && e.tool !== FACTS_TOOL_ID) {
      const input = e as unknown as Record<string, unknown>
      const step = { tool: toolName(e.tool), detail: detailOf(input), tokens: tokensOf(result) }
      await update($, path, list => addStep(list, step)).catch(() => undefined)
    }

    return result
  })

  // Session health: big, plain text, readable at any pane size. Three tabs: Overview,
  // Context flow (where the context goes) and Path (what Claude did for each prompt).
  on('ui.render', { component: 'Pane', requestId: HEALTH_PANE }, async ($, e) => {
    const { Box, Text, Button } = $.ui.resolve(e)
    const g = await read($, guard)
    const v = await read($, view)
    const small = e.props.placement === 'widget'
    const setTab = (tab: UsageView['tab']) => () => void update($, view, cur => ({ ...cur, tab }))

    const bars = (rows: UsageRow[], width = 12) => {
      const top = rows.reduce((n, r) => Math.max(n, r.tokens), 0)

      return rows.map(r => (
        <Text size="heading">
          {meter(top === 0 ? 0 : (r.tokens / top) * 100, width)} {kTokens(r.tokens)} {r.name}
        </Text>
      ))
    }

    const header = (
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
      </Box>
    )

    if (small) {
      return (
        <Box flexDirection="column" padding={1}>
          {header}
          <Text size="heading">Saved facts: {g.facts.length}</Text>
        </Box>
      )
    }

    const tabs = (
      <Box flexDirection="row" gap={2}>
        <Button key="tab-overview" hotkey="1" variant={v.tab === 'overview' ? 'primary' : 'secondary'} onPress={setTab('overview')}>
          Overview
        </Button>
        <Button key="tab-flow" hotkey="2" variant={v.tab === 'flow' ? 'primary' : 'secondary'} onPress={setTab('flow')}>
          Context flow
        </Button>
        <Button key="tab-path" hotkey="3" variant={v.tab === 'path' ? 'primary' : 'secondary'} onPress={setTab('path')}>
          Path
        </Button>
      </Box>
    )

    if (v.tab === 'flow') {
      const used = g.rows.filter(r => r.kind === 'used')
      const free = g.rows.filter(r => r.kind === 'free')
      const reserved = g.rows.filter(r => r.kind === 'buffer')

      return (
        <Box flexDirection="column" gap={2} padding={2}>
          {tabs}
          {header}
          {g.rows.length === 0 && <Text size="heading">No breakdown yet. It fills in after Claude's next reply.</Text>}
          {used.length > 0 && (
            <Box flexDirection="column">
              <Text size="title" weight="bold">
                In use
              </Text>
              {bars(used)}
            </Box>
          )}
          {g.messages.length > 0 && (
            <Box flexDirection="column">
              <Text size="title" weight="bold">
                Inside Messages
              </Text>
              {bars(g.messages)}
            </Box>
          )}
          {g.tools.length > 0 && (
            <Box flexDirection="column">
              <Text size="title" weight="bold">
                Heaviest tools
              </Text>
              {bars(g.tools)}
            </Box>
          )}
          {(free.length > 0 || reserved.length > 0) && (
            <Box flexDirection="column">
              <Text size="title" weight="bold">
                Free and reserved
              </Text>
              {[...free, ...reserved].map(r => (
                <Text size="heading">
                  {kTokens(r.tokens)} {r.name}
                </Text>
              ))}
            </Box>
          )}
        </Box>
      )
    }

    if (v.tab === 'path') {
      const list = await read($, path)
      const at = v.request === null ? list.length - 1 : Math.min(v.request, list.length - 1)
      const shown = list[at]
      const go = (to: number) => () => void update($, view, cur => ({ ...cur, request: to }))

      return (
        <Box flexDirection="column" gap={2} padding={2}>
          {tabs}
          {shown === undefined ? (
            <Text size="heading">No requests yet. Each prompt you send shows here with every step Claude took.</Text>
          ) : (
            <Box flexDirection="column" gap={1}>
              <Box flexDirection="row" gap={2}>
                {at > 0 && (
                  <Button key="path-earlier" hotkey="[" onPress={go(at - 1)}>
                    Earlier request
                  </Button>
                )}
                <Text size="heading" weight="bold">
                  Request {at + 1} of {list.length}
                </Text>
                {at < list.length - 1 && (
                  <Button key="path-later" hotkey="]" onPress={go(at + 1)}>
                    Later request
                  </Button>
                )}
              </Box>
              <Text size="title" weight="bold">
                {shown.prompt === '' ? '(empty prompt)' : shown.prompt}
              </Text>
              <Text size="heading">
                {shown.steps.length} step{shown.steps.length === 1 ? '' : 's'}, about {kTokens(shown.steps.reduce((n, s) => n + s.tokens, 0))} tokens brought back
              </Text>
              {shown.steps.length === 0 && <Text size="heading">No tool calls. Claude answered straight away.</Text>}
              {shown.steps.map((step, i) => (
                <Box flexDirection="column">
                  <Text size="heading" weight="bold">
                    {i + 1}. {step.tool} ({kTokens(step.tokens)})
                  </Text>
                  {step.detail !== '' && <Text size="body">{step.detail}</Text>}
                </Box>
              ))}
            </Box>
          )}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" gap={2} padding={2}>
        {tabs}
        {header}
        <Text size="heading" weight="semibold">
          {status(g.percent)}
        </Text>
        {(g.weekly !== null || g.compactions > 0) && (
          <Box flexDirection="column">
            {g.weekly !== null && <Text size="heading">Weekly limit: {g.weekly}% used</Text>}
            {g.compactions > 0 && <Text size="heading">Compacted {g.compactions}x this session</Text>}
          </Box>
        )}
        <Box flexDirection="column">
          <Text size="title" weight="bold">
            Saved facts: {g.facts.length}
          </Text>
          {g.facts.length === 0 && <Text size="heading">Claude saves each number here as it verifies it.</Text>}
          {g.facts.slice(-40).map(f => (
            <Text size="heading">{factLine(f)}</Text>
          ))}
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
        await update(
          $,
          guard,
          g => ({
            ...g,
            ...reading,
            rows: reading.rows.length > 0 ? reading.rows : g.rows,
            messages: reading.messages.length > 0 ? reading.messages : g.messages,
            tools: reading.tools.length > 0 ? reading.tools : g.tools,
          }),
          { lasts: 'transcript' },
        )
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
      await update($, path, list => startRequest(list, e.text))
      await update($, view, v => ({ ...v, request: null }))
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
