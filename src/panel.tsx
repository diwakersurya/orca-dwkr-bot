// The Cards panel: every open card of the bot on one screen, plus the bot's setup. No build step.
import {
  atom,
  Badge,
  Box,
  Button,
  Callout,
  Card as CardBox,
  Collapsible,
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
  Select,
  set,
  settings,
  Skeleton,
  Stack,
  Switch,
  Tab,
  Tabs,
  Text,
  update,
  type PanelContext
} from 'orca'
import type { Card, Group } from './cards'
import type { SetupStatus } from './protocol'

const SECTIONS: [Group, string][] = [
  ['triage', 'To triage'],
  ['decide', 'Waiting on your choice'],
  ['doing', 'In hand']
]
/** Colour icons are the plugin's own files (assets/*.png, drawn as the .svg beside each): Orca's built-in icons are one-colour glyphs. */
// ponytail: Image's smallest size is 40px, so a fixed Box sets the icon size.
const icon = (name: string) => (
  <Box width={24} height={24} shrink={false}>
    <Image src={`assets/${name}.png`} alt="" size="full" />
  </Box>
)
const SOURCE_ICONS = ['mail', 'jira', 'slack', 'link']
const SNOOZES = [
  { value: '300000', label: '5 minutes' },
  { value: '3600000', label: '1 hour' },
  { value: '86400000', label: '1 day' },
  { value: '604800000', label: '1 week' }
]
const CLEAR = 'Clear'
/** How long a cleared card can still be brought back before the bot is told to close it. */
const UNDO_MS = 8_000
const REFRESH_MS = 60_000

/** null until the worker first answers; a failed refresh keeps the last cards on screen. */
const cards = atom<Card[] | null>(null)
const botName = atom('')
const status = atom<SetupStatus | null>(null)
const tab = atom('board')
/** The Setup form: the plugin's settings as text, null until read. */
const draft = atom<Record<string, string> | null>(null)
const failure = atom('')
const notice = atom('')
const busy = atom(false)
/** Card number -> picked label. Kept across panel runs, so closing the panel loses nothing. */
const picks = atom<Record<string, string>>('picks', {}, { persist: 'plugin' })
/** Card number -> what was sent, and the card version it was sent for: it counts until the bot changes the card. */
const sent = atom<Record<string, { label: string; version: number }>>('sent', {}, { persist: 'plugin' })
/** Card number -> time (ms) until which the card is hidden here. The panel's own; the bot is not told. */
const snoozed = atom<Record<string, number>>('snoozed', {}, { persist: 'plugin' })
/** Cleared cards the bot has not been told about yet (the undo window, or a failed send). */
const clearing = atom<number[]>('clearing', [], { persist: 'plugin' })

let clearTimer: ReturnType<typeof setTimeout> | undefined
const stopClearTimer = () => clearTimeout(clearTimer)
/** In Node (tests, checks) a pending timer must not keep the process alive. */
const unref = (timer: any) => timer?.unref?.()
const message = (error: any, fallback: string): string => error?.message || fallback
const bot = () => read(botName) || 'the bot'

const sentFor = (card: Card) => {
  const record = read(sent)[card.n]
  return record?.version === card.version ? record.label : ''
}
const isSnoozed = (card: Card) => read(snoozed)[card.n] > Date.now()
const isCleared = (card: Card) => sentFor(card) === CLEAR || read(clearing).includes(card.n)
const pickable = (card: Card) => card.replies.length > 0 && !sentFor(card)
/** The cards on the board: not snoozed here, not cleared. */
const onBoard = () => (read(cards) ?? []).filter((card) => !isSnoozed(card) && !isCleared(card))

