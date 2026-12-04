# orca-dwkr-bot: Cards for Orca

Site: https://diwakersurya.github.io/orca-dwkr-bot/

An Orca plugin. One of your Orca bots watches your mail, Jira and Slack and turns
what needs you into **cards**. The **Cards** panel in Orca's right sidebar shows every open card on
one screen, and it is the only place they show: a card is a file of this plugin, not an Orca item.
Press an action on a card: a terminal with the bot's agent opens for it, in the project the card is
about, and the agent carries the action out with you there (a Slack reply, a Jira comment, a mail
draft, work on your code) and marks the card done. Pause or finish a card by telling the agent in
that terminal. Acknowledge, snooze or clear the rest right there: no agent is started.

```
mail / Jira / Slack ──> bot makes a card ──> Cards panel ──> you pick an action ──> a terminal opens in the card's project
                                                         └─> acknowledge / clear / snooze: done in the panel
```

## What you get

- **Board**: cards grouped as *Pick an action*, *For your information*, *In hand* and *Paused*,
  highest priority first. Each card is a few lines: an icon for its source and one for its priority (high,
  medium, low), a label saying *Actionable* or *Info* (the bot decides both), a gist, and small icon
  buttons for details, opening the source, snooze and clear.
- **Actions**: an actionable card comes with the actions that fit it as buttons (the bot's
  suggestion has a star). Press one and a terminal opens at once with the bot's agent (Claude Code)
  working on it: there is no separate Send. Only this starts an agent.
- **Project**: each actionable card shows the Orca project its terminal will open in. The bot names
  it when it can tell (a GitHub link, a ticket that names the code); press the chip to pick another
  or none. With none, the terminal opens in the bot's home folder.
- **In hand**: the agent does the work in that terminal, asks you there when it needs something
  (the text of a message to approve, a name), and marks the card done at the end. The panel shows
  that it needs you, with a button that brings you to the terminal. If you closed the terminal, the
  same button opens a new one that carries on from what the card says.
- **Pause, done, drop: say it in the terminal**. When something more urgent comes up, tell the
  agent "pause this" where you are working with it. It stops, and the card moves to *Paused* with
  its note of where it stood and a **Resume** button. "Mark it done" and "drop it" work the same way.
- **Acknowledge**: closes an *Info* card there and then.
- **Clear**: closes an actionable card whose action you have not picked, there and then. Both
  show *Undo* for a few seconds, and neither starts an agent.
- **Snooze**: hide a card for 5 minutes, 1 hour, 1 day or 1 week. It comes back on its own.
- **No permission prompts for cards**: the bot reads and changes its own cards without asking you.
- **Your own pace**: how often Jira and Slack are checked, in work hours and outside them, is a
  setting. Mail needs none: a matching mail becomes a card when it arrives.
- **Setup tab**: one form for what to watch; it installs the card skill in your bot and creates its
  two automations; switches to pause mail or Jira/Slack.

Nothing is sent under your name without a yes: for a Slack message, a Jira comment or a mail reply
the agent shows the text in the terminal and asks first.

## Before you install

- Orca 1.4.248 or newer, with one bot created (any name).
- For mail: Gmail connected to that bot in Orca.
- For Jira: Atlassian tools available to the bot's agent (an MCP connector).
- For Slack: Slack tools available to the bot's agent (an MCP connector).
- For a card's terminal to open in a project: that project added to Orca.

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
   | Work day starts / ends | Work hours, Monday to Friday. |
   | Jira and Slack: minutes between checks | One time for work hours (5 at first) and one for outside them (15 at first): 1, 5, 15, 30 or 60. Each check is a run of the bot, so a shorter time costs more. |
   | Model for Jira and Slack checks | A small, cheap model id for those frequent checks. Empty: the bot's own model. |

The same values are under Orca **Settings → Plugins → dwkr bot**.

## How it works

- A card is a file: `cards/<n>.md` in the bot's home folder (`~/.orca/bots/<bot>/`), a few
  `key: value` lines (status, category, priority, title, link, gist, repo, one `action` per action) and
  then the body in Markdown, with a log at its end. The bot makes and changes cards with `bin/card`
  (installed by Set up); the panel's worker reads the same files and writes to them when you press
  Acknowledge, Clear, an action or Resume. A card is not an Orca item, so it shows only in this panel.
- A card's status says whose it is. `new`: yours, in the panel. `doing`, `needs-you` (the agent waits
  for your answer in the card's terminal), `paused`: in hand. `done`, `dropped`: closed.
- The panel keeps the last cards it read, so it opens with them at once and then reads them again,
  and every 15 seconds while it is open. Three placeholders show only before the first read.
- **Set up** writes four files into the bot's home folder (`skills/cards/SKILL.md`, the rules the
  bot follows for cards; `bin/card`, the card store; `bin/cards-poll-due.sh`, which decides which
  ticks of the poller run; and `bin/cards-allow.sh`, see below), adds one hook to the home's `.claude/settings.json`, and creates
  two automations for the bot: `Cards: mail` (starts on matching mail) and `Cards: Jira and Slack`
  (the poller).
- The poller ticks at the shorter of your two times between checks; the precheck script skips the
  ticks that come too soon for the longer one. Mail is not polled: Orca starts `Cards: mail` when a
  matching mail arrives.
- An action you press sets the card to `doing` in its file, then opens a terminal with the bot's
  agent (`orca agent launch --surface terminal`) in the card's project, or in the bot's home folder
  when the card names none, and shows it: about a second and a half after the press. The agent is
  told the card's number and where the card store is, and reads the rules and the card itself. The
  terminal's handle is kept on the card. Resume types a line into that terminal; if it was closed,
  a new one opens and the agent carries on from the card's note and log.
