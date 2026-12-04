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
import { byPriority, RESUME, type Card, type Group, type Priority } from './cards'
import type { Board, SetupStatus } from './protocol'
import { POLL_MINUTES } from './setup'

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
/** How long the Undo for a card closed here stays on screen. */
const UNDO_MS = 8_000
/** Reading the cards is reading a few files: cheap enough to do often, so what the bot changes shows soon. */
const REFRESH_MS = 15_000

/**
 * null until the worker has answered once. Kept across panel runs, so the board opens with the
 * last cards and then refreshes. A failed refresh keeps them on screen.
 */
const cards = atom<Card[] | null>('cards', null, { persist: 'plugin' })
const botName = atom('botName', '', { persist: 'plugin' })
/** Orca's projects by name: where a card's terminal can open. */
const repos = atom<string[]>('repos', [], { persist: 'plugin' })
const status = atom<SetupStatus | null>(null)
const tab = atom('board')
/** The Setup form: the plugin's settings as text, null until read. */
const draft = atom<Record<string, string> | null>(null)
const failure = atom('')
const notice = atom('')
const busy = atom(false)
/** Card number -> the part of the card that is open: its details, its snooze choices or its project choices. */
const opened = atom<Record<string, 'details' | 'snooze' | 'repo'>>({})
/** Card number -> time (ms) until which the card is hidden here. The panel's own; the bot is not told. */
const snoozed = atom<Record<string, number>>('snoozed', {}, { persist: 'plugin' })
/** The cards just closed here, while their Undo is on screen. */
const undoable = atom<number[]>([])

let undoTimer: ReturnType<typeof setTimeout> | undefined
const stopUndoTimer = () => clearTimeout(undoTimer)
/** In Node (tests, checks) a pending timer must not keep the process alive. */
const unref = (timer: any) => timer?.unref?.()
const message = (error: any, fallback: string): string => error?.message || fallback
const bot = () => read(botName) || 'the bot'

const isSnoozed = (card: Card) => read(snoozed)[card.n] > Date.now()
/** The cards on the board: all open ones that are not snoozed here. */
const onBoard = () => (read(cards) ?? []).filter((card) => !isSnoozed(card))

/**
 * One request to the worker that answers with the cards as they are after it. True when it worked.
 * quiet: the refresh in the background, which must not grey the buttons out every few seconds.
 */
async function board(request: () => Promise<Board>, done: string, fallback: string, quiet = false): Promise<boolean> {
  if (!quiet) set(busy, true)
  try {
    const answer = await request()
    set(cards, answer.cards)
    set(botName, answer.bot)
    set(repos, answer.repos ?? [])
    set(failure, '')
    if (done) set(notice, done)
    return true
  } catch (error) {
    set(failure, message(error, fallback))
    return false
  } finally {
    if (!quiet) set(busy, false)
  }
}

const load = (quiet = false) => board(() => plugin.request('cards.list'), '', 'Could not read the cards', quiet)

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

function toggle(card: Card, part: 'details' | 'snooze' | 'repo'): void {
  update(opened, (current) => (current[card.n] === part ? without(card.n)(current) : { ...current, [card.n]: part }))
}

function snooze(card: Card, ms: string): void {
  update(opened, without(card.n))
  update(snoozed, (current) => ({ ...current, [card.n]: Date.now() + Number(ms) }))
}

/** Closes the card, here and in its file. The bot is not told. Undo stays on screen for a while. */
async function close(card: Card, status: 'done' | 'dropped'): Promise<void> {
  set(notice, '')
  update(opened, without(card.n))
  if (!(await board(() => plugin.request('cards.mark', { n: card.n, status }), '', 'Could not close the card'))) return
  update(undoable, (current) => [...current.filter((n) => n !== card.n), card.n])
  stopUndoTimer()
  undoTimer = setTimeout(() => set(undoable, []), UNDO_MS)
  unref(undoTimer)
}

async function undoClose(): Promise<void> {
  stopUndoTimer()
  const back = read(undoable)
  set(undoable, [])
  for (const n of back) await board(() => plugin.request('cards.mark', { n, status: 'new' }), '', 'Could not bring the card back')
}

/** Where a card's terminal opens. */
const place = (card: Card) => card.repo || `${bot()}'s folder`

/**
 * A press on an action, or on Resume: the card is in hand from that moment, and a terminal with
 * the agent opens for it (Resume goes back to the card's terminal). There is no separate Send.
 */
const act = (card: Card, label: string) =>
  board(
    // Opening the terminal is a few orca calls of about a second each.
    () => plugin.request('cards.act', { n: card.n, label }, { timeoutMs: 60_000 }),
    label === RESUME ? `#${card.n} carries on in its terminal.` : `Opened a terminal for #${card.n} in ${place(card)}: ${label}.`,
    'Could not open the terminal'
  )

/** Shows the terminal a card in hand is worked on in. */
const openTerminal = (card: Card) => board(() => plugin.request('cards.open', { n: card.n }, { timeoutMs: 60_000 }), '', 'Could not open the terminal')

