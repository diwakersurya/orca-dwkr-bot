// Pure card logic shared by the worker and the panel: no Node, no Orca imports.
// A card is one file of the bot's card store (bot/card writes them): front matter, one
// "key: value" per line, then the body in Markdown.

export type Reply = { label: string; detail?: string; recommended?: boolean }
/**
 * decide: an actionable card waiting for its action. info: a note to acknowledge.
 * doing: handed to the bot, which works on it in the card's own chat. paused: handed over, and put aside for now.
 */
export type Group = 'decide' | 'info' | 'doing' | 'paused'
export type Priority = 'high' | 'medium' | 'low'
/** new: waits for its owner in the panel. doing, needs-you, paused: handed to the bot. done, dropped: closed. */
export type Status = 'new' | 'doing' | 'needs-you' | 'paused' | 'done' | 'dropped'
export type Card = {
  /** The card's number: its file is cards/<n>.md. */
  n: number
  title: string
  category: 'Actionable' | 'Info'
  priority: Priority | ''
  group: Group
  /** The bot waits for its owner's answer, in the card's chat. */
  needsYou: boolean
  /** Id of the bot chat the card is worked on in, for opening it; '' before an action is picked. */
  chat: string
  source: string
  link: string
  gist: string
  /** What the bot asks, while it waits for its owner. */
  ask: string
  /** On a paused card: where the work stands, in the bot's words. */
  note: string
  /** The actions the bot offers; the first is the one it suggests. */
  replies: Reply[]
  description: string
}

/** The panel's own label for waking a paused card. Any other label sent to the bot is one of the card's actions. */
export const RESUME = 'Resume'
const GROUPS: Partial<Record<Status, Group>> = { new: 'decide', doing: 'doing', 'needs-you': 'doing', paused: 'paused' }
const RANK = { high: 0, medium: 1, low: 2, '': 3 }
const SOURCES: [host: string, name: string][] = [
  ['mail.google.com', 'Mail'],
  ['atlassian.net', 'Jira'],
  ['slack.com', 'Slack']
]

/** A card file's lines, and the line that ends its front matter. */
function parts(text: string): { lines: string[]; end: number } {
  const lines = text.split('\n')
  const end = lines.indexOf('---', 1)
  if (lines[0] !== '---' || end < 0) throw new Error('Not a card file')
  return { lines, end }
}

/** One card file -> the fields the board shows. null: a closed card, or not a card file. */
export function toCard(n: number, text: string): Card | null {
  let file: { lines: string[]; end: number }
  try {
    file = parts(text)
  } catch {
    return null
  }
  const all = (key: string) => file.lines.slice(1, file.end).filter((line) => line.startsWith(key + ': ')).map((line) => line.slice(key.length + 2).trim())
  const one = (key: string) => all(key)[0] ?? ''
  const status = one('status') as Status
  const category = one('category')
  const group = GROUPS[status]
  if (!group || (category !== 'Actionable' && category !== 'Info')) return null
  const priority = one('priority')
  const link = one('link')
  return {
    n,
    title: one('title'),
    category,
    priority: priority === 'high' || priority === 'medium' || priority === 'low' ? priority : '',
    group: group === 'decide' && category === 'Info' ? 'info' : group,
    needsYou: status === 'needs-you',
    chat: one('chat'),
    source: SOURCES.find(([host]) => link.includes(host))?.[1] ?? (link ? 'Link' : ''),
    link,
    gist: one('gist'),
    ask: status === 'needs-you' ? one('ask') : '',
    note: status === 'paused' ? one('note') : '',
    replies: all('action').map((line, i) => {
      const cut = line.indexOf(' | ')
      return cut < 0 ? { label: line, recommended: i === 0 } : { label: line.slice(0, cut).trim(), detail: line.slice(cut + 3).trim(), recommended: i === 0 }
    }),
    description: file.lines.slice(file.end + 1).join('\n').trim()
  }
}

/** The card file with these front matter keys set ('' removes one), and a line added to its log. */
export function changed(text: string, fields: Record<string, string>, log = '', at = new Date()): string {
  const { lines, end } = parts(text)
  const stamp = at.toISOString().replace(/\.\d+Z$/, 'Z')
  const next: Record<string, string> = { ...fields, updated: stamp }
  const keys = Object.keys(next)
  const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ')
  const kept = lines.slice(1, end).filter((line) => !keys.some((key) => line.startsWith(key + ': ')))
  const set = keys.filter((key) => next[key] !== '').map((key) => `${key}: ${oneLine(next[key])}`)
  const file = ['---', ...kept, ...set, ...lines.slice(end)].join('\n')
  return log ? `${file.replace(/\n*$/, '')}\n- ${stamp} ${oneLine(log)}\n` : file
}

/** Highest priority first; cards of one priority keep the order they came in (by number). */
export const byPriority = (cards: Card[]): Card[] => [...cards].sort((a, b) => RANK[a.priority] - RANK[b.priority])

/**
 * What the bot is told when its owner presses an action, or Resume, on a card. The run reads the
 * skill file itself: the rules may be newer than what an older chat remembers.
 */
export function actPrompt(n: number, label: string): string {
  const what = label === RESUME ? 'pressed Resume on it' : `picked "${label.replace(/"/g, "'")}"`
  return `Card #${n}: your owner ${what} in the Cards panel.

First read skills/cards/SKILL.md in your home folder, even if you read it before: it may have changed. Then read the card with \`bin/card show ${n}\` and carry on as "When your owner picks an action" says. This chat is the card's own: your owner answers you here, and tells you here to pause, finish or drop the card.`
}
