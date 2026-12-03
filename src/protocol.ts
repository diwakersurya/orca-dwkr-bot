// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Card, Pick } from './cards'

/** on = running, off = paused or its source is not set, none = not created yet. */
export type AutomationState = 'on' | 'off' | 'none'
export type SetupStatus = {
  bot: string
  /** The cards skill is in the bot's home folder. */
  skill: boolean
  /** That skill, or the script that lets the bot change its cards without asking, differs from the one this plugin ships: Save and update replaces both. */
  skillOld: boolean
  mail: AutomationState
  poll: AutomationState
  /** What Settings currently asks for, in plain words; '' = off. */
  sources: { mail: string; jira: string; slack: string; hours: string }
  problems: string[]
}

declare module 'orca' {
  interface PluginRequests {
    /** The bot's open cards, read live from Orca. */
    'cards.list': { output: { bot: string; cards: Card[] } }
    /** Hands the picked actions to the bot, with the cards closed in the panel for it to close. */
    'cards.send': { input: { picks: Pick[] }; output: { sent: number } }
    /** Shows the bot chat a card belongs to, in Orca. */
    'cards.openChat': { input: { chat: string }; output: { opened: boolean } }
    'setup.status': { output: SetupStatus }
    /** Installs the skill, the poll script and the permission hook in the bot's home and creates or updates the automations. */
    'setup.apply': { output: SetupStatus }
    'setup.toggle': { input: { which: 'mail' | 'poll'; enabled: boolean }; output: SetupStatus }
  }
}