async function setRepo(card: Card, repo: string): Promise<void> {
  update(opened, without(card.n))
  await board(() => plugin.request('cards.setRepo', { n: card.n, repo }), '', 'Could not set the project')
}

export function setup(ctx: PanelContext): void {
  void load()
  void plugin.request('setup.status').then((answer) => {
    set(status, answer)
    // First run: land on Setup instead of an empty board.
    if (!answer.skill) set(tab, 'setup')
  }, () => {})
  void settings.get().then((values) => set(draft, { ...DEFAULTS, ...Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value ?? '')])) }), () => set(draft, { ...DEFAULTS }))
  // Nothing tells the panel that a card file changed, so the open panel re-reads them: new cards
  // and what the bot did show up, and snoozed ones come back, without a press.
  const timer = setInterval(() => read(ctx.visible) && !read(busy) && void load(true), REFRESH_MS)
  unref(timer)
  ctx.subscriptions.push({ dispose: () => (clearInterval(timer), stopUndoTimer()) })
}

/** A small icon-only control of a card; `key` is also its test id. */
const action = (key: string, glyph: 'expand' | 'collapse' | 'open-external' | 'bell' | 'close' | 'terminal', label: string, onPress: () => unknown) => (
  <IconButton key={key} icon={glyph} label={label} size="xs" variant="ghost" onPress={onPress} />
)

