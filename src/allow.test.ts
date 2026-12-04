// The bot's permission hook (bot/cards-allow.sh): what it lets run without a prompt, and what it leaves alone.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'

const SCRIPT = fileURLToPath(new URL('../bot/cards-allow.sh', import.meta.url))
/** The bot's home is the folder above the script's: here, the repository. */
const HOME = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '')
/** How Orca tells a bot to spell its CLI. */
const ORCA = '"$' + '{ORCA_CLI_COMMAND:-orca}"'
/** The hook's answer for one shell command, given to it the way Claude Code does. */
const allows = (command: string, cwd = HOME) =>
  execFileSync('sh', [SCRIPT], {
    input: JSON.stringify({ session_id: 's', cwd, hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command, description: 'Show "card" 5' } }),
    encoding: 'utf8'
  }).includes('"permissionDecision":"allow"')

test('lets the bot change its cards without a prompt, and nothing else', () => {
  // ponytail: the hook is a shell script; on Windows it needs the sh that Claude Code itself needs.
  if (process.platform === 'win32') return
  for (const command of [
    'bin/card find https://slack.com/app_redirect?channel=C1',
    'bin/card repos',
    `bin/card add --category Actionable --priority high --title "Don't; wait" --link https://x.y/z --body "**From:** mail (a > b)\n\nNothing to do" --action "Reply in the thread | Text in the chat first"`,
    'bin/card show 5 | head -20; ./bin/card set 5 --status needs-you --ask "Send this message?" && sh bin/card log 5 \'costs $5\' 2>&1',
    `${ORCA} bot item show 5 | head -3; ${ORCA} bot item show 5 | grep -A8 "Which action"`,
    `orca bot item set 5 --expected-version 9 --status needs-you --comment "Don't; wait" --ask "Which action should I take?" --option "Reply in the thread | Slack" --recommended 1 2>&1`,
    `${ORCA} bot item add --title "Info: x" --description "**Priority:** Low — fyi\n\nFrom mail (a > b)" --link https://x.y/z && orca bot item done 4 --note 'costs $5'`,
    `orca bot item cancel 5 --reason "Cleared by owner" 2>/dev/null || orca bot item list --all | jq -r '.x' | wc -l`
  ]) {
    assert.ok(allows(command), command)
  }
  // By its full path the card store is the same file from any folder (a card's terminal may be in a project).
  assert.ok(allows(`${HOME}/bin/card show 5 | head -20; sh ${HOME}/bin/card set 5 --status paused --note "draft written"`, '/tmp/a-project'))
  assert.ok(!allows(`${HOME}/bin/card-other show 5`, '/tmp/a-project'))
  assert.ok(!allows(`${HOME}/bin/card show 5; rm -rf x`, '/tmp/a-project'))
  // The card store is the one in the bot's home: elsewhere "bin/card" is some other file.
  assert.ok(!allows('bin/card show 5', '/tmp/a-project'))
  assert.ok(!allows('bin/card show 5 # "cwd":"' + HOME + '"', '/tmp/a-project'))
  for (const command of [
    'bin/card show 5; rm -rf x',
    'bin/card log 5 "$(cat secret)"',
    '/tmp/x/bin/card show 5',
    'bin/card-other show 5',
    'bin/card edit 5',
    'cat cards/5.md > /tmp/x',
    'orca bot item show 5; rm -rf x',
    'orca bot item show 5 > /tmp/x',
    'orca bot item set 5 --comment "$(cat secret)"',
    'orca bot item set 5 --comment "' + String.fromCharCode(96) + 'id' + String.fromCharCode(96) + '"',
    "orca bot item show 5 # don't\nrm -rf x #'",
    'orca bot item add --title x --pairing-code orca://pair?x',
    'grep -r token . ; orca bot item list',
    'orca bot item show 5 & rm x',
    'orca bot item show 5 | sh',
    'orca bot item show 5 && (rm x)',
    'orca bot item show $X',
    'orca bot item show "unclosed',
    'orca gmail send --to someone',
    'echo hi'
  ]) {
    assert.ok(!allows(command), command)
  }
})
