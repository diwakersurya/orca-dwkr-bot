// The Cards panel: every open card of the bot on one screen, plus the bot's setup. No build step.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  EmptyState,
  Heading,
  IconButton,
  Image,
  Input,
  KeyValue,
  Link,
  Markdown,
  plugin,
  read,
  Row,
  set,
  settings,
  shell,
  Skeleton,
  Stack,
  Switch,
  Tab,
  Tabs,
  Text,
  update,
  type PanelContext
} from 'orca'
import { byPriority, type Card, type Group, type Priority } from './cards'
import type { SetupStatus } from './protocol'

const SECTIONS: [Group, string][] = [
  ['decide', 'Pick an action'],
  ['info', 'For your information'],
  ['doing', 'In hand'],
  ['paused', 'Paused']
]
/** Colour icons are the plugin's own files (assets/*.png, drawn as the .svg beside each): Orca's built-in icons are one-colour glyphs. */
// ponytail: Image's smallest size is 40px, so a fixed Box sets the icon size.
const icon = (name: string, alt = '') => (
  <Box width={20} height={20} shrink={false}>
    <Image src={`assets/${name}.png`} alt={alt} size="full" />
  </Box>
)
const SOURCE_ICONS = ['mail', 'jira', 'slack', 'link']
const PRIORITIES: Record<Priority, string> = { high: 'High priority', medium: 'Medium priority', low: 'Low priority' }
const SNOOZES = [
  { value: '300000', label: '5 min' },
  { value: '3600000', label: '1 hour' },
  { value: '86400000', label: '1 day' },
  { value: '604800000', label: '1 week' }
]
/** The two ways to close a card here. No run of the bot is started for them. */
const CLEAR = 'Clear'
const ACKNOWLEDGE = 'Acknowledge'
/** For a card the bot already works on. These do go to the bot, at once: only it can stop its work or take it up again. */
const PAUSE = 'Pause'
const RESUME = 'Resume'
/** How long the Undo for a card closed here stays on screen. */
const UNDO_MS = 8_000
const REFRESH_MS = 60_000
/** The bot applies a Send within a minute or two. */
const SENT_MS = 10 * 60_000

/**
 * null until the worker has answered once. Kept across panel runs: reading the cards takes two or
 * three seconds (each `orca` call the worker makes is about one), so the board opens with the last
 * cards and then refreshes. A failed refresh keeps them on screen.
 */
const cards = atom<Card[] | null>('cards', null, { persist: 'plugin' })
const botName = atom('botName', '', { persist: 'plugin' })
const status = atom<SetupStatus | null>(null)
const tab = atom('board')
/** The Setup form: the plugin's settings as text, null until read. */
const draft = atom<Record<string, string> | null>(null)
const failure = atom('')
const notice = atom('')
const busy = atom(false)
/** Card number -> the part of the card that is open: its details or its snooze choices. */
const opened = atom<Record<string, 'details' | 'snooze'>>({})
/** Card number -> picked label. Kept across panel runs, so closing the panel loses nothing. */
const picks = atom<Record<string, string>>('picks', {}, { persist: 'plugin' })
/**
 * Card number -> what was sent, the card version it was sent for, and when. It counts until the bot
 * changes the card, or for SENT_MS when it never does (its run failed or was refused): then the
 * buttons come back.
 */
const sent = atom<Record<string, { label: string; version: number; at?: number }>>('sent', {}, { persist: 'plugin' })
/** Card number -> time (ms) until which the card is hidden here. The panel's own; the bot is not told. */
const snoozed = atom<Record<string, number>>('snoozed', {}, { persist: 'plugin' })
/**
 * Card number -> how it was closed here (Clear or Acknowledge) and the card version it was closed at.
 * Such a card is hidden at once, and no run of the bot is started for it. Only a bot can close the
 * item in Orca, so the next Send names it and the bot closes it then. A card the bot changes after
 * that (something new on the same thread) comes back.
 */
