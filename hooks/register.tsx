import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Bar } from '../types'

import { apply } from './actions'
import type { ProgressInput } from './actions'
import { PRESETS, WEEKLY_CALLS, barLine, newBar } from './stages'

// The bar above the prompt. Change the shape tag when Bar's fields change, so a value an
// earlier version stored is declined rather than misread.
const bar = atom({ plugin: 'workbar', key: 'bar' } as const, null as Bar | null, { shape: 'bar-1' })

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

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: TOOL,
      description:
        "Moves the workbar, the progress bar above the person's prompt: start, step, done, skip, wait, findings, finish, clear. The Workbar section of your instructions says when.",
      inputSchema: SCHEMA,
      isDeferred: false,
    })

    return next(e)
  })

  // Claude's instructions carry the Workbar section, after everything else.
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)

    return { sections: [...composed.sections, { id: 'workbar:guide', text: GUIDE, scope: 'session' as const }] }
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

    return next(e)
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

    if (current === null || e.props.hasSurvey) {
      return next(e)
    }
    const { Text } = $.ui.resolve(e)

    return <Text bold={current.waiting !== null}>{barLine(current)}</Text>
  })

  // The bar's own tool calls add nothing to the chat; the full view (ctrl+o) still shows them.
  on('ui.render', { component: 'ToolUse' }, async ($, e, next) => {
    if (e.props.tool !== TOOL_ID || e.props.isExpanded === true) {
      return next(e)
    }
    const { Box } = $.ui.resolve(e)

    return <Box />
  })
}
