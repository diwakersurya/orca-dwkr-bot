// The bot's card store (bot/card): the files it writes are the ones the panel reads.
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assert, test } from 'orca/testing'
import { toCard } from './cards'

test('the bot makes, finds, changes and closes cards', () => {
  // ponytail: a shell script; on Windows it needs the sh that Claude Code itself needs.
  if (process.platform === 'win32') return
  const home = mkdtempSync(join(tmpdir(), 'cards-'))
  try {
    mkdirSync(join(home, 'bin'))
    copyFileSync(fileURLToPath(new URL('../bot/card', import.meta.url)), join(home, 'bin', 'card'))
    const card = (...args: string[]) => execFileSync('sh', ['bin/card', ...args], { cwd: home, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
    const read = (n: number) => toCard(n, readFileSync(join(home, 'cards', `${n}.md`), 'utf8'))
    const link = 'https://slack.com/app_redirect?channel=C1'
    assert.equal(card('add', '--category', 'Actionable', '--priority', 'high', '--title', 'Review: the\npull request', '--link', link, '--gist', 'costs $5', '--repo', 'web-app', '--body', '**From:** Slack\n---\nrule', '--action', 'Agent reviews it | Notes in the chat', '--action', 'Reply in the thread'), '1')
    assert.equal(card('add', '--category', 'Info', '--priority', 'low', '--title', 'Survey'), '2')
    const made = read(1)!
    assert.deepEqual([made.group, made.priority, made.title, made.source, made.gist, made.repo, made.description], ['decide', 'high', 'Review: the pull request', 'Slack', 'costs $5', 'web-app', '**From:** Slack\n---\nrule'])
    assert.deepEqual(made.replies.map((reply) => reply.label), ['Agent reviews it', 'Reply in the thread'])
    assert.equal(read(2)!.group, 'info')
    assert.equal(card('find', link), '1 new Actionable: Review: the pull request')

    card('set', '1', '--status', 'needs-you', '--ask', 'Send this message?', '--repo', 'api')
    card('log', '1', 'draft written')
    const asked = read(1)!
    assert.deepEqual([asked.group, asked.needsYou, asked.ask, asked.repo], ['doing', true, 'Send this message?', 'api'])
    card('set', '1', '--repo', '')
    assert.equal(read(1)!.repo, '')
    assert.ok(asked.description.endsWith('draft written'))
    card('set', '1', '--status', 'paused', '--note', 'draft written, not sent')
    assert.deepEqual([read(1)!.group, read(1)!.note], ['paused', 'draft written, not sent'])

    // A closed card is off the board and no longer found for its source: the next thing there gets a new card.
    card('done', '1', 'sent')
    card('drop', '2')
    assert.equal(read(1), null)
    assert.equal(card('find', link), '')
    assert.equal(card('list'), '')
    assert.equal(card('list', '--all'), '1 done Actionable: Review: the pull request\n2 dropped Info: Survey')
    assert.equal(card('add', '--category', 'Info', '--priority', 'low', '--title', 'Next'), '3')
    for (const bad of [['set', '9', '--status', 'doing'], ['set', '3', '--status', 'done'], ['add', '--title', 'x'], ['show', '../x']]) {
      assert.throws(() => card(...bad), bad.join(' '))
    }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})