const resolved = atom<Record<string, { label: string; version: number }>>('resolved', {}, { persist: 'plugin' })
/** The cards just closed here, while their Undo is on screen. */
const undoable = atom<number[]>([])

let undoTimer: ReturnType<typeof setTimeout> | undefined
const stopUndoTimer = () => clearTimeout(undoTimer)
/** In Node (tests, checks) a pending timer must not keep the process alive. */
const unref = (timer: any) => timer?.unref?.()
const message = (error: any, fallback: string): string => error?.message || fallback
const bot = () => read(botName) || 'the bot'

const sentFor = (card: Card) => {
  const record = read(sent)[card.n]
  return record?.version === card.version && Date.now() - (record.at ?? 0) < SENT_MS ? record.label : ''
}
const isSnoozed = (card: Card) => read(snoozed)[card.n] > Date.now()
// ponytail: up to 0.3.2 a Clear was a sent pick; one the bot never applied still counts as closed here. Drop this fallback once no such record can be left.
const closedAs = (card: Card) => read(resolved)[card.n] ?? (read(sent)[card.n]?.label === CLEAR ? read(sent)[card.n] : undefined)
const isResolved = (card: Card) => closedAs(card)?.version === card.version
/** The section a card shows in. A Pause or Resume just sent counts at once, before the bot has applied it. */
const groupOf = (card: Card): Group => {
  const told = sentFor(card)
  return told === PAUSE ? 'paused' : told === RESUME ? 'doing' : card.group
}
/** An actionable card whose action has not been sent yet. */
const pickable = (card: Card) => card.group === 'decide' && card.replies.length > 0 && !sentFor(card)
/** The cards on the board: not snoozed here, not closed here. */
const onBoard = () => (read(cards) ?? []).filter((card) => !isSnoozed(card) && !isResolved(card))

async function load(): Promise<void> {
  set(busy, true)
  try {
    const answer = await plugin.request('cards.list')
    set(cards, answer.cards)
    set(botName, answer.bot)
    // A card closed here that the bot has closed since is gone from the list: forget it.
    const open = new Set(answer.cards.map((card) => String(card.n)))
    if (Object.keys(read(resolved)).some((n) => !open.has(n))) {
      update(resolved, (current) => Object.fromEntries(Object.entries(current).filter(([n]) => open.has(n))))
    }
    set(failure, '')
  } catch (error) {
    set(failure, message(error, 'Could not read the cards'))
  } finally {
    set(busy, false)
  }
}

async function runSetup(request: () => Promise<SetupStatus>, done: string): Promise<void> {
  set(busy, true)
  try {
    set(status, await request())
    set(failure, '')
    set(notice, done)
  } catch (error) {
    set(failure, message(error, 'Setup failed'))
  } finally {
    set(busy, false)
  }
}

const without = (n: number) => ({ [n]: _gone, ...rest }: Record<string, any>) => rest

function pick(card: Card, label: string): void {
  set(notice, '')
  update(picks, (current) => (current[card.n] === label ? without(card.n)(current) : { ...current, [card.n]: label }))
}

function pickSuggested(): void {
  const suggested = onBoard().filter(pickable).flatMap((card) => {
    const reply = card.replies.find((r) => r.recommended)
    return reply ? [[card.n, reply.label]] : []
  })
  update(picks, (current) => ({ ...Object.fromEntries(suggested), ...current }))
}

function toggle(card: Card, part: 'details' | 'snooze'): void {
  update(opened, (current) => (current[card.n] === part ? without(card.n)(current) : { ...current, [card.n]: part }))
}

function snooze(card: Card, ms: string): void {
  update(opened, without(card.n))
  update(snoozed, (current) => ({ ...current, [card.n]: Date.now() + Number(ms) }))
  update(picks, without(card.n))
}

/** Closes the card here, at once. Nothing is sent to the bot for it. */
function resolve(card: Card, label: string): void {
  set(notice, '')
  update(resolved, (current) => ({ ...current, [card.n]: { label, version: card.version } }))
  update(picks, without(card.n))
  update(opened, without(card.n))
  update(undoable, (current) => [...current.filter((n) => n !== card.n), card.n])
  stopUndoTimer()
  undoTimer = setTimeout(() => set(undoable, []), UNDO_MS)
  unref(undoTimer)
}

