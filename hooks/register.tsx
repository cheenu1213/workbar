import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Bar, BarOff, Guard, PathRequest, UsageRow, UsageView } from '../types'

import { answered, apply, resumed } from './actions'
import type { ProgressInput } from './actions'
import {
  FACTS_TOOL,
  FACTS_TOOL_ID,
  HEALTH_PANE,
  LIMITS,
  MAX_FACTS,
  SHOWN_FACTS,
  SOON_AT,
  afterCompactNote,
  compactInstructions,
  factLine,
  factsSection,
  fillText,
  guardLine,
  isSoon,
  kTokens,
  messageRows,
  meter,
  modeOf,
  newGuard,
  noteFor,
  removeFacts,
  saveFacts,
  soonToast,
  status,
  toCompact,
  tokensText,
  toolRows,
  usageRows,
} from './guard'
import { addStep, detailOf, startRequest, startsRequest, tokensOf, toolName } from './path'
import { PRESETS, WEEKLY_CALLS, barLine, clientOf, isHeld, newBar, stop } from './stages'

// The bar above the prompt. Change the shape tag when Bar's fields change, so a value an
// earlier version stored is declined rather than misread.
const bar = atom({ plugin: 'workbar', key: 'bar' } as const, null as Bar | null, { shape: 'bar-2' })
// The task the person typed /bar-off on, or null. While it is set, Claude's calls for that
// task do not bring the bar back.
const off = atom({ plugin: 'workbar', key: 'off' } as const, null as BarOff | null, { shape: 'off-1' })
const BAR_IS_OFF = 'The person turned the bar off for this task. Carry on without it, and do not start it again until the task changes.'

// The long session guard: context fill, saved facts. Kept with the transcript, so a resumed
// session still has its facts and /clear starts clean.
const guard = atom({ plugin: 'workbar', key: 'guard' } as const, newGuard(), { shape: 'guard-4' })
// Claude's path, and which tab of Session health shows. Both are kept for the running session
// only, not with the transcript, so a resumed session starts with an empty Path.
const path = atom({ plugin: 'workbar', key: 'path' } as const, [] as PathRequest[], { shape: 'path-1' })
const view = atom({ plugin: 'workbar', key: 'view' } as const, { tab: 'overview', request: null } as UsageView, { shape: 'view-1' })

const TOOL = 'progress'
const TOOL_ID = 'mcp__workbar__progress'
// Every preset has a slash command of the same name (commands/<key>.md).
const KEYS = Object.keys(PRESETS)
const COMMANDS = new Set(KEYS)
// The person types this to remove the bar.
const BAR_OFF = 'bar-off'
// The plugin's own commands that only show or remove something. Typing one answers no gate.
const QUIET = new Set(['facts', 'health', BAR_OFF])

// One line per preset for Claude: its skill, its stages, its approvals and what may be skipped.
// The skill names come from PRESETS, so this text cannot drift from the commands.
const presetLine = (key: string) => {
  const preset = PRESETS[key]
  if (preset === undefined) return ''
  const runs = preset.mode === undefined ? preset.skill : `${preset.skill}, ${preset.mode}`
  const stages = key === 'weekly' ? `one stage per account, then ${WEEKLY_CALLS}` : preset.stages.join(' > ')
  const gates = Object.entries(preset.gates ?? {}).map(([stage, need]) => `${stage} (${need})`)
  const approvals = gates.length === 0 ? '' : `. Approvals: ${gates.join(' and ')}`
  const optional = (preset.optional ?? []).length === 0 ? '' : `. Skip when not needed: ${(preset.optional ?? []).join(', ')}`

  return `- ${key} (${runs}): ${stages}${approvals}${optional}`
}

