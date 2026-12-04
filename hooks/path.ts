import type { PathRequest, PathStep } from '../types'

// Claude's path: what Claude did for each of the person's prompts, step by step.

export const MAX_REQUESTS = 30
const MAX_STEPS = 80

const short = (text: string, max: number) => {
  const one = text.replace(/\s+/g, ' ').trim()

  return one.length > max ? `${one.slice(0, max - 1)}…` : one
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

// One line on what the call was about: its description, file, query or first text field.
export const detailOf = (input: unknown) => {
  const fields = (input ?? {}) as Record<string, unknown>
  for (const key of ['description', 'file_path', 'path', 'pattern', 'query', 'url', 'skill', 'command', 'prompt']) {
    const value = fields[key]
    if (typeof value === 'string' && value.trim() !== '') return short(value, 90)
  }
  const first = Object.values(fields).find(v => typeof v === 'string' && v.trim() !== '')

  return typeof first === 'string' ? short(first, 90) : ''
}

// A rough token count of what the call brought back, about four characters a token.
export const tokensOf = (result: unknown) => {
  let text = ''
  try {
    text = typeof result === 'string' ? result : JSON.stringify(result) ?? ''
  } catch {
    text = ''
  }

  return Math.ceil(text.length / 4)
}

export const startRequest = (path: PathRequest[], prompt: string): PathRequest[] =>
  [...path, { prompt: short(prompt, 140), steps: [] }].slice(-MAX_REQUESTS)

export const addStep = (path: PathRequest[], step: PathStep): PathRequest[] => {
  const base = path.length === 0 ? [{ prompt: '(before the first prompt)', steps: [] }] : path
  const last = base[base.length - 1] as PathRequest

  return [...base.slice(0, -1), { ...last, steps: [...last.steps, step].slice(-MAX_STEPS) }]
}
