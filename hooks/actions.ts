// What each call of the progress tool does to the bar. Pure: the bar in, the bar out, and
// a short reply for Claude, so tests can run every action directly.

import type { Bar } from '../types'
import { PRESETS, barLine, clean, newBar, weeklyStages } from './stages'

export type ProgressInput = {
  action?: string
  task?: string
  client?: string
  stages?: unknown
  steps_done?: unknown
  steps_total?: unknown
  need?: string
  observed?: unknown
  pattern?: unknown
  inference?: unknown
  gap?: unknown
  what?: string
  saved_to?: string
}

const count = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0)

const names = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.flatMap(item => (typeof item === 'string' && item.trim() !== '' ? [clean(item, 60)] : []))
    : []

type Outcome = { bar: Bar | null; reply: string }

const start = (current: Bar | null, input: ProgressInput): Outcome => {
  const kind = clean(input.task, 40).toLowerCase()
  const preset = PRESETS[kind]

  if (kind === 'weekly') {
    const bar = newBar('weekly', input.client ?? 'All accounts', weeklyStages(names(input.stages)))

    return { bar, reply: `Started. ${barLine(bar)}` }
  }

  // A preset always runs on the person's own stages; stages passed for it are not used.
  if (preset !== undefined) {
    const bar = newBar(kind, input.client ?? '', preset.stages)

    return { bar, reply: `Started. ${barLine(bar)}` }
  }
  const stages = names(input.stages)

  if (stages.length === 0) {
    return {
      bar: current,
      reply:
        'Not started: give the stages. For another skill or mode, its own steps; for anything else, split the task into stages first.',
    }
  }
  const bar = newBar('custom', input.client ?? '', stages, input.task === undefined || input.task === '' ? 'Task' : input.task)

  return { bar, reply: `Started. ${barLine(bar)}` }
}

export const apply = (current: Bar | null, input: ProgressInput): Outcome => {
  if (input.action === 'start') return start(current, input)
  if (current === null) return { bar: null, reply: 'No bar is running. Call start first.' }
  if (input.action === 'clear') return { bar: null, reply: 'Bar cleared.' }
  if (current.finished !== null) return { bar: current, reply: 'This task is finished. Call start for the next one.' }

  const total = current.stages.length
  let next: Bar

  switch (input.action) {
    case 'step': {
      const of = count(input.steps_total)

      if (of === 0) return { bar: current, reply: 'Give steps_total, the steps in the current stage.' }
      next = { ...current, stepsTotal: of, stepsDone: Math.min(count(input.steps_done), of), waiting: null }
      break
    }
    case 'done':
    case 'skip': {
      if (total === 0) {
        return { bar: current, reply: 'The stages are not set yet. For weekly, call start with the account names as stages.' }
      }
      if (current.done >= total) return { bar: current, reply: 'Every stage is done. Call finish.' }
      next = {
        ...current,
        done: current.done + 1,
        skipped: input.action === 'skip' ? [...current.skipped, current.done] : current.skipped,
        stepsDone: 0,
        stepsTotal: 0,
        waiting: null,
      }
      break
    }
    case 'wait':
      next = { ...current, waiting: clean(input.need, 80) || 'your pick' }
      break
    case 'findings': {
      if (current.findings === null) return { bar: current, reply: 'Findings are counted for audits and research packs only.' }
      const f = current.findings
      next = {
        ...current,
        findings: {
          observed: f.observed + count(input.observed),
          pattern: f.pattern + count(input.pattern),
          inference: f.inference + count(input.inference),
          gap: f.gap + count(input.gap),
        },
      }
      break
    }
    case 'finish':
      next = {
        ...current,
        done: total,
        stepsDone: 0,
        stepsTotal: 0,
        waiting: null,
        finished: { what: clean(input.what, 100) || `${current.task} finished`, savedTo: clean(input.saved_to, 100) },
      }
      break
    default:
      return { bar: current, reply: `Unknown action "${input.action ?? ''}". Use start, step, done, skip, wait, findings, finish or clear.` }
  }

  return { bar: next, reply: barLine(next) }
}