// What Claude reads in its instructions: when and how to move the bar.
export const GUIDE = `# Workbar

A one line progress bar above the person's prompt shows the task you are working on. Keep it true with the ${TOOL_ID} tool, from the main conversation only. Never mention the bar or these calls in the chat.

Use it for the person's daily tasks and any job with more than two steps: an account audit, a weekly review, a creative brief, a video, a video edit, a research pack, a client report, any other skill or mode, or anything else that runs in stages. Skip it for quick questions.

Actions:
- start: when you begin a task. task is a preset key (${KEYS.join(', ')}) plus client. A preset always uses the person's own stages, so pass none. For weekly, call start again as soon as you know the accounts, with the account names as stages. The bar adds "${WEEKLY_CALLS}" at the end. For any other skill or mode, pass its own steps as stages and a short task name. For anything else, split the task into stages (and steps) yourself before you start, then pass the stages. Starting replaces the bar: call it again when the person switches tasks, and not otherwise. A slash command (${KEYS.map(key => `/${key}`).join(', ')}) has already started its bar, so do not call start for it again. A start for the task and client already on the bar changes nothing.
- start with at: to pick a job up again at a later stage, pass at, the number of the stage it reached. The bar begins there. This also moves a bar a slash command just started. Once a stage is done in this session, a start with at is refused when it would pass an approval the person has not given.
- One step only: when the person asks for a single step of a preset, do not use the preset. Call start with the client, a short task name that is not a preset key (such as Captions), and that one step as its only stage.
- done: the current stage really finished. Only when its work is complete, never ahead of the work and never to show movement. skip: a stage that does not apply this time.
- step: optional, for a stage you split into steps: steps_done of steps_total, sent only after a step really finishes.
- wait: whenever you stop at a gate for the person's pick, approval, or input, with need: a few words on what you need from them. Send it before you ask.
- Approvals: a stage listed below with an approval cannot be skipped. Send wait when you ask for the approval, then stop. Its done is refused until the person answers, however often you call it. Only the person's own reply or answered question card counts. A background notification or a question card that closed with no answer does not. If their answer is not the approval, send wait again before you stop.
- findings: audits and research packs only. Each time you label findings, add how many new ones of each label: observed, pattern, inference, gap.
- finish: when the task is done, with what (what got finished, a few words) and saved_to (where it was saved, or empty when it was not saved).
- clear: removes the bar. Use it when the person dropped the task, or moved on to something else without finishing it. Never leave a stale bar up. To start the same task over from stage 1, call clear, then start.

The presets and the skill each runs:
${KEYS.map(presetLine).join('\n')}

A slash command runs its named skill and nothing else. A skill counts as available when its name ends with the named skill, so anthropic-skills:senior-media-buyer is senior-media-buyer. If no such skill is available in this session, call clear, tell the person in one line which skill is missing, and stop. Never run a command's stages from memory without the skill. When the person asks for the same kind of work in plain words and the preset's skill is missing, do not use the preset. Start a task with your own stages instead.`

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
      description: `start: a preset key (${KEYS.join(', ')}), or a short name for any other task.`,
    },
    client: { type: 'string', description: 'start: the client, as the person names it.' },
    stages: {
      type: 'array',
      items: { type: 'string' },
      description: "start: weekly's account names, another skill's own steps, or your own split. Not for the other presets.",
    },
    at: { type: 'integer', minimum: 1, description: 'start: the stage number to begin at, for a job picked up again. Leave out to begin at stage 1.' },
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
      description: `save: the verified facts, one per number. The file holds ${MAX_FACTS}. A fact with the same label and client replaces the old one.`,
      items: {
        type: 'object',
        properties: {
          label: {
            type: 'string',
            description: `What it is, such as "30 day CPL". The client goes in client, not here. At most ${LIMITS.label} characters.`,
          },
          value: {
            type: 'string',
            description: `The exact value as verified, with units and dates, such as "$37.08 (Aug 24 to Sep 22)". At most ${LIMITS.value} characters. A longer one is refused, not cut.`,
          },
          source: { type: 'string', description: `Where it came from: the export, screenshot, file or message. At most ${LIMITS.source} characters.` },
          client: { type: 'string', description: `The client it belongs to, such as "Client A", or empty. At most ${LIMITS.client} characters.` },
        },
        required: ['label', 'value', 'source'],
      },
    },
    labels: { type: 'array', items: { type: 'string' }, description: 'remove: the labels to remove.' },
    client: { type: 'string', description: 'remove: the client those labels were saved under, or empty when they were saved with none.' },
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

// Kept across sessions in the plugin's own store: true once the person pressed Keep closed in
// Session health. It then stays closed at the start of a session until they type /health.
const CLOSED_KEY = 'health-closed'

// /health asks for the whole window; at session start it takes the ordinary seat beside the chat.
const openHealth = ($: EngineInterface, isFull = false) =>
  $.ui.open({ id: HEALTH_PANE, title: 'Session health', columns: 60, ...(isFull ? { placement: 'full' as const } : {}) })

// Tool calls of the main conversation since the module loaded. The guard also checks the fill
// on every 5th one, so a long turn full of tool calls still gets its notes.
let calls = 0
// True while the reminder after a compaction could not be appended. The next check sends it.
let owesAfterNote = false

// The reminder after a compaction, with the facts file as it stands. A refused or failed
// append is owed, like a refused 70% or 85% note.
const sendAfterNote = async ($: EngineInterface) => {
  const sent = (await $.session
    .append({ message: { type: 'user', content: [{ type: 'text', text: afterCompactNote(await read($, guard)) }] } })
    .catch(() => ({ deny: 'failed' }))) as { deny?: string } | undefined
  owesAfterNote = sent?.deny !== undefined
}

