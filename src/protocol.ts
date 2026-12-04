// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
import type { Card } from './cards'

/** on = running, off = paused or its source is not set, none = not created yet. */
export type AutomationState = 'on' | 'off' | 'none'
export type SetupStatus = {
  bot: string
  /** The cards skill is in the bot's home folder. */
  skill: boolean
  /** That skill, or one of the scripts installed with it (the card store, the permission hook, the poll script), differs from the one this plugin ships: Save and update replaces them. */
  skillOld: boolean
  mail: AutomationState
  poll: AutomationState
  /** What Settings currently asks for, in plain words; '' = off. */
  sources: { mail: string; jira: string; slack: string; hours: string }
  problems: string[]
}

/** The bot's open cards, as every card request answers them, and Orca's projects by name: where a card's terminal can open. */
export type Board = { bot: string; cards: Card[]; repos: string[] }

declare module 'orca' {
  interface PluginRequests {
    /** The bot's open cards, read from the card files in its home folder. */
    'cards.list': { output: Board }
    /** An action of the card, or Resume: the card is marked as in hand, and a terminal with the bot's agent opens for it in the card's project (Resume goes back to the card's terminal when that is still open). */
    'cards.act': { input: { n: number; label: string }; output: Board }
    /** Shows the terminal a card in hand is worked on in; when it was closed, opens a new one that carries on from the card. */
    'cards.open': { input: { n: number }; output: Board }
    /** Sets the project a card not yet in hand opens its terminal in ('' = none: the bot's home folder). */
    'cards.setRepo': { input: { n: number; repo: string }; output: Board }
    /** Closes a card here (done: acknowledged, dropped: cleared), or brings one just closed back (new). The bot is not told. */
    'cards.mark': { input: { n: number; status: 'new' | 'done' | 'dropped' }; output: Board }
    'setup.status': { output: SetupStatus }
    /** Installs the skill, the card store, the poll script and the permission hook in the bot's home and creates or updates the automations. */
    'setup.apply': { output: SetupStatus }
    'setup.toggle': { input: { which: 'mail' | 'poll'; enabled: boolean }; output: SetupStatus }
  }
}
