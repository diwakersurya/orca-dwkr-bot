// Pure card logic shared by the worker and the panel: no Node, no Orca imports.

export type Reply = { label: string; detail?: string; recommended?: boolean }
export type Group = 'triage' | 'decide' | 'doing'
export type Card = {
  n: number
  version: number
  title: string
  category: string
  group: Group
  source: string
  link: string
  gist: string
  ask: string
  replies: Reply[]
  description: string
}
export type Pick = { n: number; label: string }

const ACCEPT_QUESTION = 'Accept this card'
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
    group: !needsYou ? 'doing' : ask.startsWith(ACCEPT_QUESTION) ? 'triage' : 'decide',
    source: SOURCES.find(([host]) => link.includes(host))?.[1] ?? (link ? 'Link' : ''),
    link,
    gist: item.question?.gist ?? '',
    ask,
    replies: decision.replies ?? [],
    description: item.description ?? ''
  }
}

/** The answer line the bot's cards skill applies: `Cards: #3 Actionable; #5 Reject`. */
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