// After each reply and during long turns: read the context fill, and at 70% and 85% tell
// Claude to save what is missing. A level counts as told only once its note really went in,
// so a refused note is sent again at the next check.
const checkGuard = async ($: EngineInterface) => {
  try {
    if (owesAfterNote) await sendAfterNote($)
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
          isAuto: reading.isAuto,
          rows: reading.rows.length > 0 ? reading.rows : g.rows,
          messages: reading.messages.length > 0 ? reading.messages : g.messages,
          tools: reading.tools.length > 0 ? reading.tools : g.tools,
          weekly: reading.weekly,
        }
        due = reading.percent === null ? null : noteFor(g, reading.percent, reading)

        return next
      },
      { lasts: 'transcript' },
    )
    const fired = due as { note: string; level: number } | null
    if (fired !== null) {
      const sent = (await $.session.append({ message: { type: 'user', content: [{ type: 'text', text: fired.note }] } })) as { deny?: string } | undefined
      if (sent?.deny !== undefined) return
      await update($, guard, g => ({ ...g, warnedAt: Math.max(g.warnedAt, fired.level) }), { lasts: 'transcript' })
      if (fired.level >= SOON_AT) $.ui.toast(soonToast(modeOf(reading)))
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
    await $.command.register({ name: BAR_OFF, description: 'Remove the progress bar above the prompt' })
    await $.command.register({ name: 'facts', description: 'List the facts Claude saved this session' })
    // Session health opens by itself only where a person can see it, and only if they did
    // not press Keep closed before. A store that cannot be read counts as not closed.
    if (e.isInteractive && e.surface !== null) {
      const isClosed = await $.store.get(CLOSED_KEY).then(value => value === true, () => false)
      if (!isClosed) void openHealth($).catch(() => undefined)
    }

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
    if (input.action !== 'save' && input.action !== 'remove') {
      return { result: 'Unknown action. Nothing changed. Use save, remove or list.' }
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
  // Claude is reminded to take numbers from the file, and the reminder carries the file.
  // A summary worked out ahead of time (precompute) gets the same instructions, but it has
  // not replaced anything yet, so the count, the warnings and the reminder wait.
  on('session.compact', async ($, e, next) => {
    if (e.agentId !== undefined) return next(e)
    const current = await read($, guard)
    if (e.trigger === 'precompute') return next({ ...e, instructions: compactInstructions(current, e.instructions) })
    const done = await next({ ...e, instructions: compactInstructions(current, e.instructions) })

    if (done.skip === undefined) {
      await update($, guard, g => ({ ...g, compactions: g.compactions + 1, warnedAt: 0, percent: null, used: null, compactAt: null }), {
        lasts: 'transcript',
      })
      await sendAfterNote($)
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
      calls += 1
      if (calls % 5 === 0 || step.tokens >= 2000) await checkGuard($)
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
    // Keep closed: remembered across sessions first, then the pane goes.
    const keepClosed = async () => {
      await $.store.set(CLOSED_KEY, true).catch(() => undefined)
      await $.ui.close({ id: HEALTH_PANE }).catch(() => undefined)
    }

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
          {fillText(g)}
        </Text>
        {g.percent !== null && (
          <Text size="title" weight="bold">
            {meter(g.percent, small ? 12 : 24)}
          </Text>
        )}
        {tokensText(g) !== null && <Text size="heading">{tokensText(g)}</Text>}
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
          {status(g)}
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
          {g.facts.length > SHOWN_FACTS && (
            <Text size="heading">
              Showing the newest {SHOWN_FACTS} of {g.facts.length}. /facts lists all.
            </Text>
          )}
          {g.facts.slice(-SHOWN_FACTS).map(f => (
            <Text size="heading">{factLine(f)}</Text>
          ))}
        </Box>
        <Box flexDirection="column">
          <Button key="keep-closed" variant="secondary" onPress={keepClosed}>
            Keep closed
          </Button>
          <Text size="body">Closes this pane in every new session. Type /health to bring it back.</Text>
        </Box>
      </Box>
    )
  })

  // The progress tool. A subagent's call moves nothing: the bar follows the main conversation.
  on('tool.run', { tool: TOOL_ID }, async ($, e) => {
    if (e.agentId !== undefined) {
      return { result: 'Only the main conversation moves the workbar.' }
    }
    // After /bar-off the bar stays off for that task. A start for another task brings it back.
    const removed = await read($, off)
    if (removed !== null) {
      const input = e as unknown as ProgressInput
      const fresh = input.action === 'start' ? apply(null, input).bar : null
      const isSame = fresh === null || (fresh.kind === removed.kind && fresh.task === removed.task && (fresh.client === '' || fresh.client === removed.client))
      if (isSame) return { result: BAR_IS_OFF }
      await update($, off, () => null)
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
      await $.store.delete(CLOSED_KEY).catch(() => undefined)
      await openHealth($, true)

      return { text: 'Session health is open.', isTextDisplayOnly: true as const }
    }
    if (key === 'facts') {
      const current = await read($, guard)
      const text = current.facts.length === 0 ? 'No facts saved yet.' : `Saved facts (${current.facts.length}):\n${current.facts.map(f => `* ${factLine(f)}`).join('\n')}`

      return { text, isTextDisplayOnly: true as const }
    }


    if (key === BAR_OFF) {
      let had = false
      let removed: BarOff | null = null
      await update($, bar, current => {
        had = current !== null
        // An open task is remembered, so Claude's next call for it does not bring the bar back.
        removed = current !== null && current.finished === null ? { kind: current.kind, task: current.task, client: current.client } : null

        return null
      })
      if (removed !== null) await update($, off, () => removed)

      return { text: had ? 'The progress bar is off. It comes back with the next task.' : 'No progress bar is showing.', isTextDisplayOnly: true as const }
    }

    if (COMMANDS.has(key)) {
      const preset = PRESETS[key]
      // The client is what was typed before any file path, link or brief ID.
      // /weekly takes accounts or notes, not a client, so its bar always reads All accounts.
      const started = key === 'weekly' ? newBar('weekly', 'All accounts', []) : newBar(key, clientOf(e.args), preset?.stages ?? [])
      // The same task for the same client, still open: the bar keeps its progress.
      await update($, bar, current =>
        current !== null && current.finished === null && current.kind === started.kind && current.client === started.client ? current : started,
      )
      await update($, off, () => null)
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

      return didSet && current !== null ? stop(current, need) : current
    })
    let isAnswered = false

    try {
      const result = await next(e)
      // A refused or failed card, one that closed by itself while the person was away, and a
      // request for more questions are not an answer.
      const record = (result as { result?: unknown }).result as { afkTimeoutMs?: unknown; followUp?: unknown } | null | undefined
      const isUnattended = typeof record === 'object' && record !== null && (record.afkTimeoutMs !== undefined || record.followUp === true)
      isAnswered = result.deny === undefined && result.isError !== true && !isUnattended

      return result
    } finally {
      // Answered: back to work, whether this hook or Claude's own wait set the gate.
      // Not answered: only the wait this hook set comes down, and an approval stays open.
      if (isAnswered) await update($, bar, answered)
      else if (didSet) await update($, bar, current => (current === null || isHeld(current) || current.waiting !== need ? current : { ...current, waiting: null }))
    }
  }).catch(($, e, next) => next(e))

  // When Claude stops mid-task, it is waiting on the person.
  on('turn.complete', async ($, e, next) => {
    if (e.agentId === undefined) {
      await update($, bar, current =>
        current === null || current.finished !== null || current.waiting !== null
          ? current
          : stop(current, 'your reply to carry on'),
      )
    }
    const done = await next(e)
    if (e.agentId === undefined) await checkGuard($)

    return done
  })

  // The person answered: back to work. A prompt nobody typed answers nothing.
  on('prompt.submit', async ($, e, next) => {
    if (e.isMeta !== true) {
      // /facts, /health and /bar-off are not an answer: a gate stays up.
      const isQuiet = QUIET.has((e.command?.name ?? '').replace(/^workbar:/, ''))
      // Only the person's own prompts answer a gate or start a request on the Path. A
      // notification, a schedule and another session's message wake Claude, so a plain wait
      // ends, and an approval stays open. The plugin's own display commands change nothing.
      const isPerson = startsRequest(e.origin as { kind?: string; asUser?: boolean } | undefined)
      if (!isQuiet) await update($, bar, isPerson ? answered : resumed)
      if (!isQuiet && isPerson) {
        await update($, path, list => startRequest(list, e.text))
        await update($, view, v => ({ ...v, request: null }))
      }
    }

    return next(e)
  }).catch(($, e, next) => next(e))

  // The bar: one plain text line above the prompt.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const current = await read($, bar)

    const shownGuard = await read($, guard)
    const extra = guardLine(shownGuard)

    if ((current === null && extra === null) || e.props.hasSurvey) {
      return next(e)
    }
    const { Box, Text } = $.ui.resolve(e)

    return (
      <Box flexDirection="column">
        {current !== null && <Text bold={current.waiting !== null}>{barLine(current)}</Text>}
        {extra !== null && <Text bold={isSoon(shownGuard)}>{extra}</Text>}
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