function undoResolve(): void {
  stopUndoTimer()
  const back = read(undoable)
  update(resolved, (current) => Object.fromEntries(Object.entries(current).filter(([n]) => !back.includes(Number(n)))))
  set(undoable, [])
}

/** The picks that still match a card on the board with that button. */
function chosen(): { card: Card; label: string }[] {
  const picked = read(picks)
  return onBoard()
    .filter((card) => pickable(card) && card.replies.some((r) => r.label === picked[card.n]))
    .map((card) => ({ card, label: picked[card.n] }))
}

/**
 * One run of the bot for these cards. The cards closed here ride along, for the bot to close.
 * True when the bot got them.
 */
async function deliver(answers: { card: Card; label: string }[], done: string): Promise<boolean> {
  if (!answers.length) return false
  const closed = (read(cards) ?? []).filter(isResolved).map((card) => ({ card, label: closedAs(card)!.label }))
  set(busy, true)
  try {
    await plugin.request('cards.send', { picks: [...answers, ...closed].map(({ card, label }) => ({ n: card.n, label })) })
    update(sent, (current) => ({
      ...current,
      ...Object.fromEntries(answers.map(({ card, label }) => [card.n, { label, version: card.version, at: Date.now() }]))
    }))
    set(failure, '')
    set(notice, done)
    return true
  } catch (error) {
    set(failure, message(error, 'Could not send to the bot'))
    return false
  } finally {
    set(busy, false)
  }
}

/** Sends the picked actions. From then on a card is the bot's: the rest happens in the bot's own chat. */
async function send(): Promise<void> {
  const answers = chosen()
  if (await deliver(answers, `Sent ${answers.length} to ${bot()}. The cards move within a minute or two.`)) set(picks, {})
}

/** Pause and Resume go to the bot at once: it is the one working on the card. */
const tell = (card: Card, label: string) =>
  deliver([{ card, label }], label === PAUSE ? `Told ${bot()} to put #${card.n} aside.` : `Told ${bot()} to pick #${card.n} up again.`)

async function openChat(card: Card): Promise<void> {
  try {
    await plugin.request('cards.openChat', { chat: card.chat })
    set(failure, '')
  } catch (error) {
    set(failure, message(error, 'Could not open the chat'))
  }
}

export function setup(ctx: PanelContext): void {
  void load()
  void plugin.request('setup.status').then((answer) => {
    set(status, answer)
    // First run: land on Setup instead of an empty board.
    if (!answer.skill) set(tab, 'setup')
  }, () => {})
  void settings.get().then((values) => set(draft, { workStart: '9', workEnd: '19', ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value ?? '')])) }), () => set(draft, { workStart: '9', workEnd: '19' }))
  // Orca has no event for a bot's items, so the open panel re-reads them: new cards show up and
  // snoozed ones come back without a press.
  const timer = setInterval(() => read(ctx.visible) && !read(busy) && void load(), REFRESH_MS)
  unref(timer)
  ctx.subscriptions.push({ dispose: () => (clearInterval(timer), stopUndoTimer()) })
}

/** A small icon-only control of a card; `key` is also its test id. */
const action = (key: string, glyph: 'expand' | 'collapse' | 'open-external' | 'bell' | 'close' | 'bot' | 'pause', label: string, onPress: () => unknown) => (
  <IconButton key={key} icon={glyph} label={label} size="xs" variant="ghost" onPress={onPress} />
)

