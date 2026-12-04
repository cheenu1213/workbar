import type { Fact, Guard, UsageRow } from '../types'

// Long session guard: the context window's fill, the facts Claude saved, and what each does.

// The band line shows from here.
export const SHOW_AT = 50
// Claude is told to save every verified number it has not saved yet.
export const SAVE_AT = 70
// Autocompact is near: saved again, and the person gets a toast.
export const SOON_AT = 85

export const FACTS_TOOL = 'facts'
export const FACTS_TOOL_ID = 'mcp__workbar__facts'
export const HEALTH_PANE = 'workbar-health'

export const newGuard = (): Guard => ({
  facts: [],
  percent: null,
  used: null,
  compactAt: null,
  warnedAt: 0,
  compactions: 0,
  rows: [],
  messages: [],
  tools: [],
  weekly: null,
})

type Category = { name: string; tokens: number; isDeferred: boolean; kind?: string }

// How far the context is toward autocompact, not toward the model's whole window: with
// autocompact near 400k on a 1M model, 40% of the window is already the compaction point.
// The point is the window less the compaction reserve the breakdown reports.
export const toCompact = (
  breakdown: { categories: readonly Category[]; rawMaxTokens: number } | undefined,
  windowPercent: number | undefined,
): { percent: number | null; used: number | null; compactAt: number | null } => {
  if (breakdown !== undefined && breakdown.rawMaxTokens > 0) {
    const sum = (kind: string) => breakdown.categories.filter(c => c.kind === kind).reduce((n, c) => n + c.tokens, 0)
    const used = sum('used')
    const compactAt = Math.max(1, breakdown.rawMaxTokens - sum('buffer'))

    return { percent: Math.round((used / compactAt) * 100), used, compactAt }
  }

  return { percent: typeof windowPercent === 'number' ? Math.round(windowPercent) : null, used: null, compactAt: null }
}

const clean = (text: unknown, max: number) =>
  String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)

// Saves facts: one with the same label and client replaces the old one, so a corrected
// number never sits beside the wrong one.
export const saveFacts = (guard: Guard, input: unknown): { guard: Guard; reply: string } => {
  const list = Array.isArray(input) ? input : []
  let facts = guard.facts
  let saved = 0
  for (const raw of list) {
    const one = (raw ?? {}) as Record<string, unknown>
    const fact: Fact = {
      label: clean(one.label, 120),
      value: clean(one.value, 200),
      source: clean(one.source, 160),
      client: clean(one.client, 60),
    }
    if (fact.label === '' || fact.value === '' || fact.source === '') continue
    const same = (f: Fact) => f.label.toLowerCase() === fact.label.toLowerCase() && f.client.toLowerCase() === fact.client.toLowerCase()
    facts = [...facts.filter(f => !same(f)), fact]
    saved += 1
  }
  facts = facts.slice(-300)

  return {
    guard: { ...guard, facts },
    reply:
      saved === 0
        ? 'Nothing saved: each fact needs a label, a value and a source.'
        : `Saved ${saved}. ${facts.length} facts on file.`,
  }
}

export const removeFacts = (guard: Guard, labels: unknown, client: unknown): { guard: Guard; reply: string } => {
  const names = new Set((Array.isArray(labels) ? labels : []).map(l => clean(l, 120).toLowerCase()))
  const who = clean(client, 60).toLowerCase()
  const facts = guard.facts.filter(f => !(names.has(f.label.toLowerCase()) && f.client.toLowerCase() === who))

  return { guard: { ...guard, facts }, reply: `Removed ${guard.facts.length - facts.length}. ${facts.length} facts on file.` }
}

export const factLine = (f: Fact) => `${f.client === '' ? '' : `${f.client} | `}${f.label}: ${f.value} (source: ${f.source})`

export const ledger = (facts: Fact[]) => (facts.length === 0 ? 'None saved yet.' : facts.map(f => `- ${factLine(f)}`).join('\n'))

// What Claude reads in its instructions. The list goes out fresh after each compaction.
export const factsSection = (guard: Guard) => `# Saved facts

Long sessions get compacted: older messages turn into a summary, and numbers in a summary can drift. So every number you verify goes on file with the ${FACTS_TOOL_ID} tool, the moment you verify it: spend, leads, CPL, CPA, ROAS, CTR, CAC, targets, dates, client names, file locations, and the person's decisions. Each with its source: the export, screenshot, file, Ads Manager view or message it came from. Never save an estimate or a guess as a fact. Correct a wrong one by saving the same label again.

After a compaction, the list below is the source of truth. Use a number only if it is on this list, still visible in the conversation, or the person gives it again. If you need one that is in none of those, say you need to recheck it and ask. Never fill it from memory.

Facts on file (${guard.facts.length}):
${ledger(guard.facts)}`

