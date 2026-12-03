// The plugin's worker: the only part that can reach Orca's CLI and the bot's home folder.
// It reads the bot's live cards, hands the owner's picks to the bot, and sets the bot up
// (skill, poll script, the two automations) from the plugin's settings.
import { execFile } from 'node:child_process'
import { access, chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import { sendPrompt, simplify, validPicks } from './cards'
import type { AutomationState, SetupStatus } from './protocol'
import { ALLOW_SCRIPT, MAIL_NAME, POLL_NAME, POLL_SCRIPT, mailEvents, mailPrompt, pollPrompt, readSettings, withAllowHook, type Settings } from './setup'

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

type Automation = { id: string; name: string; enabled: boolean; bot?: { botId: string } }

/**
 * Hands a prompt to the bot as a one-time automation that this starts itself. (Bot mail needs an
 * agent terminal as sender, which a plugin has not.) Left to Orca's scheduler, which looks once a
 * minute, the run started about a minute after the press. So the automation is made disabled (the
 * scheduler never runs it a second time), run by hand at once, and removed when Orca has handed
 * the run to the chat.
 */
export async function tellBot(bot: string, name: string, prompt: string, runsIn = 'chat'): Promise<void> {
  // Never reached: the automation is disabled. --once needs a time.
  const by = new Date(Date.now() + 3_600_000).toISOString().replace(/\.\d+Z$/, '+00:00')
  const made = await orcaJson(['automations', 'create', '--bot', bot, '--once', '--by', by, '--disabled', '--runs-in', runsIn, '--name', name, '--prompt', prompt])
  const id: string = made.automation.id
  let handedOver = false
  try {
    await orcaCli(['automations', 'run', id])
    // Each look is one orca call, about a second.
    for (let looks = 0; looks < 8 && !handedOver; looks++) {
      const [latest] = (await orcaJson(['automations', 'runs', '--id', id])).runs ?? []
      handedOver = Boolean(latest?.dispatchedAt || latest?.launchedAt)
    }
  } catch (error) {
    // Not started: do not leave it behind.
    await orcaCli(['automations', 'remove', id]).catch(() => {})
    throw error
  }
  // ponytail: a run Orca has not handed over in that time keeps its automation, since removing it could drop the run. It is disabled, so it never runs again; remove such leftovers in a later send if they pile up.
  if (handedOver) await orcaCli(['automations', 'remove', id]).catch(() => {})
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
      const skill = await readFile(join(homeOf(bot.name), 'skills', 'cards', 'SKILL.md'), 'utf8').catch(() => null)
      return {
        bot: bot.name,
        skill: skill !== null,
        skillOld: skill !== null && (skill !== (await botFile('SKILL.md')) || (await readFile(join(homeOf(bot.name), 'bin', ALLOW_SCRIPT), 'utf8').catch(() => null)) !== (await botFile(ALLOW_SCRIPT))),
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
    for (const dir of ['skills/cards', 'bin', 'state']) await mkdir(join(home, dir), { recursive: true })
    await writeFile(join(home, 'skills', 'cards', 'SKILL.md'), await botFile('SKILL.md'))
    const script = join(home, 'bin', POLL_SCRIPT)
    await writeFile(script, await botFile(POLL_SCRIPT))
    await chmod(script, 0o755)
    // The bot's own card commands run without a permission prompt (Claude Code reads this file in the bot's home).
    const allow = join(home, 'bin', ALLOW_SCRIPT)
    await writeFile(allow, await botFile(ALLOW_SCRIPT))
    await chmod(allow, 0o755)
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

  orca.panels.handle('cards.list', async () => {
    const bot = await ownerBot((await settings()).settings.bot)
    const items: any[] = (await orcaJson(['bot', 'item', 'list', '--bot', bot.name, '--limit', '100'])).items ?? []
    // Only cards (titles "Actionable: …" / "Info: …"); the bot's other items stay off the board.
    const now = Date.now()
    const open = items.filter((item) => !(item.snoozedUntil > now)) // snoozed in Orca's own list
    return { bot: bot.name, cards: open.map(simplify).filter((card) => card.category) }
  })

  orca.panels.handle('cards.send', async ({ picks }) => {
    const valid = validPicks(picks)
    if (!valid.length) throw fail('no_picks', 'No answer picked')
    const bot = await ownerBot((await settings()).settings.bot)
    await tellBot(bot.name, `Cards panel: ${valid.length} answer${valid.length === 1 ? '' : 's'}`, sendPrompt(valid))
    return { sent: valid.length }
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
