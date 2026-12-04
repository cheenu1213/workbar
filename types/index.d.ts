// Running counts of research and audit findings, by the market research skill's labels.
export type Findings = { observed: number; pattern: number; inference: number; gap: number }

export type Bar = {
  client: string
  // The label shown, such as "Account audit".
  task: string
  // A preset key (audit, weekly, brief, video, research, report) or "custom".
  kind: string
  stages: string[]
  // Stages finished or skipped; the current stage is stages[done].
  done: number
  skipped: number[]
  // Steps finished inside the current stage, when Claude split it into steps.
  stepsDone: number
  stepsTotal: number
  // What Claude needs from the person while it waits at a gate.
  waiting: string | null
  findings: Findings | null
  finished: { what: string; savedTo: string } | null
}

// A number Claude verified, kept word for word so a compaction cannot change it.
export type Fact = { label: string; value: string; source: string; client: string }

// One row of the context window's breakdown, as /context counts it.
export type UsageRow = { name: string; tokens: number }

export type Guard = {
  facts: Fact[]
  // How far the context is toward the autocompact point after the last reply, 0 to 100.
  percent: number | null
  // Tokens in use, and the token count where autocompact runs.
  used: number | null
  compactAt: number | null
  // The highest threshold Claude was already told about since the last compaction.
  warnedAt: number
  compactions: number
  rows: UsageRow[]
  // The weekly limit's use, 0 to 100, when the last response reported one.
  weekly: number | null
}

declare module 'claude-code' {
  interface PluginState {
    workbar: { bar: Shaped<Bar | null>; guard: Shaped<Guard> }
  }
}
