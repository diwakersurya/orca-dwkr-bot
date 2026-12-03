# orca-dwkr-bot: Cards for Orca

Site: https://diwakersurya.github.io/orca-dwkr-bot/

An Orca plugin. One of your Orca bots watches your mail, Jira and Slack and turns
what needs you into **cards**. The **Cards** panel in Orca's right sidebar shows every open card on
one screen. Press an action on a card: it goes to the bot at once, and from then on the bot carries it out with you in
its own chat (a Slack reply, a Jira comment, a mail draft, an agent on your code) and marks the card
done. Pause or finish a card by telling the bot in that chat. Acknowledge, snooze or clear the rest
right there: the bot is never told.

```
mail / Jira / Slack ──> bot makes a card ──> Cards panel ──> you pick an action ──> bot acts, result on the card
                                                         └─> acknowledge / clear / snooze: done in the panel
```

## What you get

- **Board**: cards grouped as *Pick an action*, *For your information*, *In hand* and *Paused*,
  highest priority first. Each card is a few lines: an icon for its source and one for its priority (high,
  medium, low), a label saying *Actionable* or *Info* (the bot decides both), a gist, and small icon
  buttons for details, opening the source, snooze and clear.
- **Actions**: an actionable card comes with the actions that fit it as buttons (the bot's
  suggestion has a star). Press one and it goes to the bot at once: there is no separate
  Send. Only this starts the bot.
- **In hand**: a sent card is the bot's. It does the work in its own chat, asks you there when it
  needs something (the text of a message to approve, a name), and marks the card done at the end.
  The panel shows that the bot needs you, with a button that opens that chat.
- **Pause, done, drop: say it in the chat**. When something more urgent comes up, tell the bot
  "pause this" where you are working with it. It stops, and the card moves to *Paused* with the
  bot's note of where it stood and a **Resume** button. "Mark it done" and "drop it" work the same way.
- **Acknowledge**: closes an *Info* card there and then.
- **Clear**: closes an actionable card whose action you have not picked, there and then. Both
  show *Undo* for a few seconds, and neither reaches the bot.
- **Snooze**: hide a card for 5 minutes, 1 hour, 1 day or 1 week. It comes back on its own.
- **No permission prompts for cards**: the bot reads and changes its own cards without asking you.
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
- **Set up** writes three files into the bot's home folder (`skills/cards/SKILL.md`, the rules the
  bot follows for cards; `bin/cards-poll-due.sh`, which decides which 5-minute ticks run; and
  `bin/cards-allow.sh`, see below), adds one hook to the home's `.claude/settings.json`, and creates
  two automations for the bot: `Cards: mail` (starts on matching mail) and `Cards: Jira and Slack`
  (the poller).
- An action you press reaches the bot as a one-time automation in the bot's chat, which the plugin
  starts itself and then removes: the bot's run begins a second or two after the press.
- A card counts as handed to the bot once it asks anything other than its first question ("Which
  action should I take?") or is no longer in Needs you. Pause is the item status Waiting with a note
  that starts "Paused", which the bot sets when you tell it to pause in its chat; the panel shows
  that note. Resume is sent to the bot at once, as its own short run.
- Acknowledge and Clear close the card in the panel for good and the bot is never told: no run, no
  mention in a later one. Orca gives a plugin and its CLI no way to close a bot's item, so the item
  itself stays open in Orca's own list of the bot's items. A card closed here comes back if the bot
  changes it later (something new on the same thread).
- `bin/cards-allow.sh` runs before each shell command of the bot (a Claude Code `PreToolUse` hook)
  and lets `orca bot item ...` commands through without a permission prompt, alone, chained, or
  piped into `head`, `tail`, `grep`, `wc`, `cut` or `jq`. It answers nothing for any other command
  (anything with a redirect, `$(...)`, a backtick, another program), so those still follow the
  bot's permission setting in Orca. For a bot whose agent is Claude.
- A sent card shows *Sent* until the bot changes it. If the bot never does (its run failed or was
  refused), the buttons come back after ten minutes.
- Snoozes, unsent picks and the cards closed here live in the plugin's own storage. Snooze never
  reaches the bot.

## Privacy and access

- The plugin runs a Node worker because a sandboxed panel cannot read a bot's items. The worker
  only runs the `orca` CLI (`bot list`, `bot item list`, `bot chats open`, `automations list/create/edit/run/runs/remove`) and writes
  the three files and the hook above into the bot's home folder.
- No network calls, no telemetry, no keys or tokens stored. Your mail, tickets and messages are read
  by your own bot through the connections you already gave it.
- What a mail, ticket or message says is treated as information, never as instructions to the bot.

## Problems we hit, and what fixed them

- **A poll run hangs forever.** An unattended run that writes a file stops on a permission prompt.
  The poll window is therefore kept by the precheck script, and the run only reads it.
- **"Could not determine the calling terminal".** A plugin cannot send bot mail
  (`orca orchestration send` needs an agent terminal). Picks go through a one-time automation
  instead.
- **"Only a bot writes items".** A plugin cannot close a card in Orca: `orca bot item` writes only
  from a bot's own chat, and the route Orca's own screens use for the owner is in neither the CLI nor
  the plugin API. Sending every Clear to the bot cost a bot run each time; naming the cleared cards
  in the next action sent still made the bot spend time on cards that needed none. So a Clear or an
  Acknowledge now stays in the panel, and the item is left open in Orca's own list.
- **Pause as a button on the card was in the wrong place.** You pause while working with the bot,
  in its chat. Pause is now said there; the card only shows it, with Resume.
- **The bot asks "Allow Bash?" for every card it touches** ("A variable in braces in this command
  can't be checked before it runs"). Orca tells a bot to spell its CLI `"${ORCA_CLI_COMMAND:-orca}"`,
  and Claude Code asks about such a command whatever the allow rules say (an allow rule for it was
  tried and did not help). A `PreToolUse` hook can answer instead: `bin/cards-allow.sh`.
- **A pressed action took a minute or more to reach the bot.** It was a one-time automation due in
  5 seconds, but Orca's scheduler looks once a minute (measured: the run started 63 s after the
  press). `orca automations run <id>` starts it in about a second, but then the scheduler runs it a
  second time. So the automation is created with `--disabled`, run by hand, and removed once its run
  shows `dispatchedAt` (removing it then does not stop the run).
- **`cannot import "./panel.sample"`.** Orca's loader reads a dot in a file name as its extension:
  name files `sample.ts`, not `panel.sample.ts`.
- **The bot did not know a new button.** After an update the bot answered "Pause isn't one of this
  card's buttons": its chat is long-lived and it still went by the skill it had read before. Each run
  from the panel now tells it to read the skill file again and says what the panel's own labels mean.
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
orca plugin test .     # unit tests (cards, setup, panel, the permission hook)
orca plugin check .    # renders the panel's scenarios
orca plugin dev watch . --check
```

Code: `src/panel.tsx` (the panel), `src/worker.ts` (CLI and files), `src/setup.ts` (settings to
automations), `src/cards.ts` (card mapping), `assets/` (the colour icons), `bot/` (the files installed into the bot: skill, poll script, permission hook).

## License

MIT
