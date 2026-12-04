// The stages of each daily task, and the one plain text line the bar draws.
// Pure functions with no engine calls, so tests can run them directly.

import type { Bar, Findings } from '../types'

export type Preset = {
  label: string
  // The skill each slash command runs.
  skill: string
  stages: readonly string[]
  // Audits and research packs show a running count of findings.
  hasFindings: boolean
  // The skill's mode, shown to Claude next to the skill's name.
  mode?: string
  // Stages that hold an approval: the stage's name, then what Claude needs from the person.
  // Such a stage cannot be finished before the person answered, and cannot be skipped.
  gates?: Readonly<Record<string, string>>
  // Stages Claude may skip when they do not apply this time.
  optional?: readonly string[]
}

// Each list follows the skill it runs: the senior media buyer skill's audit order and
// weekly review, the creative brief's Brief Builder order, the market research skill's
// steps 0 to 13 grouped, the client report's deck order, and the Claude Video Editor's 11 steps.
export const PRESETS: Record<string, Preset> = {
  audit: {
    label: 'Account audit',
    skill: 'senior-media-buyer',
    mode: 'Account audit',
    stages: [
      'Tracking',
      '5P policy check',
      'Targets from client economics',
      'FAST diagnosis',
      'Structure',
      'Creative and offer',
      'One call per campaign',
      'Save to Drive once I approve',
    ],
    hasFindings: true,
  },
  weekly: {
    label: 'Weekly review',
    skill: 'senior-media-buyer',
    mode: 'Weekly review',
    // One stage per account, known once the accounts are listed (see weeklyStages).
    stages: [],
    hasFindings: false,
  },
  brief: {
    label: 'Creative brief',
    skill: 'creative-brief',
    mode: 'full brief',
    stages: [
      'Inputs',
      'Insight summary',
      '7C offer check',
      'Concepts',
      'Angles',
      'Hooks',
      'Formats',
      'Video, static, or form brief',
      'QC and 5P',
      'Ready check',
      'Save to Drive once I approve',
    ],
    hasFindings: false,
  },
  video: {
    label: 'AI UGC video',
    skill: 'ai-ugc-workflow',
    stages: [
      'Brief',
      'Assets',
      'Test frames',
      'Cut and render',
      'Sound and captions',
      'QC and 5P',
      "Save to the client's Video Assets folder",
    ],
    hasFindings: false,
  },
  // The Claude Video Editor: the edit-video skill's 11 steps, with its two approvals.
  edit: {
    label: 'Video edit',
    skill: 'edit-video',
    mode: 'Claude Video Editor',
    stages: [
      'Intake',
      'Rough cut',
      'Audio polish',
      'Grade',
      'Graphics and captions',
      'Sound effects',
      'Music bed',
      'QC and 5P',
      'Review',
      'Export and save',
      'Bake it in',
    ],
    gates: {
      'Rough cut': 'approve the cut list',
      Review: 'say export it',
    },
    optional: ['Grade', 'Music bed'],
    hasFindings: false,
  },
  research: {
    label: 'Research pack',
    skill: 'market-research',
    mode: 'full research pack',
    stages: [
      'Scope and evidence',
      'Business audit',
      'Voice of customer',
      "Buyer and 3M's",
      'Competitors and Ad Library',
      'White space',
      'Insights and gaps',
      'Verification',
      'Save to Drive once I approve',
    ],
    hasFindings: true,
  },
  report: {
    label: 'Client report',
    skill: 'client-report',
    stages: [
      'Dates and scope',
      'Verified numbers',
      'Scorecard',
      'Results against goal',
      'Top and worst performers',
      'Learnings and actions',
      'Build the deck',
      'Check every slide',
    ],
    hasFindings: false,
  },
}

/** The preset of a key, and nothing for any other word. A plain lookup also finds "constructor". */
export const presetOf = (kind: string): Preset | undefined => (Object.hasOwn(PRESETS, kind) ? PRESETS[kind] : undefined)

export const WEEKLY_CALLS = 'Calls for flagged accounts'

/** The weekly review: one stage per account, then the calls for the flagged ones. */
export const weeklyStages = (accounts: readonly string[]): string[] => {
  const names = accounts.map(name => clean(name, 40)).filter(name => name !== '' && name.toLowerCase() !== WEEKLY_CALLS.toLowerCase())

  return names.length === 0 ? [] : [...names, WEEKLY_CALLS]
}

/** Text from a person or a model, made safe for one plain line. */
export const clean = (text: unknown, max: number): string => {
  const flat = (typeof text === 'string' ? text : '').replace(/\s+/g, ' ').trim()

  return flat.length > max ? `${flat.slice(0, max - 3).trimEnd()}...` : flat
}

/**
 * The client from what the person typed after a command: the text before a file path, a link,
 * or a brief ID such as "brief CB1". A name with a comma or an apostrophe stays whole.
 */