// Told to the summarizer when the conversation compacts.
export const compactInstructions = (guard: Guard, before: string | undefined) =>
  [
    before ?? '',
    `Keep every number exactly as written, with its source. Do not round, merge or restate numbers in other words. The person relies on these facts staying exact:\n${ledger(guard.facts)}`,
  ]
    .filter(t => t.trim() !== '')
    .join('\n\n')

export const SAVE_NOTE = `The conversation is ${SAVE_AT}% of the way to autocompact. Before the next step, save with ${FACTS_TOOL_ID} every verified number and decision from this session that is not on file yet, each with its source. Do not mention this note to the person.`

export const SOON_NOTE = `The conversation is ${SOON_AT}% of the way to autocompact and will compact soon. Save with ${FACTS_TOOL_ID} anything verified that is still missing from the file now. Do not mention this note to the person.`

export const AFTER_COMPACT_NOTE = `The conversation was just compacted. Numbers in the summary may be less exact than the originals. Take numbers only from the Saved facts section of your instructions, from what is still visible, or from the person. Recheck anything else before you use it. Do not mention this note to the person.`

// Which note a new reading earns, if any: each one once until the next compaction.
export const noteFor = (guard: Guard, percent: number): { note: string; level: number } | null => {
  if (percent >= SOON_AT && guard.warnedAt < SOON_AT) return { note: SOON_NOTE, level: SOON_AT }
  if (percent >= SAVE_AT && guard.warnedAt < SAVE_AT) return { note: SAVE_NOTE, level: SAVE_AT }

  return null
}

// The second line above the prompt, or null while the session is short.
export const guardLine = (guard: Guard): string | null => {
  const p = guard.percent
  const facts = `${guard.facts.length} fact${guard.facts.length === 1 ? '' : 's'} saved`
  const tokens = guard.used !== null && guard.compactAt !== null ? ` (${kTokens(guard.used)} of ${kTokens(guard.compactAt)})` : ''
  if (p !== null && p >= SOON_AT) return `AUTOCOMPACT SOON: ${p}%${tokens} | ${facts} | /health to see them`
  if (p !== null && p >= SHOW_AT) return `Context ${p}% to autocompact${tokens} | ${facts} | /health`
  if (guard.compactions > 0) return `Compacted ${guard.compactions}x | ${facts} carried over | /health`

  return null
}

export const status = (percent: number | null) => {
  if (percent === null) return 'No reading yet. It updates after each reply.'
  if (percent >= SOON_AT) return 'Compacting soon. Saved facts carry over word for word.'
  if (percent >= SAVE_AT) return 'Getting long. Claude is saving verified numbers.'
  if (percent >= SHOW_AT) return 'Halfway to autocompact. Fine to keep going.'

  return 'Plenty of room.'
}

// A text bar that reads at any size.
export const meter = (percent: number, width = 24) => {
  const filled = Math.max(0, Math.min(width, Math.round((percent / 100) * width)))

  return '█'.repeat(filled) + '░'.repeat(width - filled)
}

export const kTokens = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n))

// The breakdown rows worth showing, biggest first.
export const usageRows = (categories: readonly Category[]): UsageRow[] =>
  categories
    .filter(c => !c.isDeferred && c.tokens > 0)
    .map(c => ({ name: c.name, tokens: c.tokens, kind: c.kind ?? 'used' }))
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 14)

type MessageBreakdown = {
  toolCallTokens: number
  toolResultTokens: number
  attachmentTokens: number
  assistantMessageTokens: number
  userMessageTokens: number
  redirectedContextTokens: number
  unattributedTokens: number
  toolCallsByType: readonly { name: string; callTokens: number; resultTokens: number }[]
}

// What the Messages row is made of, in plain words, biggest first.
export const messageRows = (m: MessageBreakdown | undefined): UsageRow[] =>
  m === undefined
    ? []
    : [
        { name: 'Tool results', tokens: m.toolResultTokens },
        { name: 'Tool calls', tokens: m.toolCallTokens },
        { name: "Claude's replies", tokens: m.assistantMessageTokens },
        { name: 'Your messages', tokens: m.userMessageTokens },
        { name: 'Attachments and reminders', tokens: m.attachmentTokens },
        { name: 'Setup context', tokens: m.redirectedContextTokens },
        { name: 'Other', tokens: m.unattributedTokens },
      ]
        .filter(r => r.tokens > 0)
        .sort((a, b) => b.tokens - a.tokens)

// The tools whose calls and results take the most, heaviest first.
export const toolRows = (m: MessageBreakdown | undefined): UsageRow[] =>
  (m?.toolCallsByType ?? [])
    .map(t => ({ name: t.name.replace(/^mcp__/, '').replace(/__/g, ' '), tokens: t.callTokens + t.resultTokens }))
    .filter(r => r.tokens > 0)
    .sort((a, b) => b.tokens - a.tokens)
    .slice(0, 10)
