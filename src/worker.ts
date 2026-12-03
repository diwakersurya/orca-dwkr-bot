// The plugin's worker: the only part that can reach Orca's CLI and the bot's home folder.
// It reads and changes the card files there, starts the bot when its owner picks an action, and
// sets the bot up (skill, card store, poll script, the two automations) from the plugin's settings.
import { execFile } from 'node:child_process'
import { access, chmod, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import { actPrompt, changed, RESUME, toCard, type Card } from './cards'
import type { AutomationState, Board, SetupStatus } from './protocol'
import { ALLOW_SCRIPT, CARD_SCRIPT, MAIL_NAME, POLL_NAME, POLL_SCRIPT, mailEvents, mailPrompt, pollPrompt, readSettings, withAllowHook, type Settings } from './setup'

const ORCA = process.env.ORCA_CLI_COMMAND || 'orca'
const run = promisify(execFile)

const fail = (code: string, message: string) => Object.assign(new Error(message), { code })

type Bot = { id: string; name: string }
/** The owner bot, looked up once per worker run: each `orca` call costs about a second. */
// ponytail: a renamed or deleted bot is noticed when an orca call fails (the memo is dropped) or the worker restarts.
let knownBot: { wanted: string; bot: Promise<Bot> } | undefined

async function orcaCli(args: string[]): Promise<string> {
  try {
    const { stdout } = await run(ORCA, args, { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 })
    return stdout
  } catch (error: any) {
    knownBot = undefined
    const why = String(error?.stderr || error?.message || error).trim().slice(0, 300)
    throw fail('orca_cli_failed', `orca ${args.slice(0, 2).join(' ')} failed: ${why}`)
  }
}

const orcaJson = async (args: string[]) => JSON.parse(await orcaCli([...args, '--json'])).result ?? {}
const exists = (path: string) => access(path).then(() => true, () => false)
// ponytail: Orca keeps a bot's home here; read it from Orca instead if `orca bot list` starts printing it.
const homeOf = (bot: string) => join(homedir(), '.orca', 'bots', bot)
const botFile = (name: string) => readFile(new URL(`../bot/${name}`, import.meta.url), 'utf8')
/** What Setup installs in the bot's home: where it goes there, and its file in bot/. */
const BOT_FILES: [to: string, from: string][] = [
  ['skills/cards/SKILL.md', 'SKILL.md'],
  [`bin/${CARD_SCRIPT}`, CARD_SCRIPT],
  [`bin/${ALLOW_SCRIPT}`, ALLOW_SCRIPT],
  [`bin/${POLL_SCRIPT}`, POLL_SCRIPT]
]

/** The bot's card files (bot/card makes them): cards/<n>.md in its home. */
const cardPath = (bot: string, n: number) => join(homeOf(bot), 'cards', `${n}.md`)

async function readCards(bot: string): Promise<Card[]> {
  const dir = join(homeOf(bot), 'cards')
  const numbers = (await readdir(dir).catch(() => [] as string[])).filter((name) => /^\d+\.md$/.test(name)).map((name) => parseInt(name, 10))
  const cards = await Promise.all(numbers.sort((a, b) => a - b).map(async (n) => toCard(n, await readFile(cardPath(bot, n), 'utf8').catch(() => ''))))
  return cards.filter((card): card is Card => card !== null)
}

/** Sets front matter keys of a card file and adds a line to its log. */
// ponytail: read, then write: a change the bot makes to the same card in that instant is lost. Lock the file if that ever shows.
async function changeCard(bot: string, n: number, fields: Record<string, string>, log = ''): Promise<void> {
  const path = cardPath(bot, n)
  await writeFile(`${path}.tmp`, changed(await readFile(path, 'utf8'), fields, log))
  await rename(`${path}.tmp`, path)
}

type Automation = { id: string; name: string; enabled: boolean; bot?: { botId: string } }

/**
 * Hands a prompt to the bot as a one-time automation that this starts itself. (Bot mail needs an
 * agent terminal as sender, which a plugin has not.) Left to Orca's scheduler, which looks once a
 * minute, the run started about a minute after the press. So the automation is made disabled (the
 * scheduler never runs it a second time), run by hand at once, and removed when Orca has handed
 * the run to the chat. Answers with the id of the chat the run is in ('' when Orca had not handed
 * it over yet).
 */
export async function tellBot(bot: string, name: string, prompt: string, runsIn: string): Promise<string> {
  // Never reached: the automation is disabled. --once needs a time.
  const by = new Date(Date.now() + 3_600_000).toISOString().replace(/\.\d+Z$/, '+00:00')
  const made = await orcaJson(['automations', 'create', '--bot', bot, '--once', '--by', by, '--disabled', '--runs-in', runsIn, '--name', name, '--prompt', prompt])
  const id: string = made.automation.id
  let handedOver = false
  let chat = ''
  try {
    await orcaCli(['automations', 'run', id])
    // A new chat takes the run in a second or two; a chat that has to wake up first takes longer.
    const deadline = Date.now() + 15_000
    while (!handedOver && Date.now() < deadline) {
      const [latest] = (await orcaJson(['automations', 'runs', '--id', id])).runs ?? []
      handedOver = Boolean(latest?.dispatchedAt || latest?.launchedAt)
      chat = latest?.chatSessionId ?? ''
      if (!handedOver) await new Promise((wait) => setTimeout(wait, 500))
    }
  } catch (error) {
    // Not started: do not leave it behind.
    await orcaCli(['automations', 'remove', id]).catch(() => {})
    throw error
  }
  // ponytail: a run Orca has not handed over in those 15 s keeps its automation, since removing it could drop the run. It is disabled, so it never runs again; remove such leftovers in a later send if they pile up.
  if (handedOver) await orcaCli(['automations', 'remove', id]).catch(() => {})
  return chat
}

export default function activate(orca: OrcaWorkerApi): void {
  const settings = async () => readSettings(await orca.settings.get())

  function ownerBot(wanted: string): Promise<Bot> {
    if (knownBot?.wanted !== wanted) {
      const bot = findBot(wanted)
      knownBot = { wanted, bot }
      bot.catch(() => knownBot?.bot === bot && (knownBot = undefined))
    }
    return knownBot.bot
  }

  /** The bot named in Settings, or the only bot on this computer. */
  async function findBot(wanted: string): Promise<Bot> {
    const bots: Bot[] = (await orcaJson(['bot', 'list'])).bots ?? []
    const bot = wanted ? bots.find((b) => b.name === wanted) : bots.length === 1 ? bots[0] : undefined
    if (bot) return bot
    if (wanted) throw fail('no_bot', `No bot named "${wanted}" on this computer. Fix the name on the Setup tab.`)
    throw fail('no_bot', bots.length
      ? 'This computer has more than one bot: name the one that owns the cards on the Setup tab.'
      : 'No Orca bot on this computer yet. Create one in Orca, then open this panel again.')
  }

  async function automationsOf(bot: Bot): Promise<{ mail?: Automation; poll?: Automation }> {
    const all: Automation[] = (await orcaJson(['automations', 'list'])).automations ?? []
    const mine = all.filter((a) => a.bot?.botId === bot.id)
    return { mail: mine.find((a) => a.name === MAIL_NAME), poll: mine.find((a) => a.name === POLL_NAME) }
  }

  async function status(): Promise<SetupStatus> {
    const { settings: s, problems } = await settings()
    const state = (a: Automation | undefined, wanted: boolean): AutomationState =>
      !a ? 'none' : a.enabled && wanted ? 'on' : 'off'
    const sources = {
      mail: [s.mailFrom.length ? `from ${s.mailFrom.join(', ')}` : '', s.mailSubject ? `subject has "${s.mailSubject}"` : ''].filter(Boolean).join(' or '),
      jira: s.jiraSite,
      slack: s.slackUserId,
      hours: `${s.workStart}:00 to ${s.workEnd}:00, Monday to Friday`
    }
    try {
      const bot = await ownerBot(s.bot)
      const { mail, poll } = await automationsOf(bot)
      const current = await Promise.all(BOT_FILES.map(async ([to, from]) => (await readFile(join(homeOf(bot.name), to), 'utf8').catch(() => null)) === (await botFile(from))))
      const skill = await exists(join(homeOf(bot.name), BOT_FILES[0][0]))
      return {
        bot: bot.name,
        skill,
        skillOld: skill && current.includes(false),
        mail: state(mail, mailEvents(s).length > 0),
        poll: state(poll, pollPrompt(s) !== null),
        sources,
        problems
      }
    } catch (error: any) {
      return { bot: '', skill: false, skillOld: false, mail: 'none', poll: 'none', sources, problems: [...problems, error.message] }
    }
  }

  /** Creates the automation, or updates the one already there; with nothing to watch, pauses it. */
  async function ensure(bot: Bot, existing: Automation | undefined, name: string, prompt: string | null, extra: string[]) {
    if (!prompt) {
      if (existing?.enabled) await orcaCli(['automations', 'edit', existing.id, '--disabled'])
    } else if (existing) {
      await orcaCli(['automations', 'edit', existing.id, '--prompt', prompt, ...extra])
    } else {
      await orcaCli(['automations', 'create', '--name', name, '--bot', bot.name, '--prompt', prompt, ...extra])
    }
  }

  async function apply(s: Settings): Promise<void> {
    const bot = await ownerBot(s.bot)
    const home = homeOf(bot.name)
    if (!(await exists(home))) throw fail('no_bot_home', `The home folder of bot "${bot.name}" was not found at ${home}.`)
    for (const dir of ['skills/cards', 'bin', 'state', 'cards']) await mkdir(join(home, dir), { recursive: true })
    for (const [to, from] of BOT_FILES) {
      await writeFile(join(home, to), await botFile(from))
      if (to.startsWith('bin/')) await chmod(join(home, to), 0o755)
    }
    const script = join(home, 'bin', POLL_SCRIPT)
    // The bot's own card commands run without a permission prompt (Claude Code reads this file in the bot's home).
    const allow = join(home, 'bin', ALLOW_SCRIPT)
    const claudeSettings = join(home, '.claude', 'settings.json')
    let current: unknown
    try {
      current = JSON.parse(await readFile(claudeSettings, 'utf8').catch(() => '{}'))
    } catch {
      throw fail('bad_settings', `${claudeSettings} is not valid JSON. Fix or remove it, then press Save and update again.`)
    }
    await mkdir(join(home, '.claude'), { recursive: true })
    await writeFile(claudeSettings, JSON.stringify(withAllowHook(current, allow), null, 2) + '\n')

    const { mail, poll } = await automationsOf(bot)
    const events = mailEvents(s)
    await ensure(bot, mail, MAIL_NAME, events.length ? mailPrompt(s) : null, events.flatMap((rule) => ['--on', rule]))
    await ensure(bot, poll, POLL_NAME, pollPrompt(s), [
      '--trigger', '*/5 * * * *',
      '--precheck', `sh "${script}" ${s.workStart} ${s.workEnd}`,
      ...(s.pollModel ? ['--model', s.pollModel] : [])
    ])
  }

  const board = async (bot: Bot): Promise<Board> => ({ bot: bot.name, cards: await readCards(bot.name) })
  const cardNumber = (n: unknown): number => {
    if (!Number.isInteger(n) || (n as number) < 1) throw fail('no_card', 'That is not a card')
    return n as number
  }

  orca.panels.handle('cards.list', async () => board(await ownerBot((await settings()).settings.bot)))

  orca.panels.handle('cards.mark', async ({ n, status }) => {
    const bot = await ownerBot((await settings()).settings.bot)
    const log = { new: 'Brought back in the Cards panel', done: 'Acknowledged in the Cards panel', dropped: 'Cleared in the Cards panel' }[status]
    if (!log) throw fail('bad_status', 'A card is closed here as done or dropped')
    await changeCard(bot.name, cardNumber(n), { status }, log)
    return board(bot)
  })

  orca.panels.handle('cards.act', async ({ n, label }) => {
    const bot = await ownerBot((await settings()).settings.bot)
    const card = (await readCards(bot.name)).find((one) => one.n === cardNumber(n))
    const resume = label === RESUME && card?.group === 'paused'
    // Only what the card itself offers reaches the bot.
    if (!card || !(resume || (card.group === 'decide' && card.replies.some((reply) => reply.label === label)))) {
      throw fail('not_offered', 'This card no longer offers that. Refresh and try again.')
    }
    const before = resume ? 'paused' : 'new'
    await changeCard(bot.name, card.n, resume ? { status: 'doing' } : { status: 'doing', picked: label }, resume ? 'Resumed in the Cards panel' : `Picked in the Cards panel: ${label}`)
    try {
      // Each card is worked on in a chat of its own; Resume goes back to that chat.
      const chat = await tellBot(bot.name, `Card ${card.n}: ${card.title}`.slice(0, 80), actPrompt(card.n, label), resume && card.chat ? `chat:${card.chat}` : 'new')
      if (chat && chat !== card.chat) await changeCard(bot.name, card.n, { chat })
    } catch (error) {
      await changeCard(bot.name, card.n, { status: before }, 'The bot could not be started').catch(() => {})
      throw error
    }
    return board(bot)
  })

  orca.panels.handle('cards.openChat', async ({ chat }) => {
    if (typeof chat !== 'string' || !/^[\w:-]{1,120}$/.test(chat)) throw fail('no_chat', 'This card has no chat to open')
    const bot = await ownerBot((await settings()).settings.bot)
    await orcaCli(['bot', 'chats', 'open', chat, '--bot', bot.name, '--focus'])
    return { opened: true }
  })

  orca.panels.handle('setup.status', status)

  orca.panels.handle('setup.apply', async () => {
    await apply((await settings()).settings)
    return status()
  })

  orca.panels.handle('setup.toggle', async ({ which, enabled }) => {
    const bot = await ownerBot((await settings()).settings.bot)
    const automation = (await automationsOf(bot))[which === 'mail' ? 'mail' : 'poll']
    if (!automation) throw fail('not_set_up', 'Not set up yet: press Set up first.')
    await orcaCli(['automations', 'edit', automation.id, enabled === true ? '--enabled' : '--disabled'])
    return status()
  })
}
