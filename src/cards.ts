// Pure card logic shared by the worker and the panel: no Node, no Orca imports.

export type Reply = { label: string; detail?: string; recommended?: boolean }
/**
 * decide: an actionable card waiting for its action. info: a note to acknowledge.
 * doing: handed to the bot, which works on it in its own chat. paused: handed over, and put aside for now.
 */
export type Group = 'decide' | 'info' | 'doing' | 'paused'
export type Priority = 'high' | 'medium' | 'low'
export type Card = {
  n: number
  version: number
  title: string
  category: string
  /** From the description's `**Priority:** High` line, which the bot writes; '' when it has none. */
  priority: Priority | ''
  group: Group
  /** The bot waits for its owner on this card (in Orca: Needs you). */
  needsYou: boolean
  /** Id of the bot chat the card belongs to, for opening it; '' when unknown. */
  chat: string
  source: string
  link: string
  gist: string
  ask: string
  replies: Reply[]
  description: string
}
export type Pick = { n: number; label: string }

/** How the question a new card asks starts (the second: cards made before 0.4.0). Any later question is the bot's own, answered in its chat. */
const FIRST_QUESTIONS = ['Which action', 'Accept this card']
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
  // The bot parks a card as Waiting with a note that starts "Paused" (bot/SKILL.md).
  const paused = item.status === 'waiting' && /^paused/i.test(item.wait?.text ?? '')
  const link: string = (item.links ?? []).find((l: any) => l.kind === 'url')?.ref ?? ''
  return {
    n: item.number,
    version: item.version ?? 0,
    title: category ? fullTitle.slice(cut + 2) : fullTitle,
    category,
    priority: (PRIORITY_LINE.exec(item.description ?? '')?.[1].toLowerCase() ?? '') as Priority | '',
    group: category === 'Info' ? 'info' : paused ? 'paused' : needsYou && FIRST_QUESTIONS.some((start) => ask.startsWith(start)) ? 'decide' : 'doing',
    needsYou,
    chat: item.chat?.id ?? '',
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

/** The line the bot's cards skill applies: `Cards: #3 Reply in the thread; #5 Clear; #8 Acknowledge; #9 Pause`. */
export function answerText(picks: Pick[]): string {
  return 'Cards: ' + picks.map((p) => `#${p.n} ${p.label}`).join('; ')
}

/**
 * What the bot is told for one press in the panel. The bot's chat is long-lived, so it may only
 * remember an older copy of its skill: the run has it read the file again, and the panel's own
 * labels are spelled out here too.
 */
export function sendPrompt(picks: Pick[]): string {
  return `${answerText(picks)}

Your owner pressed these in the Cards panel. First read skills/cards/SKILL.md in your home folder again, even if you read it before: it may have changed. Then apply each one as its "The Cards panel" section says.
The panel's own labels mean the same on every card, whatever its buttons are: Clear = cancel the card. Acknowledge = close it as done. Pause = stop work on it and park it as Waiting with a note that starts "Paused". Resume = take a paused card up again. Any other label is the action picked on that card.
End with one line saying what you applied.`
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
