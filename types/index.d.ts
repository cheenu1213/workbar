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

declare module 'claude-code' {
  interface PluginState {
    workbar: { bar: Shaped<Bar | null> }
  }
}