function cardView(card: Card) {
  const picked = read(picks)[card.n]
  const wasSent = sentFor(card)
  const part = read(opened)[card.n]
  const source = card.source.toLowerCase()
  const group = groupOf(card)
  /** Handed to the bot: no answers here any more, only a way to its chat, Pause and Resume. */
  const handed = group === 'doing' || group === 'paused'
  const waits = group === 'doing' && card.needsYou
  return (
    <Box key={`card-${card.n}`} border radius="md" background="card" padding="sm" gap="xs">
      <Row gap="xs" align="center">
        {SOURCE_ICONS.includes(source) ? icon(source, card.source) : null}
        {card.priority ? icon(card.priority, PRIORITIES[card.priority]) : null}
        <Box grow minWidth={0}>
          <Text size="sm" weight="semibold">{`#${card.n} ${card.title}`}</Text>
        </Box>
        {card.description ? action(`details-${card.n}`, part === 'details' ? 'collapse' : 'expand', 'Details', () => toggle(card, 'details')) : null}
        {card.link ? action(`open-${card.n}`, 'open-external', `Open in ${card.source}`, () => shell.openExternal(card.link)) : null}
        {handed && card.chat && !waits ? action(`chat-${card.n}`, 'bot', `Open ${bot()}'s chat for this card`, () => openChat(card)) : null}
        {group === 'doing' ? action(`pause-${card.n}`, 'pause', `Pause: ${bot()} puts this card aside until you resume it`, () => tell(card, PAUSE)) : null}
        {handed ? null : action(`snooze-${card.n}`, 'bell', 'Snooze', () => toggle(card, 'snooze'))}
        {group === 'info' ? null : action(`clear-${card.n}`, 'close', 'Clear: close this card. Nothing is sent to the bot.', () => resolve(card, CLEAR))}
      </Row>
      {card.gist ? <Text size="xs" muted>{card.gist}</Text> : null}
      {part === 'details' ? <Markdown content={card.description} /> : null}
      {part === 'snooze' ? (
        <Row gap="xs" wrap align="center">
          {[
            <Text key="for" size="xs" muted>Hide for</Text>,
            ...SNOOZES.map(({ value, label }) => (
              <Button key={`snooze-${card.n}-${value}`} size="xs" variant="outline" onPress={() => snooze(card, value)}>{label}</Button>
            ))
          ]}
        </Row>
      ) : null}
      {/* One array: a mapped list beside other children loses its keys. */}
      <Row gap="xs" wrap align="center">
        {[
          card.category ? <Badge key="category" tone={card.category === 'Actionable' ? 'warning' : 'neutral'}>{card.category}</Badge> : null,
          wasSent ? (
            <Badge key="sent" tone="success">{`Sent: ${wasSent}`}</Badge>
          ) : group === 'info' ? (
            <Button key={`ack-${card.n}`} size="xs" variant="outline" icon="check" tooltip="Close this card. Nothing is sent to the bot." onPress={() => resolve(card, ACKNOWLEDGE)}>
              Acknowledge
            </Button>
          ) : group === 'paused' ? (
            <Button key={`resume-${card.n}`} size="xs" variant="outline" icon="play" tooltip={`${bot()} picks this card up where it stopped`} onPress={() => tell(card, RESUME)}>
              Resume
            </Button>
          ) : (
            <Text key="ask" size="xs" muted>
              {group === 'decide' ? card.ask : waits ? `${bot()} needs you${card.ask ? `: ${card.ask}` : '.'}` : `${bot()} is on it.`}
            </Text>
          ),
          waits && card.chat && !wasSent ? (
            <Button key={`answer-${card.n}`} size="xs" variant="outline" icon="bot" onPress={() => openChat(card)}>Answer in chat</Button>
          ) : null,
          ...(pickable(card) ? card.replies : []).map((reply) => (
            <Button
              key={`pick-${card.n}-${reply.label}`}
              size="xs"
              variant={picked === reply.label ? 'solid' : 'outline'}
              tone={picked === reply.label ? 'accent' : 'neutral'}
              icon={reply.recommended ? 'star' : undefined}
              tooltip={[reply.detail, reply.recommended ? `Suggested by ${bot()}` : ''].filter(Boolean).join(' · ') || undefined}
              onPress={() => pick(card, reply.label)}
            >
              {reply.label}
            </Button>
          ))
        ]}
      </Row>
    </Box>
  )
}

