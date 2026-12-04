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

// The most facts kept on file. A new one past this is refused, never swapped for an old one.
export const MAX_FACTS = 300
// The longest each part of a fact may be. A longer one is refused, never cut.
export const LIMITS = { label: 120, value: 200, source: 160, client: 60 } as const
// How many facts the Overview tab draws.
export const SHOWN_FACTS = 40

export const newGuard = (): Guard => ({
  facts: [],
  percent: null,
  used: null,
  compactAt: null,
  isAuto: true,
  warnedAt: 0,
  compactions: 0,
  rows: [],
  messages: [],
  tools: [],
  weekly: null,
})

type Category = { name: string; tokens: number; isDeferred: boolean; kind?: string }
type Breakdown = { categories: readonly Category[]; rawMaxTokens: number; autoCompactThreshold?: number; isAutoCompactEnabled?: boolean }

// How far the context is toward autocompact, not toward the model's whole window: with
// autocompact near 400k on a 1M model, 40% of the window is already the compaction point.
// The point is the engine's own threshold when it reports one, else the window less the
// reserve the breakdown reports. With no usable breakdown the reading is the share of the
// whole window, and compactAt stays null to say so.
export const toCompact = (
  breakdown: Breakdown | undefined,
  windowPercent: number | undefined,
): { percent: number | null; used: number | null; compactAt: number | null; isAuto: boolean } => {
  if (breakdown !== undefined && breakdown.rawMaxTokens > 0) {
    const sum = (kind: string) => breakdown.categories.filter(c => c.kind === kind).reduce((n, c) => n + (Number.isFinite(c.tokens) ? c.tokens : 0), 0)
    const used = sum('used')
    const isAuto = breakdown.isAutoCompactEnabled !== false
    const threshold = breakdown.autoCompactThreshold
    const compactAt = isAuto && typeof threshold === 'number' && threshold > 0 ? threshold : breakdown.rawMaxTokens - sum('buffer')
    if (compactAt >= 1000) return { percent: Math.round((used / compactAt) * 100), used, compactAt, isAuto }
  }

  return { percent: typeof windowPercent === 'number' ? Math.round(windowPercent) : null, used: null, compactAt: null, isAuto: true }
}

// What the percent is measured against: the autocompact point, the point where the person
// must run /compact (autocompact is off), or the whole window (no breakdown came back).
// A guard stored before isAuto existed has none, and reads as autocompact on.
type Reading = Pick<Guard, 'compactAt' | 'isAuto'>
export type Mode = 'auto' | 'manual' | 'window'
export const modeOf = (g: Reading): Mode => (g.compactAt === null ? 'window' : g.isAuto === false ? 'manual' : 'auto')