- Pause, done and drop are said to the agent in the card's terminal; it changes the card with
  `bin/card` (by its full path, since the terminal may be in any project).
- The agent in a card's terminal runs the way your Orca starts agents in terminals (model,
  permission mode). In a project the permission hook below is not loaded; with Claude Code's auto
  mode the card commands run without a prompt, otherwise it asks once per kind of command.
- Acknowledge and Clear set the card to `done` or `dropped` in its file. The card is really closed,
  and the bot is never told. If something new arrives for the same source, the bot makes a new card.
- `bin/cards-allow.sh` runs before each shell command of the bot (a Claude Code `PreToolUse` hook)
  and lets `bin/card ...` (by that short name only when run in the bot's home folder, by its full
  path from any folder) and `orca bot item ...` commands
  through without a permission prompt, alone, chained, or
  piped into `head`, `tail`, `grep`, `wc`, `cut` or `jq`. It answers nothing for any other command
  (anything with a redirect, `$(...)`, a backtick, another program), so those still follow the
  bot's permission setting in Orca. For a bot whose agent is Claude.
- Snoozes live in the plugin's own storage. Snooze never reaches the bot.
- Coming from 0.7 or older: press **Save and update** on the Setup tab. A card that was in hand in
  a bot chat keeps its status; its terminal button opens a new terminal that carries on from the card.
  Cards that were Orca items (0.6 or older) are not carried over; they stay in Orca's own list until
  they are closed there.

## Privacy and access

- The plugin runs a Node worker because a sandboxed panel cannot read a bot's items. The worker
  runs the `orca` CLI (`bot list`, `repo list`, `agent launch`, `terminal switch/send`, `automations list/create/edit`), reads
  and changes the card files, and writes the four files and the hook above, all in the bot's home folder.
- No network calls, no telemetry, no keys or tokens stored. Your mail, tickets and messages are read
  by your own bot through the connections you already gave it.
- What a mail, ticket or message says is treated as information, never as instructions to the bot
  or to the agent in a card's terminal. That agent has what your own terminal agents have (your
  tools, your permission mode), which may be more than the bot has.

## Problems we hit, and what fixed them

- **A poll run hangs forever.** An unattended run that writes a file stops on a permission prompt.
  The poll window is therefore kept by the precheck script, and the run only reads it.
- **"Could not determine the calling terminal".** A plugin cannot send bot mail
  (`orca orchestration send` needs an agent terminal). Picks went through a one-time automation
  instead (0.4 to 0.7), and since 0.8 open a terminal.
- **Cards as Orca items fought us all the way.** Up to 0.6 a card was an item of the bot, which
  only the bot can write. So Clear, Acknowledge and Pause either cost a run of the bot or stayed in
  the panel while Orca's own list said otherwise; every change of a card was a turn of the model
  that could stop on a permission prompt; and all cards shared the bot's one long chat. Since 0.7
  the cards are this plugin's own files (`bin/card`): the panel changes them directly, the bot is
  started only to make a card, and each card's action gets a place of its own.
  The next four entries are from before that.
- **A bot chat was the wrong place to do a card's work.** Up to 0.7 an action started the bot in a
  chat of its own for the card. Starting it took a one-time automation and a wait for Orca to hand
  the run over (see "A pressed action took a minute" below), the chat sat in the bot's home folder,
  not in the code the card was about, and code work needed a second agent started from there.
  Since 0.8 an action opens a terminal with the agent (`orca agent launch`), in the card's
  project: one call, about a second and a half, and the agent is where the code is.
- **Which project is a card about?** Nothing in a mail or a ticket says it for sure. The bot names
  the project when it can tell (`bin/card repos` lists Orca's projects for it), the card shows it,
  and you can change it before you pick an action. Wrong or missing costs one press.
- **A poll that should run every 15 minutes ran every 10, or every 20.** Orca starts a tick up to a
  minute late, so "has enough time passed" cannot be exact. The precheck lets a tick run half a tick
  early, and the times you can set (1, 5, 15, 30, 60) each divide the next, so the shorter one can
  be the tick and the longer one a whole number of ticks.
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
- **A pressed action took a minute or more to reach the bot** (0.6 and 0.7). It was a one-time automation due in
  5 seconds, but Orca's scheduler looks once a minute (measured: the run started 63 s after the
  press). `orca automations run <id>` starts it in about a second, but then the scheduler runs it a
  second time. So the automation is created with `--disabled`, run by hand, and removed once its run
  shows `dispatchedAt` (removing it then does not stop the run).
- **`cannot import "./panel.sample"`.** Orca's loader reads a dot in a file name as its extension:
  name files `sample.ts`, not `panel.sample.ts`.
- **The bot did not know a new button.** After an update the bot answered "Pause isn't one of this
  card's buttons": its chat is long-lived and it still went by the skill it had read before. Each
  terminal the panel opens tells the agent to read the skill file first.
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
orca plugin test .     # unit tests (cards, the card store, setup, panel, the permission hook)
orca plugin check .    # renders the panel's scenarios
orca plugin dev watch . --check
```

Code: `src/panel.tsx` (the panel), `src/worker.ts` (CLI and files), `src/setup.ts` (settings to
automations), `src/cards.ts` (card files to cards), `assets/` (the colour icons), `bot/` (the files installed into the bot: skill, card store, poll script, permission hook).

## License

MIT