function boardView() {
  const list = read(cards)
  const board = onBoard()
  const asleep = (list ?? []).filter((card) => isSnoozed(card) && !isResolved(card)).length
  const undo = read(undoable)
  const count = chosen().length
  const working = read(busy)
  return (
    <Stack gap="md">
      {list === null && !read(failure) ? [1, 2, 3].map((n) => <Skeleton key={`loading-${n}`} shape="block" lines={3} label="Reading cards" />) : null}
      {undo.length ? (
        <Callout key="undo" tone="neutral" icon="check" title="Closed">
          <Row gap="sm" align="center" justify="between">
            <Text>{`${undo.map((n) => `#${n}`).join(', ')} closed here.`}</Text>
            <Button key="undo-clear" size="sm" variant="outline" onPress={undoResolve}>Undo</Button>
          </Row>
        </Callout>
      ) : null}
      {list && !board.length ? (
        <EmptyState icon="check" title="No open cards" description="New mail, tickets and messages show up here as cards." />
      ) : null}
      {board.length ? (
        <Row gap="xs" align="center">
          <Button key="send" size="sm" icon="check" disabled={!count || working} onPress={() => send()}>
            {count ? `Send ${count} to ${bot()}` : `Send to ${bot()}`}
          </Button>
          <IconButton key="suggested" icon="star" label={`Pick what ${bot()} suggests on every card`} size="sm" variant="ghost" onPress={pickSuggested} />
          <IconButton key="unpick" icon="remove" label="Unpick all" size="sm" variant="ghost" disabled={!count} onPress={() => set(picks, {})} />
        </Row>
      ) : null}
      {asleep ? (
        <Row key="asleep" gap="sm" align="center">
          <Text size="xs" muted>{`${asleep} snoozed`}</Text>
          <Link onPress={() => set(snoozed, {})}>Wake all</Link>
        </Row>
      ) : null}
      {SECTIONS.map(([group, title]) => {
        const inGroup = byPriority(board.filter((card) => groupOf(card) === group))
        return inGroup.length ? (
          <Stack key={`section-${group}`} gap="xs">
            <Row gap="xs" align="center">
              {icon(group)}
              <Heading level={2}>{`${title} (${inGroup.length})`}</Heading>
            </Row>
            {inGroup.map(cardView)}
          </Stack>
        ) : null
      })}
    </Stack>
  )
}

const STATE_TEXT = { on: 'on', off: 'paused', none: 'not set up' }
const FIELDS: { key: string; label: string; placeholder?: string; hour?: boolean }[] = [
  { key: 'bot', label: 'Bot (empty: the only bot here)' },
  { key: 'mailFrom', label: 'Mail: sender domains', placeholder: 'vendor.com, alerts.example.org' },
  { key: 'mailSubject', label: 'Mail: subject contains', placeholder: 'urgent' },
  { key: 'jiraSite', label: 'Jira site', placeholder: 'yourcompany.atlassian.net' },
  { key: 'slackUserId', label: 'Slack member ID', placeholder: 'U012ABCDEF' },
  { key: 'workStart', label: 'Work day starts (hour)', hour: true },
  { key: 'workEnd', label: 'Work day ends (hour)', hour: true },
  { key: 'pollModel', label: "Model for Jira and Slack checks (empty: the bot's own)" }
]
const hourOk = (value: string) => /^\d{1,2}$/.test(value.trim()) && Number(value) <= 24

/** Saves the form into the plugin's settings, then sets the bot up from them. */
async function saveAndApply(): Promise<void> {
  const values = read(draft) ?? {}
  if (FIELDS.some((field) => field.hour && !hourOk(values[field.key] ?? ''))) return
  await runSetup(async () => {
    for (const field of FIELDS) {
      const value = (values[field.key] ?? '').trim()
      await settings.set(field.key, field.hour ? Number(value) : value)
    }
    return plugin.request('setup.apply', undefined, { timeoutMs: 120_000 })
  }, 'Set up. New mail, tickets and messages now become cards.')
}

function setupView() {
  const s = read(status)
  const values = read(draft)
  if (!s || !values) return <Skeleton shape="block" lines={3} label="Reading setup" />
  const working = read(busy)
  const invalid = FIELDS.some((field) => field.hour && !hourOk(values[field.key] ?? ''))
  const toggle = (which: 'mail' | 'poll', label: string) => (
    <Switch
      key={`switch-${which}`}
      label={`${label} (${STATE_TEXT[s[which]]})`}
      checked={s[which] === 'on'}
      disabled={working || s[which] === 'none'}
      onChange={(enabled) => runSetup(() => plugin.request('setup.toggle', { which, enabled }), '')}
    />
  )
  return (
    <Stack gap="md">
      {s.problems.map((problem, i) => (
        <Callout key={`problem-${i}`} tone="warning" icon="warning" title="Check this">{problem}</Callout>
      ))}
      <KeyValue
        label="Now"
        items={[
          { label: 'Bot', value: s.bot || 'none', tone: s.bot ? 'success' : 'danger' },
          { label: 'Card skill in the bot', value: !s.skill ? 'not installed' : s.skillOld ? 'older than this plugin' : 'installed', tone: s.skill && !s.skillOld ? 'success' : 'warning' }
        ]}
      />
      {toggle('mail', 'Mail to cards')}
      {toggle('poll', 'Jira and Slack to cards')}
      <Heading level={2}>What to watch</Heading>
      <Text size="xs" muted>Leave a source empty to keep it off. Jira and Slack are checked every 5 minutes in work hours (Monday to Friday) and every 15 minutes outside them.</Text>
      {FIELDS.map((field) => (
        <Input
          key={`field-${field.key}`}
          label={field.label}
          placeholder={field.placeholder}
          value={values[field.key] ?? ''}
          invalid={field.hour ? !hourOk(values[field.key] ?? '') : false}
          onChange={(value) => update(draft, (current) => ({ ...current, [field.key]: value }))}
          onSubmit={saveAndApply}
        />
      ))}
      <Row gap="xs">
        <Button key="apply" icon="wrench" disabled={working || invalid} onPress={saveAndApply}>
          {s.skill ? 'Save and update' : 'Save and set up'}
        </Button>
      </Row>
      <Text size="xs" muted>
        This installs the card skill, the poll script and a rule that lets the bot change its own cards without asking you, all in the bot's home folder, and creates or updates the bot's two automations. Mail needs Gmail connected to the bot; Jira and Slack need those tools on the bot's agent.
      </Text>
    </Stack>
  )
}

export default function Panel() {
  const list = read(cards)
  const error = read(failure)
  const note = read(notice)
  const s = read(status)
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Row gap="xs" align="center">
          <Heading>Cards</Heading>
          {list ? <Badge>{String(onBoard().length)}</Badge> : null}
        </Row>
        <IconButton icon="refresh" label="Refresh" tooltip="Read the cards again" variant="ghost" disabled={read(busy)} onPress={load} />
      </Row>
      {error ? <Callout tone="danger" icon="error" title="That did not work">{error}</Callout> : null}
      {note ? <Callout tone="success" icon="check" title="Done">{note}</Callout> : null}
      {s && s.bot && !s.skill ? (
        <Callout key="needs-setup" tone="warning" icon="wrench" title="Not set up">{`${s.bot} does not make cards yet: open the Setup tab and press Set up.`}</Callout>
      ) : null}
      {s?.skillOld ? (
        <Callout key="skill-old" tone="warning" icon="wrench" title="Update the bot">{`${s.bot} still follows the card rules of an older version of this plugin: open the Setup tab and press Save and update.`}</Callout>
      ) : null}
      <Tabs label="Cards" value={read(tab)} onChange={(value) => set(tab, value)}>
        <Tab value="board" label="Board" icon="layers">{boardView()}</Tab>
        <Tab value="setup" label="Setup" icon="settings">{setupView()}</Tab>
      </Tabs>
    </Stack>
  )
}