// One field of a fact as text: a string or a finite number, with colour codes, control and
// zero width characters taken out and spaces collapsed. Null when it is anything else.
const text = (raw: unknown): string | null => {
  if (raw === undefined || raw === null) return ''
  if (typeof raw !== 'string' && !(typeof raw === 'number' && Number.isFinite(raw))) return null

  return String(raw)
    .replace(/\u001b\[[0-9;?]*[ -\/]*[@-~]/g, '')
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// Two labels or clients are the same when they match apart from case, punctuation and spacing,
// so "30-day CPL." corrects "30 day CPL".
export const factKey = (t: string) => {
  const plain = t
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()

  return plain === '' ? t.toLowerCase() : plain
}

const count = (n: number) => `${n} fact${n === 1 ? '' : 's'}`
const named = (label: string) => (label === '' ? 'a fact with no label' : `"${label.slice(0, 40)}"`)
const titled = (f: Pick<Fact, 'label' | 'client'>) => `${f.client === '' ? '' : `${f.client} | `}${f.label}`

// Why a fact cannot go on file, or null when it can.
const refusal = (fact: Record<keyof Fact, string | null>): string | null => {
  const parts = ['label', 'value', 'source', 'client'] as const
  const wrong = parts.find(part => fact[part] === null)
  if (wrong !== undefined) return `${wrong} must be text or a number`
  if (fact.label === '' || fact.value === '' || fact.source === '') return 'it needs a label, a value and a source'
  const long = parts.find(part => (fact[part] ?? '').length > LIMITS[part])
  if (long !== undefined) {
    return `${long} is ${(fact[long] ?? '').length} characters, limit ${LIMITS[long]}${long === 'value' ? '. Save one fact per number' : ''}`
  }
  if ((fact.label ?? '').toLowerCase().includes('(source:')) return 'the label cannot hold "(source:". Put the source in source'
  if ((fact.client ?? '').includes(' | ')) return 'the client cannot hold " | "'

  return null
}

// Could two facts be the same one written two ways? Their labels overlap, and their clients
// do too, or one has no client and names the other's client in its label or has the same label.
// This only earns a warning. Nothing is merged on a near match.
const isNear = (a: { label: string; client: string }, b: { label: string; client: string }) => {
  if (!a.label.includes(b.label) && !b.label.includes(a.label)) return false
  if (a.client === b.client) return true
  if (a.client === '') return a.label === b.label || a.label.includes(b.client)
  if (b.client === '') return a.label === b.label || b.label.includes(a.client)

  return a.client.includes(b.client) || b.client.includes(a.client)
}

// Saves facts. One with the same label and client replaces the old one, so a corrected number
// never sits beside the wrong one. Nothing is cut and nothing old is dropped: a fact that is
// too long, not text, or past the cap is refused, and the reply says which and why.
export const saveFacts = (guard: Guard, input: unknown): { guard: Guard; reply: string } => {
  const list = Array.isArray(input) ? input : []
  let facts = guard.facts
  const touched = new Set<string>()
  const replaced: string[] = []
  const similar: string[] = []
  const refused: string[] = []
  const full: string[] = []
  for (const raw of list) {
    const one = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>
    const read = { label: text(one.label), value: text(one.value), source: text(one.source), client: text(one.client) }
    const why = refusal(read)
    if (why !== null) {
      refused.push(`Not saved ${named(read.label ?? '')}: ${why}.`)
      continue
    }
    const fact: Fact = { label: read.label ?? '', value: read.value ?? '', source: read.source ?? '', client: read.client ?? '' }
    const label = factKey(fact.label)
    const client = factKey(fact.client)
    const same = (f: Fact) => factKey(f.label) === label && factKey(f.client) === client
    const old = facts.find(same)
    if (old === undefined && facts.length >= MAX_FACTS) {
      full.push(fact.label)
      continue
    }
    if (old !== undefined) replaced.push(`Replaced ${titled(old)}: ${old.value} with ${fact.value}.`)
    else {
      const near = facts.filter(f => isNear({ label: factKey(f.label), client: factKey(f.client) }, { label, client }))
      for (const f of near.slice(0, 2)) similar.push(`Similar fact still on file: ${titled(f)}: ${f.value}. Remove it if this corrects it.`)
    }
    facts = [...facts.filter(f => !same(f)), fact]
    touched.add(`${client}\n${label}`)
  }
  if (touched.size === 0 && refused.length === 0 && full.length === 0) {
    return { guard, reply: 'Nothing saved: each fact needs a label, a value and a source.' }
  }

  return {
    guard: { ...guard, facts },
    reply: [
      touched.size === 0 ? 'Nothing saved.' : `Saved ${touched.size}.`,
      ...replaced,
      ...similar.slice(0, 4),
      ...refused,
      ...(full.length === 0
        ? []
        : [`Not saved (file is full at ${MAX_FACTS}): ${full.map(l => l.slice(0, 40)).join(', ')}. Remove facts you no longer need, then save again.`]),
      `${count(facts.length)} on file.`,
    ].join(' '),
  }
}

// Removes facts by label and client. A label that is on file under another client stays, and
// the reply says which client holds it.
export const removeFacts = (guard: Guard, labels: unknown, client: unknown): { guard: Guard; reply: string } => {
  const asked = (Array.isArray(labels) ? labels : []).map(l => text(l) ?? '').filter(l => l !== '')
  const names = new Set(asked.map(factKey))
  const who = factKey(text(client) ?? '')
  const facts = guard.facts.filter(f => !(names.has(factKey(f.label)) && factKey(f.client) === who))
  const hints = asked.flatMap(label => {
    const key = factKey(label)
    if (guard.facts.some(f => factKey(f.label) === key && factKey(f.client) === who)) return []
    const holders = [...new Set(guard.facts.filter(f => factKey(f.label) === key).map(f => (f.client === '' ? 'no client' : f.client)))]

    return holders.length === 0
      ? [`Not on file: ${named(label)}.`]
      : [`${named(label)} is on file under ${holders.join(', ')}. Pass that client to remove it.`]
  })

  return {
    guard: { ...guard, facts },
    reply: [`Removed ${guard.facts.length - facts.length}.`, ...hints, `${count(facts.length)} on file.`].join(' '),
  }
}

export const factLine = (f: Fact) => `${titled(f)}: ${f.value} (source: ${f.source})`

export const ledger = (facts: Fact[]) => (facts.length === 0 ? 'None saved yet.' : facts.map(f => `- ${factLine(f)}`).join('\n'))

// What Claude reads in its instructions. The engine sends this section once and again after
// each compaction, so the list in it can be older than the file. The text says so.
export const factsSection = (guard: Guard) => `# Saved facts

Long sessions get compacted: older messages turn into a summary, and numbers in a summary can drift. So every number you verify goes on file with the ${FACTS_TOOL_ID} tool, the moment you verify it: spend, leads, CPL, CPA, ROAS, CTR, CAC, targets, dates, client names, file locations, and the person's decisions. Each with its source: the export, screenshot, file, Ads Manager view or message it came from. Put the client in client, not in the label. One fact per number. Never save an estimate or a guess as a fact. Correct a wrong one by saving the same label and client again. The file holds ${MAX_FACTS} facts. When it is full, remove the ones you no longer need.

The list below is the file as it stood at the last compaction, or at the start of the session. Anything you saved, corrected or removed with the tool since then is newer and wins. When in doubt, call the tool with action list. That is always the current file. Use a number only if it is on file, still visible in the conversation, or the person gives it again. If you need one that is in none of those, say you need to recheck it and ask. Never fill it from memory.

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

const SAVE_NOW = `Before the next step, save with ${FACTS_TOOL_ID} every verified number and decision from this session that is not on file yet, each with its source.`
const SAVE_MISSING = `Save with ${FACTS_TOOL_ID} anything verified that is still missing from the file now.`
const QUIET = 'Do not mention this note to the person.'
const MANUAL = 'Autocompact is off, so the person will need to run /compact.'

// What Claude is told at each threshold. The wording follows what the percent measures, so
// Claude is never told a compaction is coming when autocompact is off.
export const saveNote = (mode: Mode) =>
  mode === 'auto'
    ? `The conversation is ${SAVE_AT}% of the way to autocompact. ${SAVE_NOW} ${QUIET}`
    : `The context window is ${SAVE_AT}% full.${mode === 'manual' ? ` ${MANUAL}` : ''} ${SAVE_NOW} ${QUIET}`

export const soonNote = (mode: Mode) =>
  mode === 'auto'
    ? `The conversation is ${SOON_AT}% of the way to autocompact and will compact soon. ${SAVE_MISSING} ${QUIET}`
    : `The context window is ${SOON_AT}% full.${mode === 'manual' ? ` ${MANUAL}` : ' It may compact soon.'} ${SAVE_MISSING} ${QUIET}`

export const AFTER_COMPACT_NOTE = `The conversation was just compacted. Numbers in the summary may be less exact than the originals. Take numbers only from the facts on file listed below, from what is still visible, or from the person. Recheck anything else before you use it. Do not mention this note to the person.`

// The reminder after a compaction carries the file as it stands, so it is never an old copy.
export const afterCompactNote = (guard: Guard) => `${AFTER_COMPACT_NOTE}\n\nFacts on file now (${guard.facts.length}):\n${ledger(guard.facts)}`

// What the person is told when the 85% note went out.
export const soonToast = (mode: Mode) =>
  mode === 'manual'
    ? 'Context almost full. Autocompact is off. Run /compact soon.'
    : mode === 'auto'
      ? 'Context almost full. Claude is saving the verified numbers before it compacts.'
      : 'Context almost full. Claude is saving the verified numbers.'

// Which note a new reading earns, if any: each one once until the next compaction.
export const noteFor = (guard: Guard, percent: number, reading: Reading = guard): { note: string; level: number } | null => {
  const mode = modeOf(reading)
  if (percent >= SOON_AT && guard.warnedAt < SOON_AT) return { note: soonNote(mode), level: SOON_AT }
  if (percent >= SAVE_AT && guard.warnedAt < SAVE_AT) return { note: saveNote(mode), level: SAVE_AT }

  return null
}

// The percent with what it is measured against, as the pane's first line shows it.
export const fillText = (guard: Guard) => {
  if (guard.percent === null) return 'No reading yet'
  const mode = modeOf(guard)

  return `${guard.percent}% ${mode === 'auto' ? 'to autocompact' : mode === 'manual' ? 'full' : 'of the window'}`
}

// The token line under it, or null when no token counts came back.
export const tokensText = (guard: Guard) =>
  guard.used === null || guard.compactAt === null
    ? null
    : `${kTokens(guard.used)} used of ${kTokens(guard.compactAt)}${modeOf(guard) === 'manual' ? '. Autocompact is off' : ' before it compacts'}`

export const isSoon = (guard: Guard) => guard.percent !== null && guard.percent >= SOON_AT

// The second line above the prompt, or null while the session is short.
export const guardLine = (guard: Guard): string | null => {
  const p = guard.percent
  const facts = `${count(guard.facts.length)} saved`
  const tokens = guard.used !== null && guard.compactAt !== null ? ` (${kTokens(guard.used)} of ${kTokens(guard.compactAt)})` : ''
  const mode = modeOf(guard)
  if (p !== null && p >= SHOW_AT) {
    if (mode === 'manual') return `Context ${p}% full${tokens} | ${facts} | ${p >= SOON_AT ? 'run /compact soon' : '/health'}`
    if (mode === 'window') return p >= SOON_AT ? `CONTEXT ALMOST FULL: ${p}% of the window | ${facts} | /health to see them` : `Context ${p}% of the window | ${facts} | /health`

    return p >= SOON_AT ? `AUTOCOMPACT SOON: ${p}%${tokens} | ${facts} | /health to see them` : `Context ${p}% to autocompact${tokens} | ${facts} | /health`
  }
  if (guard.compactions > 0) return `Compacted ${guard.compactions}x | ${facts} carried over | /health`

  return null
}

export const status = (guard: Guard) => {
  const percent = guard.percent
  const mode = modeOf(guard)
  if (percent === null) return 'No reading yet. It updates after each reply.'
  if (percent >= SOON_AT) {
    return mode === 'manual'
      ? 'Almost full. Autocompact is off, so run /compact soon. Saved facts carry over word for word.'
      : mode === 'auto'
        ? 'Compacting soon. Saved facts carry over word for word.'
        : 'Almost full. Saved facts carry over word for word.'
  }
  if (percent >= SAVE_AT) return 'Getting long. Claude is saving verified numbers.'
  if (percent >= SHOW_AT) return mode === 'auto' ? 'Halfway to autocompact. Fine to keep going.' : 'Half full. Fine to keep going.'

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
