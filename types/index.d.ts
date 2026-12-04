// Running counts of research and audit findings, by the market research skill's labels.
export type Findings = { observed: number; pattern: number; inference: number; gap: number }

export type Bar = {
  client: string
  // The label shown, such as "Account audit".
  task: string
  // A preset key (audit, weekly, brief, video, edit, research, report) or "custom".
  kind: string
  stages: string[]
  // Stages finished or skipped; the current stage is stages[done].
  done: number
  skipped: number[]
  // Stages whose approval Claude asked the person for, and those the person then answered.
  // See a preset's gates.
  asked: number[]
  answered: number[]
  // Steps finished inside the current stage, when Claude split it into steps.
  stepsDone: number
  stepsTotal: number
  // What Claude needs from the person while it waits at a gate.
  waiting: string | null
  findings: Findings | null
  finished: { what: string; savedTo: string } | null
}

// The task whose bar the person removed with /bar-off. Its bar stays off until the task changes.
export type BarOff = { kind: string; task: string; client: string }

// A number Claude verified, kept word for word so a compaction cannot change it.
export type Fact = { label: string; value: string; source: string; client: string }

// One row of the context window's breakdown, as /context counts it.
export type UsageRow = { name: string; tokens: number; kind?: string }

// Claude's path: each prompt of the person, and the tool calls Claude made for it.
// Kept for the running session only, never with the transcript: a resumed session starts empty.
// detail is one line on what the call was about, or empty. It and prompt are stored with
// anything that looks like a secret already hidden. tokens is a rough count of the text the
// call brought back.
export type PathStep = { tool: string; detail: string; tokens: number }
export type PathRequest = { prompt: string; steps: PathStep[] }

// Which tab of Session health shows, and which request the Path tab shows (null: the latest).
export type UsageView = { tab: 'overview' | 'flow' | 'path'; request: number | null }

export type Guard = {
  facts: Fact[]
  // How far the context is toward the autocompact point after the last reply, 0 to 100.
  // With compactAt null it is the share of the model's whole window instead.
  percent: number | null
  // Tokens in use, and the token count where autocompact runs (or, with autocompact off,
  // where the window is full). Both null when the engine sent no breakdown.
  used: number | null
  compactAt: number | null
  // False when autocompact is off for the session. A guard stored before this field has none,
  // and reads as on.
  isAuto?: boolean
  // The highest threshold Claude was already told about since the last compaction.
  warnedAt: number
  compactions: number
  rows: UsageRow[]
  // What the Messages row is made of, and the tools whose calls take the most.
  messages: UsageRow[]
  tools: UsageRow[]
  // The weekly limit's use, 0 to 100, when the last response reported one.
  weekly: number | null
}

declare module 'claude-code' {
  interface PluginState {
    workbar: { bar: Shaped<Bar | null>; off: Shaped<BarOff | null>; guard: Shaped<Guard>; path: Shaped<PathRequest[]>; view: Shaped<UsageView> }
  }
}
