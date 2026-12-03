// The bot's permission hook (bot/cards-allow.sh): what it lets run without a prompt, and what it leaves alone.
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'

const SCRIPT = fileURLToPath(new URL('../bot/cards-allow.sh', import.meta.url))
/** How Orca tells a bot to spell its CLI. */
const ORCA = '"$' + '{ORCA_CLI_COMMAND:-orca}"'
/** The hook's answer for one shell command, given to it the way Claude Code does. */
const allows = (command: string) =>
  execFileSync('sh', [SCRIPT], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command, description: 'Show "card" 5' } }),
    encoding: 'utf8'
  }).includes('"permissionDecision":"allow"')

test('lets the bot change its cards without a prompt, and nothing else', () => {
  // ponytail: the hook is a shell script; on Windows it needs the sh that Claude Code itself needs.
  if (process.platform === 'win32') return
  for (const command of [
    `${ORCA} bot item show 5 | head -3; ${ORCA} bot item show 5 | grep -A8 "Which action"`,
    `orca bot item set 5 --expected-version 9 --status needs-you --comment "Don't; wait" --ask "Which action should I take?" --option "Reply in the thread | Slack" --recommended 1 2>&1`,
    `${ORCA} bot item add --title "Info: x" --description "**Priority:** Low — fyi\n\nFrom mail (a > b)" --link https://x.y/z && orca bot item done 4 --note 'costs $5'`,
    `orca bot item cancel 5 --reason "Cleared by owner" 2>/dev/null || orca bot item list --all | jq -r '.x' | wc -l`
  ]) {
    assert.ok(allows(command), command)
  }
  for (const command of [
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