function cardView(card: Card) {
  const part = read(opened)[card.n]
  const source = card.source.toLowerCase()
  const group = card.group
  /** In hand: the rest (answers, pause, done) is said to the agent in the card's terminal. Here: the way there, and Resume. */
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
        {group === 'doing' && !waits ? action(`term-${card.n}`, 'terminal', 'Open its terminal: tell the agent there to pause, finish or drop this card', () => openTerminal(card)) : null}
        {handed ? null : action(`snooze-${card.n}`, 'bell', 'Snooze', () => toggle(card, 'snooze'))}
        {group === 'decide' ? action(`clear-${card.n}`, 'close', 'Clear: close this card. No agent is started.', () => close(card, 'dropped')) : null}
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
      {part === 'repo' ? (
        <Row gap="xs" wrap align="center">
          {[
            <Text key="in" size="xs" muted>Open the terminal in</Text>,
            ...read(repos).map((repo) => (
              <Button key={`repo-${card.n}-${repo}`} size="xs" variant="outline" disabled={read(busy)} onPress={() => setRepo(card, repo)}>{repo}</Button>
            )),
            <Button key={`repo-${card.n}-none`} size="xs" variant="outline" disabled={read(busy)} onPress={() => setRepo(card, '')}>{`No project (${bot()}'s folder)`}</Button>
          ]}
        </Row>
      ) : null}
      {/* One array: a mapped list beside other children loses its keys. */}
      <Row gap="xs" wrap align="center">
        {[
          card.category ? <Badge key="category" tone={card.category === 'Actionable' ? 'warning' : 'neutral'}>{card.category}</Badge> : null,
          group === 'decide' ? (
            <Button key={`repo-${card.n}`} size="xs" variant="ghost" icon="folder" tooltip="The project the terminal opens in when you pick an action. Press to change it." onPress={() => toggle(card, 'repo')}>
              {card.repo || 'No project'}
            </Button>
          ) : handed && card.repo ? (
            <Badge key="repo">{card.repo}</Badge>
          ) : null,
          group === 'info' ? (
            <Button key={`ack-${card.n}`} size="xs" variant="outline" icon="check" tooltip="Close this card. No agent is started." onPress={() => close(card, 'done')}>
              Acknowledge
            </Button>
          ) : group === 'paused' ? (
            <Button key={`resume-${card.n}`} size="xs" variant="outline" icon="play" disabled={read(busy)} tooltip="The agent picks this card up where it stopped, in the card's terminal" onPress={() => act(card, RESUME)}>
              Resume
            </Button>
          ) : group === 'doing' ? (
            <Text key="ask" size="xs" muted>
              {waits ? `The agent needs you${card.ask ? `: ${card.ask}` : '.'}` : 'An agent is on it in a terminal. Tell it there to pause or finish.'}
            </Text>
          ) : null,
          group === 'paused' && card.note ? <Text key="note" size="xs" muted>{card.note}</Text> : null,
          waits ? (
            <Button key={`answer-${card.n}`} size="xs" variant="outline" icon="terminal" disabled={read(busy)} onPress={() => openTerminal(card)}>Answer in its terminal</Button>
          ) : null,
          ...(group === 'decide' ? card.replies : []).map((reply) => (
            <Button
              key={`pick-${card.n}-${reply.label}`}
              size="xs"
              variant="outline"
              disabled={read(busy)}
              icon={reply.recommended ? 'star' : undefined}
              tooltip={[`Opens a terminal with the agent in ${place(card)}`, reply.detail, reply.recommended ? `Suggested by ${bot()}` : ''].filter(Boolean).join(' · ')}
              onPress={() => act(card, reply.label)}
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
  const shown = onBoard()
  const asleep = (list ?? []).filter(isSnoozed).length
  const undo = read(undoable)
  return (
    <Stack gap="md">
      {list === null && !read(failure) ? [1, 2, 3].map((n) => <Skeleton key={`loading-${n}`} shape="block" lines={3} label="Reading cards" />) : null}
      {undo.length ? (
        <Callout key="undo" tone="neutral" icon="check" title="Closed">
          <Row gap="sm" align="center" justify="between">
            <Text>{`${undo.map((n) => `#${n}`).join(', ')} closed here.`}</Text>
            <Button key="undo-clear" size="sm" variant="outline" onPress={undoClose}>Undo</Button>
          </Row>
        </Callout>
      ) : null}
      {list && !shown.length ? (
        <EmptyState icon="check" title="No open cards" description="New mail, tickets and messages show up here as cards." />
      ) : null}
      {asleep ? (
        <Row key="asleep" gap="sm" align="center">
          <Text size="xs" muted>{`${asleep} snoozed`}</Text>
          <Link onPress={() => set(snoozed, {})}>Wake all</Link>
        </Row>
      ) : null}
      {SECTIONS.map(([group, title]) => {
        const inGroup = byPriority(shown.filter((card) => card.group === group))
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
const DEFAULTS = { workStart: '9', workEnd: '19', pollMinutes: '5', pollMinutesOff: '15' }
const EVERY = `(${POLL_MINUTES.slice(0, -1).join(', ')} or ${POLL_MINUTES.at(-1)})`
const FIELDS: { key: string; label: string; placeholder?: string; number?: 'hour' | 'minutes' }[] = [
  { key: 'bot', label: 'Bot (empty: the only bot here)' },
  { key: 'mailFrom', label: 'Mail: sender domains', placeholder: 'vendor.com, alerts.example.org' },
  { key: 'mailSubject', label: 'Mail: subject contains', placeholder: 'urgent' },
  { key: 'jiraSite', label: 'Jira site', placeholder: 'yourcompany.atlassian.net' },
  { key: 'slackUserId', label: 'Slack member ID', placeholder: 'U012ABCDEF' },
  { key: 'workStart', label: 'Work day starts (hour)', number: 'hour' },
  { key: 'workEnd', label: 'Work day ends (hour)', number: 'hour' },
  { key: 'pollMinutes', label: `Jira and Slack: minutes between checks in work hours ${EVERY}`, number: 'minutes' },
  { key: 'pollMinutesOff', label: `Jira and Slack: minutes between checks outside work hours ${EVERY}`, number: 'minutes' },
  { key: 'pollModel', label: "Model for Jira and Slack checks (empty: the bot's own)" }
]
const numberOk = (kind: 'hour' | 'minutes', value: string) =>
  /^\d{1,2}$/.test(value.trim()) && (kind === 'hour' ? Number(value) <= 24 : POLL_MINUTES.includes(Number(value)))
const invalidField = (values: Record<string, string>) => (field: (typeof FIELDS)[number]) => Boolean(field.number) && !numberOk(field.number!, values[field.key] ?? '')

/** Saves the form into the plugin's settings, then sets the bot up from them. */
async function saveAndApply(): Promise<void> {
  const values = read(draft) ?? {}
  if (FIELDS.some(invalidField(values))) return
  await runSetup(async () => {
    for (const field of FIELDS) {
      const value = (values[field.key] ?? '').trim()
      await settings.set(field.key, field.number ? Number(value) : value)
    }
    return plugin.request('setup.apply', undefined, { timeoutMs: 120_000 })
  }, 'Set up. New mail, tickets and messages now become cards.')
}

function setupView() {
  const s = read(status)
  const values = read(draft)
  if (!s || !values) return <Skeleton shape="block" lines={3} label="Reading setup" />
  const working = read(busy)
  const invalid = FIELDS.some(invalidField(values))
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
      <Text size="xs" muted>Leave a source empty to keep it off. A mail becomes a card when it arrives: there is nothing to time. Jira and Slack are checked on a schedule, work hours being Monday to Friday; each check is a run of the bot, so shorter times cost more.</Text>
      {FIELDS.map((field) => (
        <Input
          key={`field-${field.key}`}
          label={field.label}
          placeholder={field.placeholder}
          value={values[field.key] ?? ''}
          invalid={invalidField(values)(field)}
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
        This installs the card skill, the card store (the cards are files in the bot's home folder, shown only in this panel), the poll script and a rule that lets the bot change its cards without asking you, and creates or updates the bot's two automations. An action you pick on a card opens a terminal with the bot's agent, in the card's project. Mail needs Gmail connected to the bot; Jira and Slack need those tools on the bot's agent.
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
        <IconButton icon="refresh" label="Refresh" tooltip="Read the cards again" variant="ghost" disabled={read(busy)} onPress={() => load()} />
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
