import type { PathRequest, PathStep } from '../types'

// Claude's path: what Claude did for each of the person's prompts, step by step.

export const MAX_REQUESTS = 30
const MAX_STEPS = 80

// Hides what looks like a secret before anything is stored or shown: a Bearer token, a value
// after key, token, secret or password, a login inside a link, a well known key prefix, and any
// run of 32 or more letters and digits. A best effort, not a promise.
export const mask = (text: string) =>
  text
    .replace(/(\bbearer\s+)[^\s"']+/gi, '$1***')
    .replace(/(:\/\/)[^\s/@:]+:[^\s/@]+@/g, '$1***@')
    .replace(/(\b[\w-]*(?:key|token|secret|password|passwd|pwd)["']?\s*[=:]\s*)(?!bearer\b)(?:"[^"]*"|'[^']*'|[^\s"',]+)/gi, '$1***')
    .replace(/(\b(?:password|passwd|pwd|pw)\s+(?:is\s+)?)(?:"[^"]*"|'[^']*'|[^\s"',]+)/gi, '$1***')
    .replace(/\b(?:sk|pk|rk)[-_][A-Za-z0-9_-]{6,}|\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{6,}|\bxox[a-z]-[A-Za-z0-9-]{6,}|\bAKIA[A-Z0-9]{12,}/g, '***')
    .replace(/[A-Za-z0-9]{32,}/g, '***')

// One line, secrets hidden, cut to max. The cut never splits an emoji in half.
const short = (text: string, max: number) => {
  const one = mask(text.replace(/\s+/g, ' ').trim())
  if (one.length <= max) return one
  const cut = one.slice(0, max - 1)
  const last = cut.charCodeAt(cut.length - 1)

  return `${last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut}…`
}

// A readable name: mcp__Facebook_Meta_Ads_Connector__ads_get_ad_entities reads as
// "Facebook Meta Ads Connector: ads get ad entities".
export const toolName = (tool: string) => {
  const parts = tool.split('__')
  if (parts[0] === 'mcp' && parts.length >= 3) {
    return `${parts[1]?.replace(/_/g, ' ')}: ${parts.slice(2).join(' ').replace(/_/g, ' ')}`
  }

  return tool
}

// One line on what the call was about: its description, file, query, link, skill, command or
// prompt. A call with none of these gets no line. Nothing else of the call is read, so an
// engine id or the body of a message never shows.
export const detailOf = (input: unknown) => {
  const fields = (input ?? {}) as Record<string, unknown>
  for (const key of ['description', 'file_path', 'path', 'pattern', 'query', 'url', 'skill', 'command', 'prompt']) {
    const value = fields[key]
    if (typeof value === 'string' && value.trim() !== '') return short(value, 90)
  }

  return ''
}

// A rough token count of what the call brought back, about four characters a token. The
// engine's answer carries the text Claude read, and that alone is counted when it is there.
// Without it the tool's own record is counted, with the data of an image or file left out.
export const tokensOf = (answer: unknown) => {
  const fields = (answer ?? {}) as { text?: unknown; result?: unknown }
  let text = ''
  if (typeof fields.text === 'string') text = fields.text
  else {
    const record = typeof answer === 'object' && answer !== null && fields.result !== undefined ? fields.result : answer
    try {
      text = typeof record === 'string' ? record : JSON.stringify(record, (key, value) => (key === 'data' && typeof value === 'string' && value.length > 1000 ? '' : value)) ?? ''
    } catch {
      text = ''
    }
  }

  return Math.ceil(text.length / 4)
}

// The prompts that did not come from the person: notifications, schedules, other sessions.
const MACHINE = new Set([
  'task-notification',
  'scheduled-trigger',
  'peer',
  'peer-send-message',
  'projects-relay',
  'channel',
  'coordinator',
  'observer',
  'observer-activity',
  'auto-continuation',
])

// Whether a prompt starts a request on the Path. The person's own prompts do, from the
// terminal, the phone or the web. A machine's prompt does not, nor does another plugin's
// unless it was sent as the person's own words.
export const startsRequest = (origin: { kind?: string; asUser?: boolean } | undefined) =>
  !MACHINE.has(origin?.kind ?? '') && !(origin?.kind === 'plugin' && origin.asUser !== true)

export const startRequest = (path: PathRequest[], prompt: string): PathRequest[] =>
  [...path, { prompt: short(prompt, 140), steps: [] }].slice(-MAX_REQUESTS)

export const addStep = (path: PathRequest[], step: PathStep): PathRequest[] => {
  const base = path.length === 0 ? [{ prompt: '(before the first prompt)', steps: [] }] : path
  const last = base[base.length - 1] as PathRequest

  return [...base.slice(0, -1), { ...last, steps: [...last.steps, step].slice(-MAX_STEPS) }]
}