export const clientOf = (typed: string): string =>
  (typed.trim().split(/(?:^|\s)["']?(?:[A-Za-z]:[\\/]|\\\\|\/|https?:)|,?\s+brief\s+\S*\d/i)[0] ?? '').replace(/[,:\s]+$/, '').trim()

export const noFindings = (): Findings => ({ observed: 0, pattern: 0, inference: 0, gap: 0 })

/** A new bar for a task: a preset's stages, or the stages given for anything else. */
export const newBar = (kind: string, client: string, stages: readonly string[], label?: string): Bar => {
  const preset = presetOf(kind)

  return {
    client: clean(client, 40),
    task: preset?.label ?? (clean(label ?? kind, 40) || 'Task'),
    kind: preset === undefined ? 'custom' : kind,
    stages: [...stages],
    done: 0,
    skipped: [],
    asked: [],
    answered: [],
    stepsDone: 0,
    stepsTotal: 0,
    waiting: null,
    findings: preset?.hasFindings === true ? noFindings() : null,
    finished: null,
  }
}

/** What the current stage's approval needs from the person, or null when it has none. */
export const gateNeed = (bar: Bar): string | null => presetOf(bar.kind)?.gates?.[bar.stages[bar.done] ?? ''] ?? null

/** True while the current stage's approval was asked for and the person has not answered. */
export const isHeld = (bar: Bar): boolean =>
  gateNeed(bar) !== null && bar.asked.includes(bar.done) && !bar.answered.includes(bar.done)

/** The person answered, by a reply or by a question card: the wait ends, and an asked approval counts as answered. */
export const answer = (bar: Bar): Bar =>
  bar.finished !== null || (bar.waiting === null && !isHeld(bar))
    ? bar
    : { ...bar, waiting: null, answered: isHeld(bar) ? [...bar.answered, bar.done] : bar.answered }

/** A prompt no person typed woke Claude: a plain wait ends, and an approval stays open. */
export const resume = (bar: Bar): Bar => (bar.finished !== null || bar.waiting === null || isHeld(bar) ? bar : { ...bar, waiting: null })

/** Claude stopped, or put up a question card, on the current stage: on an approval stage that is the ask. */
export const stop = (bar: Bar, need: string): Bar => {
  const gate = gateNeed(bar)

  return gate === null || bar.answered.includes(bar.done)
    ? { ...bar, waiting: need }
    : { ...bar, waiting: gate, asked: bar.asked.includes(bar.done) ? bar.asked : [...bar.asked, bar.done] }
}

/** A bar that begins at a later stage, for a job picked up again. Stage 1 is the first. */
export const startAt = (bar: Bar, at: number): Bar =>
  at > 1 && bar.stages.length > 0 ? { ...bar, done: Math.min(at - 1, bar.stages.length - 1) } : bar

const SLOTS = 10

/** How far along the bar is, 0 to 1: finished stages, plus the current stage's finished steps. */
export const share = (bar: Bar): number => {
  const total = bar.stages.length

  if (bar.finished !== null) return 1
  if (total === 0) return 0
  const partial = bar.stepsTotal > 0 && bar.done < total ? Math.min(bar.stepsDone, bar.stepsTotal) / bar.stepsTotal : 0

  return Math.min(1, (bar.done + partial) / total)
}

/** `[####......] 38%`: filled only by what really finished. */
export const meter = (bar: Bar): string => {
  const part = share(bar)
  const isAll = part >= 1
  // Rounded, but never full and never 100% while something is still open, and never empty
  // once anything is done.
  const least = part > 0 ? 1 : 0
  const filled = isAll ? SLOTS : Math.min(SLOTS - 1, Math.max(least, Math.round(part * SLOTS)))
  const percent = isAll ? 100 : Math.min(99, Math.max(least, Math.round(part * 100)))

  return `[${'#'.repeat(filled)}${'.'.repeat(SLOTS - filled)}] ${percent}%`
}

const findingsText = (f: Findings): string =>
  `Observed ${f.observed}, Pattern ${f.pattern}, Inference ${f.inference}, Gap ${f.gap}`

/** Where the bar stands: `Stage 4 of 8: FAST diagnosis`, with the step when the stage has them. */
export const stageText = (bar: Bar): string => {
  const total = bar.stages.length

  if (total === 0) return bar.kind === 'weekly' ? 'Listing the accounts' : 'Planning the stages'
  if (bar.done >= total) return total === 1 ? 'The stage is done' : `All ${total} stages done`
  const name = bar.stages[bar.done] ?? ''
  const step = bar.stepsTotal > 0 ? ` (step ${Math.min(bar.stepsDone + 1, bar.stepsTotal)} of ${bar.stepsTotal})` : ''

  return `Stage ${bar.done + 1} of ${total}: ${name}${step}`
}

/** The one line above the prompt. */
export const barLine = (bar: Bar): string => {
  const head = [bar.client, bar.task].filter(part => part !== '').join(' | ')

  if (bar.finished !== null) {
    const saved = bar.finished.savedTo === '' ? 'not saved' : bar.finished.savedTo

    return `${head} | DONE: ${bar.finished.what} | Saved to: ${saved}`
  }
  const where = bar.waiting === null ? stageText(bar) : `WAITING FOR YOU: ${bar.waiting} | ${stageText(bar)}`
  const skips = bar.skipped.length === 0 ? '' : ` | ${bar.skipped.length} skipped`
  const counts = bar.findings === null ? '' : ` | ${findingsText(bar.findings)}`

  return `${[head, where].filter(part => part !== '').join(' | ')} ${meter(bar)}${skips}${counts}`
}
