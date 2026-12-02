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
}

// Each list follows the skill it runs: the senior media buyer skill's audit order and
// weekly review, the creative brief's Brief Builder order, the market research skill's
// steps 0 to 13 grouped, and the client report's deck order.
export const PRESETS: Record<string, Preset> = {
  audit: {
    label: 'Account audit',
    skill: 'senior-media-buyer',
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
    // One stage per account, known once the accounts are listed (see weeklyStages).
    stages: [],
    hasFindings: false,
  },
  brief: {
    label: 'Creative brief',
    skill: 'creative-brief',
    stages: [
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
    ],
    hasFindings: false,
  },
  video: {
    label: 'Video edit',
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
  research: {
    label: 'Research pack',
    skill: 'market-research',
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

export const WEEKLY_CALLS = 'Calls for flagged accounts'

/** The weekly review: one stage per account, then the calls for the flagged ones. */
export const weeklyStages = (accounts: readonly string[]): string[] => {
  const names = accounts.map(name => clean(name, 40)).filter(name => name !== '')

  return names.length === 0 ? [] : [...names, WEEKLY_CALLS]
}

/** Text from a person or a model, made safe for one plain line. */
export const clean = (text: string | undefined, max: number): string => {
  const flat = (text ?? '').replace(/\s+/g, ' ').trim()

  return flat.length > max ? `${flat.slice(0, max - 3).trimEnd()}...` : flat
}

export const noFindings = (): Findings => ({ observed: 0, pattern: 0, inference: 0, gap: 0 })

/** A new bar for a task: a preset's stages, or the stages given for anything else. */
export const newBar = (kind: string, client: string, stages: readonly string[], label?: string): Bar => {
  const preset = PRESETS[kind]

  return {
    client: clean(client, 40),
    task: preset?.label ?? clean(label ?? kind, 40),
    kind: preset === undefined ? 'custom' : kind,
    stages: [...stages],
    done: 0,
    skipped: [],
    stepsDone: 0,
    stepsTotal: 0,
    waiting: null,
    findings: preset?.hasFindings === true ? noFindings() : null,
    finished: null,
  }
}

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
  const filled = Math.round(part * SLOTS)

  return `[${'#'.repeat(filled)}${'.'.repeat(SLOTS - filled)}] ${Math.round(part * 100)}%`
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
  const counts = bar.findings === null ? '' : ` | ${findingsText(bar.findings)}`

  return `${head} | ${where} ${meter(bar)}${counts}`
}
