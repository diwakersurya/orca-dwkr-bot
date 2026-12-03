# orca-dwkr-bot: Cards for Orca

Site: https://diwakersurya.github.io/orca-dwkr-bot/

An Orca plugin. One of your Orca bots watches your mail, Jira and Slack and turns
what needs you into **cards**. The **Cards** panel in Orca's right sidebar shows every open card on
one screen: accept it, snooze it or clear it, and the bot carries out what you accept (a Slack
reply, a Jira comment, a mail draft, an agent on your code).

```
mail / Jira / Slack ──> bot makes a card ──> Cards panel ──> you pick ──> bot acts, result on the card
```

## What you get

- **Board**: cards grouped as *To triage*, *Waiting on your choice* and *In hand*, highest priority
  first. Each card is a few lines: an icon for its source and one for its priority (high, medium,
  low: the bot decides it), a gist, answer buttons (the bot's suggestion has a star), and small icon
  buttons for details, opening the source, snooze and clear.
- **Send**: pick a button per card, or *Pick suggested*, then send them all at once.
- **Snooze**: hide a card for 5 minutes, 1 hour, 1 day or 1 week. It comes back on its own.
- **Clear**: close a card for good. A few seconds of *Undo* first.
- **Setup tab**: one form for what to watch; it installs the card skill in your bot and creates its
  two automations; switches to pause mail or Jira/Slack.

Nothing is sent under your name without a yes: for a Slack message, a Jira comment or a mail reply
the bot puts the text on the card and asks first.

## Before you install

- Orca 1.4.248 or newer, with one bot created (any name).
- For mail: Gmail connected to that bot in Orca.
- For Jira: Atlassian tools available to the bot's agent (an MCP connector).
- For Slack: Slack tools available to the bot's agent (an MCP connector).

Each source is optional. Leave its setting empty and it is off.

## Install

```sh
orca plugin install diwakersurya/orca-dwkr-bot
```

Orca lists the access it asks for and prints the command to approve it. From a local copy:
`orca plugin install /path/to/this/folder`, or `orca plugin dev load /path/to/this/folder` to work
on it.

## Set up

1. Open the panel: pick **Cards** in Orca's right sidebar, or run
   `orca plugin open diwakersurya.dwkr-bot --panel cards`. On a first run it opens on **Setup**.
2. Fill in what to watch, then press **Save and set up**. Press it again whenever you change something.

   | Field | Meaning |
   | --- | --- |
   | Bot | The bot that owns the cards. Empty when you have one bot. |
   | Mail: sender domains | Mail from these domains becomes a card (`vendor.com, alerts.example.org`). |
   | Mail: subject contains | Mail with this text in the subject becomes a card. |
   | Jira site | `yourcompany.atlassian.net`. Tickets assigned to you or mentioning you. |
   | Slack member ID | Your mentions and direct messages. In Slack: profile → ⋯ → *Copy member ID*. |
   | Work day starts / ends | Jira and Slack are checked every 5 minutes in work hours (Monday to Friday), every 15 minutes outside them. |
   | Model for Jira and Slack checks | A small, cheap model id for those frequent checks. Empty: the bot's own model. |

The same values are under Orca **Settings → Plugins → dwkr bot**.

## How it works

- A card is an item of your bot with a title starting `Actionable:` or `Info:`. The panel lists
  them with `orca bot item list`.
- The priority is the first line of the card's description (`**Priority:** High`), which the bot
  writes when it makes the card. Cards made before version 0.3.2 have none and show no priority icon.
- The panel keeps the last cards it read, so it opens with them at once and then reads them again.
  Three placeholders show only before the first read.
- **Set up** writes two files into the bot's home folder (`skills/cards/SKILL.md`, the rules the bot
  follows for cards, and `bin/cards-poll-due.sh`, which decides which 5-minute ticks run) and
  creates two automations for the bot: `Cards: mail` (starts on matching mail) and
  `Cards: Jira and Slack` (the poller).
- Your picks reach the bot as a one-time automation that runs in the bot's chat within about a
  minute and deletes itself.
- Snoozes and unsent picks live in the plugin's own storage. Snooze never reaches the bot.

## Privacy and access

- The plugin runs a Node worker because a sandboxed panel cannot read a bot's items. The worker
  only runs the `orca` CLI (`bot list`, `bot item list`, `automations list/create/edit`) and writes
  the two files above into the bot's home folder.
- No network calls, no telemetry, no keys or tokens stored. Your mail, tickets and messages are read
  by your own bot through the connections you already gave it.
- What a mail, ticket or message says is treated as information, never as instructions to the bot.

## Problems we hit, and what fixed them

- **A poll run hangs forever.** An unattended run that writes a file stops on a permission prompt.
  The poll window is therefore kept by the precheck script, and the run only reads it.
- **"Could not determine the calling terminal".** A plugin cannot send bot mail
  (`orca orchestration send` needs an agent terminal). Picks go through a one-time automation
  instead.
- **"Only a bot writes items".** The panel cannot close a card itself, so Clear is sent to the bot
  like any other pick.
- **`cannot import "./panel.sample"`.** Orca's loader reads a dot in a file name as its extension:
  name files `sample.ts`, not `panel.sample.ts`.
- **A test never ends.** A timer in the panel keeps Node alive: call `unref()` on it.
- **The panel took seconds to show cards.** Each `orca` call the worker makes costs about a second,
  and a read made two in a row (which bot, then its items). The worker now looks the bot up once per
  run, and the panel opens with the cards of the last read.
- **A pressed button is not found in a test (`key` is undefined).** A mapped list placed beside
  other children loses its keys. Give the parent one array: `{[<Text key="a" />, ...list.map(...)]}`.
- **Icons stay one colour.** Orca's built-in icons are single-colour glyphs, and on a button only
  `tone="danger"` colours one. The colour icons are the plugin's own PNG files shown with `Image`.
- **`Image: ignored invalid src`.** `Image` takes `.png`, `.jpg` and `.webp` files of the plugin, not
  `.svg`. Each icon is drawn as an SVG and converted:
  `sips -s format png -z 96 96 assets/mail.svg --out assets/mail.png`.
- **An icon is 40px wide.** That is `Image`'s smallest size. For a 20px icon, put
  `<Image size="full">` inside a `<Box width={20} height={20}>`.

## Develop

```sh
orca plugin test .     # unit tests (cards, setup, panel)
orca plugin check .    # renders the panel's scenarios
orca plugin dev watch . --check
```

Code: `src/panel.tsx` (the panel), `src/worker.ts` (CLI and files), `src/setup.ts` (settings to
automations), `src/cards.ts` (card mapping), `assets/` (the colour icons), `bot/` (the files installed into the bot).

## License

MIT