async function load(): Promise<void> {
  set(busy, true)
  try {
    const answer = await plugin.request('cards.list')
    set(cards, answer.cards)
    set(botName, answer.bot)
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

function snooze(card: Card, ms: string): void {
  update(snoozed, (current) => ({ ...current, [card.n]: Date.now() + Number(ms) }))
  update(picks, without(card.n))
}

/** Hides the card at once; the bot is told after the undo window, or with the next Send. */
function clear(card: Card): void {
  set(notice, '')
  update(clearing, (current) => [...current.filter((n) => n !== card.n), card.n])
  update(picks, without(card.n))
  stopClearTimer()
  clearTimer = setTimeout(() => void send(false), UNDO_MS)
  unref(clearTimer)
}

function undoClear(): void {
  stopClearTimer()
  set(clearing, [])
}

/** The picks that still match a card on the board with that button. */
function chosen(): { card: Card; label: string }[] {
  const picked = read(picks)
  return onBoard()
    .filter((card) => pickable(card) && card.replies.some((r) => r.label === picked[card.n]))
    .map((card) => ({ card, label: picked[card.n] }))
}

/** Sends the cleared cards, and with `withPicks` the picked answers too, as one run of the bot. */
async function send(withPicks: boolean): Promise<void> {
  stopClearTimer()
  const all = read(cards) ?? []
  const answers = withPicks ? chosen() : []
  const cleared = read(clearing).flatMap((n) => all.find((card) => card.n === n) ?? [])
  const records = [...answers, ...cleared.map((card) => ({ card, label: CLEAR }))]
  if (!records.length) return set(clearing, [])
  set(busy, true)
  try {
    await plugin.request('cards.send', { picks: records.map(({ card, label }) => ({ n: card.n, label })) })
    update(sent, (current) => ({
      ...current,
      ...Object.fromEntries(records.map(({ card, label }) => [card.n, { label, version: card.version }]))
    }))
    if (withPicks) set(picks, {})
    set(clearing, [])
    set(failure, '')
    set(notice, answers.length ? `Sent ${records.length} to ${bot()}. The cards move within a minute or two.` : '')
  } catch (error) {
    set(failure, message(error, 'Could not send to the bot'))
  } finally {
    set(busy, false)
  }
}

export function setup(ctx: PanelContext): void {
  void load().then(() => {
    // Cleared cards left over from a closed panel or a failed send.
    if (read(clearing).length) void send(false)
  })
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
  ctx.subscriptions.push({ dispose: () => (clearInterval(timer), stopClearTimer()) })
}

function cardView(card: Card) {
  const picked = read(picks)[card.n]
  const wasSent = sentFor(card)
  return (
    <CardBox key={`card-${card.n}`} title={`#${card.n} ${card.title}`} description={card.gist}>
      <Stack gap="sm">
        <Row gap="xs" wrap align="center">
          {SOURCE_ICONS.includes(card.source.toLowerCase()) ? icon(card.source.toLowerCase()) : null}
          {card.source ? <Badge>{card.source}</Badge> : null}
          {card.category ? <Badge tone={card.category === 'Actionable' ? 'warning' : 'neutral'}>{card.category}</Badge> : null}
          {card.link ? <Link href={card.link}>Open source</Link> : null}
        </Row>
        {card.description ? (
          <Collapsible title="Details">
            <Markdown content={card.description} />
          </Collapsible>
        ) : null}
        {wasSent ? (
          <Badge tone="success">{`Sent: ${wasSent}`}</Badge>
        ) : card.replies.length ? (
          <Stack gap="xs">
            <Text size="xs" muted>{card.ask}</Text>
            <Row gap="xs" wrap>
              {card.replies.map((reply) => (
                <Button
                  key={`pick-${card.n}-${reply.label}`}
                  size="sm"
                  variant={picked === reply.label ? 'solid' : 'outline'}
                  tone={picked === reply.label ? 'accent' : 'neutral'}
                  icon={reply.recommended ? 'star' : undefined}
                  tooltip={[reply.detail, reply.recommended ? `Suggested by ${bot()}` : ''].filter(Boolean).join(' · ') || undefined}
                  onPress={() => pick(card, reply.label)}
                >
                  {reply.label}
                </Button>
              ))}
            </Row>
          </Stack>
        ) : (
          <Text size="xs" muted>{card.group === 'doing' ? `${bot()} is on it.` : card.ask}</Text>
        )}
        <Row gap="xs" align="center" justify="end">
          <Select
            key={`snooze-${card.n}`}
            label={`Snooze card ${card.n}`}
            labelHidden
            placeholder="Snooze"
            value=""
            options={SNOOZES}
            onChange={(ms) => snooze(card, ms)}
          />
          <Button key={`clear-${card.n}`} size="sm" variant="ghost" icon="close" tooltip="Close this card for good" onPress={() => clear(card)}>
            Clear
          </Button>
        </Row>
      </Stack>
    </CardBox>
  )
}

function boardView() {
  const list = read(cards)
  const board = onBoard()
  const asleep = (list ?? []).filter((card) => isSnoozed(card) && !isCleared(card)).length
  const undo = read(clearing)
  const count = chosen().length
  const working = read(busy)
  return (
    <Stack gap="md">
      {list === null && !read(failure) ? <Skeleton shape="block" lines={4} label="Reading cards" /> : null}
      {undo.length ? (
        <Callout key="undo" tone="neutral" icon="delete" title="Cleared">
          <Row gap="sm" align="center" justify="between">
            <Text>{`${undo.map((n) => `#${n}`).join(', ')} will be closed in a few seconds.`}</Text>
            <Button key="undo-clear" size="sm" variant="outline" onPress={undoClear}>Undo</Button>
          </Row>
        </Callout>
      ) : null}
      {list && !board.length ? (
        <EmptyState icon="check" title="No open cards" description="New mail, tickets and messages show up here as cards." />
      ) : null}
      {board.length ? (
        <Row gap="xs" wrap>
          <Button key="send" icon="check" disabled={!count || working} onPress={() => send(true)}>
            {count ? `Send ${count} to ${bot()}` : `Send to ${bot()}`}
          </Button>
          <Button key="suggested" variant="ghost" icon="star" onPress={pickSuggested}>Pick suggested</Button>
          <Button key="unpick" variant="ghost" disabled={!count} onPress={() => set(picks, {})}>Unpick all</Button>
        </Row>
      ) : null}
      {asleep ? (
        <Row key="asleep" gap="sm" align="center">
          <Text size="xs" muted>{`${asleep} snoozed`}</Text>
          <Link onPress={() => set(snoozed, {})}>Wake all</Link>
        </Row>
      ) : null}
      {SECTIONS.map(([group, title]) => {
        const inGroup = board.filter((card) => card.group === group)
        return inGroup.length ? (
          <Stack key={`section-${group}`} gap="sm">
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
          { label: 'Card skill in the bot', value: s.skill ? 'installed' : 'not installed', tone: s.skill ? 'success' : 'warning' }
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
        This installs the card skill and the poll script in the bot's home folder and creates or updates the bot's two automations. Mail needs Gmail connected to the bot; Jira and Slack need those tools on the bot's agent.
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
      <Tabs label="Cards" value={read(tab)} onChange={(value) => set(tab, value)}>
        <Tab value="board" label="Board" icon="layers">{boardView()}</Tab>
        <Tab value="setup" label="Setup" icon="settings">{setupView()}</Tab>
      </Tabs>
    </Stack>
  )
}
