// What each call of the progress tool does to the bar. Pure: the bar in, the bar out, and
// a short reply for Claude, so tests can run every action directly.

import type { Bar } from '../types'
import { answer, barLine, clean, gateNeed, isHeld, newBar, presetOf, resume, startAt, weeklyStages } from './stages'

export type ProgressInput = {
  action?: string
  task?: string
  client?: string
  at?: unknown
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

const KEPT = 'Already started, kept as it is. To start it over from stage 1, call clear, then start.'

const started = (bar: Bar, at: number): Outcome => {
  const placed = startAt(bar, at)

  return { bar: placed, reply: `Started${placed.done > 0 ? ` at stage ${placed.done + 1}` : ''}. ${barLine(placed)}` }
}

const start = (current: Bar | null, input: ProgressInput): Outcome => {
  const kind = clean(input.task, 40).toLowerCase()
  const preset = presetOf(kind)
  const at = count(input.at)
  const client = clean(input.client, 40)
  // The same task, still open: a slash command started it, or Claude called start twice.
  const open = current !== null && current.finished === null && current.kind === kind ? current : null

  if (kind === 'weekly') {
    const stages = weeklyStages(names(input.stages))

    // Nothing new to list, or the same accounts again: the review keeps its progress.
    if (open !== null && (stages.length === 0 || stages.join('|') === open.stages.join('|'))) {
      return { bar: open, reply: `${KEPT} ${barLine(open)}` }
    }

    return started(newBar('weekly', client || open?.client || 'All accounts', stages), at)
  }

  // A preset always runs on the person's own stages. Stages passed for it are not used.
  if (preset !== undefined) {
    if (open !== null && (client === '' || client === open.client)) {
      // Same task and client: kept, unless Claude places a job picked up again at its stage.
      if (at <= 1 || at === open.done + 1) return { bar: open, reply: `${KEPT} ${barLine(open)}` }
      if (isHeld(open)) {
        return { bar: open, reply: `Not moved: the person has not answered yet. Stop and wait for them to ${gateNeed(open) ?? 'answer'}. ${barLine(open)}` }
      }
      // Work already done in this session: a jump forward never passes an approval the person has not given.
      const gates = preset.gates ?? {}
      const crossed =
        open.done === 0 ? -1 : preset.stages.findIndex((name, i) => i >= open.done && i < at - 1 && Object.hasOwn(gates, name) && !open.answered.includes(i))

      if (crossed !== -1) {
        const name = preset.stages[crossed] ?? ''

        return { bar: open, reply: `Not moved: "${name}" needs the person's approval first (${gates[name] ?? ''}). ${barLine(open)}` }
      }

      return started(newBar(kind, open.client, preset.stages), at)
    }

    return started(newBar(kind, client, preset.stages), at)
  }
  const stages = names(input.stages)
  const label = clean(input.task, 40) || 'Task'

  // The same custom task, client and stages, still open: kept, as the guide says.
  if (
    current !== null &&
    current.finished === null &&
    current.kind === 'custom' &&
    current.task === label &&
    (client === '' || client === current.client) &&
    stages.join('|') === current.stages.join('|') &&
    (at <= 1 || at === current.done + 1)
  ) {
    return { bar: current, reply: `${KEPT} ${barLine(current)}` }
  }

  if (stages.length === 0) {
    return {
      bar: current,
      reply:
        'Not started: give the stages. For another skill or mode, pass its own steps. For anything else, split the task into stages first.',
    }
  }

  return started(newBar('custom', client, stages, label), at)
}

/** The person answered, by a reply or a question card. */
export const answered = (current: Bar | null): Bar | null => (current === null ? null : answer(current))

/** A prompt no person typed came in, such as a background notification or a scheduled task. */
export const resumed = (current: Bar | null): Bar | null => (current === null ? null : resume(current))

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
      // A step never ends an approval the person has not answered.
      next = { ...current, stepsTotal: of, stepsDone: Math.min(count(input.steps_done), of), waiting: isHeld(current) ? current.waiting : null }
      break
    }
    case 'done':
    case 'skip': {
      if (total === 0) {
        return { bar: current, reply: 'The stages are not set yet. For weekly, call start with the account names as stages.' }
      }
      if (current.done >= total) return { bar: current, reply: 'Every stage is done. Call finish.' }
      const need = gateNeed(current)

      if (need !== null && input.action === 'skip') {
        return { bar: current, reply: `Not skipped: "${current.stages[current.done] ?? ''}" holds the person's approval (${need}). It cannot be skipped.` }
      }
      // An approval stage finishes only after Claude asked: the first done turns into the question.
      if (need !== null && !current.asked.includes(current.done)) {
        const held = { ...current, waiting: need, asked: [...current.asked, current.done] }

        return { bar: held, reply: `Not moved: this stage holds the person's approval. Ask them to ${need}, stop, and call done only after they do. ${barLine(held)}` }
      }
      // Asked, and no reply or answered question came since. Calling done again changes nothing.
      if (need !== null && !current.answered.includes(current.done)) {
        const held = { ...current, waiting: current.waiting ?? need }

        return { bar: held, reply: `Not moved: the person has not answered yet. Stop and wait for them to ${need}. ${barLine(held)}` }
      }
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
    case 'wait': {
      const need = gateNeed(current)
      const at = current.done

      // On an approval stage a wait asks for the approval, again if the last reply did not give it.
      next = {
        ...current,
        waiting: clean(input.need, 80) || need || 'your pick',
        asked: need === null || current.asked.includes(at) ? current.asked : [...current.asked, at],
        answered: need === null ? current.answered : current.answered.filter(i => i !== at),
      }
      break
    }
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
    case 'finish': {
      // An approval the person never gave cannot be finished past. clear drops the task instead.
      const gates = presetOf(current.kind)?.gates ?? {}
      const open = current.stages.findIndex(
        (name, i) => i >= current.done && Object.hasOwn(gates, name) && !(i === current.done && current.answered.includes(i)),
      )

      if (open !== -1) {
        const name = current.stages[open] ?? ''

        return { bar: current, reply: `Not finished: "${name}" needs the person's approval first (${gates[name] ?? ''}). If they dropped the task, call clear.` }
      }
      next = {
        ...current,
        done: total,
        stepsDone: 0,
        stepsTotal: 0,
        waiting: null,
        finished: { what: clean(input.what, 100) || `${current.task} finished`, savedTo: clean(input.saved_to, 100) },
      }
      break
    }
    default:
      return { bar: current, reply: `Unknown action "${input.action ?? ''}". Use start, step, done, skip, wait, findings, finish or clear.` }
  }

  return { bar: next, reply: barLine(next) }
}
