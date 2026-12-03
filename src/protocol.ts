// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Card, Pick } from './cards'

/** on = running, off = paused or its source is not set, none = not created yet. */
export type AutomationState = 'on' | 'off' | 'none'
export type SetupStatus = {
  bot: string
  /** The cards skill is in the bot's home folder. */
  skill: boolean
  /** That skill differs from the one this plugin ships: Save and update replaces it. */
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
    /** Hands the picked answers to the bot, which applies them to the cards. */
    'cards.send': { input: { picks: Pick[] }; output: { sent: number } }
    'setup.status': { output: SetupStatus }
    /** Installs the skill and poll script in the bot's home and creates or updates the automations. */
    'setup.apply': { output: SetupStatus }
    'setup.toggle': { input: { which: 'mail' | 'poll'; enabled: boolean }; output: SetupStatus }
  }
}
