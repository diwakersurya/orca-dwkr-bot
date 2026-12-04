import { assert, test } from 'orca/testing'
import { actPrompt, byPriority, changed, resumeLine, toCard } from './cards'

const FILE = `---
status: new
category: Actionable
priority: high
title: Review: the pull request
link: https://example.atlassian.net/browse/FE-1
gist: A review was promised
action: Agent reviews it | Notes in the chat
action: Reply in the thread
created: 2026-12-03T10:00:00Z
---
**From:** Jira
---
after a rule
`

test('reads a card file, and its group from its status', () => {
  const card = toCard(7, FILE)!
  assert.deepEqual(
    [card.n, card.group, card.category, card.priority, card.source, card.title, card.gist],
    [7, 'decide', 'Actionable', 'high', 'Jira', 'Review: the pull request', 'A review was promised']
  )
  assert.deepEqual(card.replies, [{ label: 'Agent reviews it', detail: 'Notes in the chat', recommended: true }, { label: 'Reply in the thread', recommended: false }])
  assert.equal(card.description, '**From:** Jira\n---\nafter a rule')
  // A note is acknowledged, never answered: its category decides.
  assert.equal(toCard(1, FILE.replace('Actionable', 'Info'))!.group, 'info')
  // In hand: what the agent asks shows only while it waits, its note only while paused.
  const asked = toCard(7, changed(FILE, { status: 'needs-you', ask: 'Send this\nmessage?', note: 'old', terminal: 'term_1', repo: 'web-app' }))!
  assert.deepEqual([asked.group, asked.needsYou, asked.ask, asked.note, asked.terminal, asked.repo], ['doing', true, 'Send this message?', '', 'term_1', 'web-app'])
  assert.deepEqual([card.terminal, card.repo], ['', ''])
  const parked = toCard(7, changed(FILE, { status: 'paused', note: 'Draft written, not sent' }))!
  assert.deepEqual([parked.group, parked.note, parked.ask], ['paused', 'Draft written, not sent', ''])
  // Closed cards, and files that are not cards, are not on the board.
  assert.equal(toCard(7, changed(FILE, { status: 'dropped' })), null)
  assert.equal(toCard(7, 'notes to self'), null)
  assert.equal(toCard(7, ''), null)
  assert.deepEqual(byPriority([toCard(1, FILE.replace('high', 'low'))!, toCard(2, FILE.replace('priority: high\n', ''))!, card]).map((one) => one.n), [7, 1, 2])
})

test('changes a card file without touching the rest of it', () => {
  const at = new Date('2026-12-03T12:00:00.500Z')
  const next = changed(FILE, { status: 'doing', picked: 'Agent reviews it', gist: '' }, 'Picked in the\nCards panel', at)
  assert.ok(next.startsWith('---\ncategory: Actionable\n'))
  assert.ok(next.includes('\nstatus: doing\npicked: Agent reviews it\nupdated: 2026-12-03T12:00:00Z\n---\n**From:** Jira\n---\nafter a rule\n- 2026-12-03T12:00:00Z Picked in the Cards panel\n'))
  assert.ok(!next.includes('gist:') && next.includes('action: Reply in the thread'))
  assert.throws(() => changed('no front matter', { status: 'new' }))
  // The agent may be in any project: the prompt names the rules and the card by their full path.
  const prompt = actPrompt(7, 'Reply "now"', '/bots/ranger')
  assert.ok(prompt.startsWith(`Card #7: your owner picked "Reply 'now'" (Cards panel in Orca).\n`) && prompt.includes('/bots/ranger/skills/cards/SKILL.md') && prompt.includes('`/bots/ranger/bin/card show 7`'))
  assert.ok(actPrompt(7, 'Resume', '/bots/ranger', true).startsWith('Card #7: your owner wants you to carry on with it (Cards panel in Orca). The terminal it was worked on in before is closed'))
  // Typed into a terminal: one line.
  assert.ok(!resumeLine(7, '/bots/ranger').includes('\n') && resumeLine(7, '/bots/ranger').includes('/bots/ranger/bin/card show 7'))
})
