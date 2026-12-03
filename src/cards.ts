// Pure card logic shared by the worker and the panel: no Node, no Orca imports.

export type Reply = { label: string; detail?: string; recommended?: boolean }
/** decide: an actionable card waiting for its action. info: a note to acknowledge. doing: the bot is on it. */
export type Group = 'decide' | 'info' | 'doing'
export type Priority = 'high' | 'medium' | 'low'
export type Card = {
  n: number
  version: number
  title: string
  category: string
  /** From the description's `**Priority:** High` line, which the bot writes; '' when it has none. */
  priority: Priority | ''
  group: Group
  source: string
  link: string
  gist: string
  ask: string
  replies: Reply[]
  description: string
}
export type Pick = { n: number; label: string }

const PRIORITY_LINE = /^(?:\*\*)?Priority:?(?:\*\*)?:?\s*(high|medium|low)\b/im
const RANK = { high: 0, medium: 1, low: 2, '': 3 }
const SOURCES: [host: string, name: string][] = [
  ['mail.google.com', 'Mail'],
  ['atlassian.net', 'Jira'],
  ['slack.com', 'Slack']
]

/** One item of `orca bot item list --json` -> the fields the board shows. */
export function simplify(item: any): Card {
  const fullTitle: string = item.title ?? ''
  const cut = fullTitle.indexOf(': ')
  const prefix = cut < 0 ? '' : fullTitle.slice(0, cut)
  const category = prefix === 'Actionable' || prefix === 'Info' ? prefix : ''
  const decision = item.question?.decisions?.[0] ?? {}
  const ask: string = decision.question ?? ''
  const needsYou = item.status === 'needs_you'
  const link: string = (item.links ?? []).find((l: any) => l.kind === 'url')?.ref ?? ''
  return {
    n: item.number,
    version: item.version ?? 0,
    title: category ? fullTitle.slice(cut + 2) : fullTitle,
    category,
    priority: (PRIORITY_LINE.exec(item.description ?? '')?.[1].toLowerCase() ?? '') as Priority | '',
    group: category === 'Info' ? 'info' : needsYou ? 'decide' : 'doing',
    source: SOURCES.find(([host]) => link.includes(host))?.[1] ?? (link ? 'Link' : ''),
    link,
    gist: item.question?.gist ?? '',
    ask,
    replies: decision.replies ?? [],
    description: item.description ?? ''
  }
}

/** Highest priority first; cards of one priority keep the order they came in (newest change first). */
export const byPriority = (cards: Card[]): Card[] => [...cards].sort((a, b) => RANK[a.priority] - RANK[b.priority])

/** The line the bot's cards skill applies: `Cards: #3 Reply in the thread; #5 Clear; #8 Acknowledge`. */
export function answerText(picks: Pick[]): string {
  return 'Cards: ' + picks.map((p) => `#${p.n} ${p.label}`).join('; ')
}

/** Picks arrive from the panel: keep only well-formed ones, so nothing odd reaches the mail. */
export function validPicks(input: unknown): Pick[] {
  if (!Array.isArray(input)) return []
  return input.filter(
    (p): p is Pick =>
      Number.isInteger(p?.n) &&
      p.n > 0 &&
      typeof p.label === 'string' &&
      p.label.length > 0 &&
      p.label.length <= 200 &&
      !/[;\n\r]/.test(p.label)
  )
}
