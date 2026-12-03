import { assert, test } from 'orca/testing'
import { actPrompt, byPriority, changed, toCard } from './cards'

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
  // Handed to the bot: what it asks shows only while it waits, its note only while paused.
  const asked = toCard(7, changed(FILE, { status: 'needs-you', ask: 'Send this\nmessage?', note: 'old', chat: 'c1' }))!
  assert.deepEqual([asked.group, asked.needsYou, asked.ask, asked.note, asked.chat], ['doing', true, 'Send this message?', '', 'c1'])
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
  // The bot may remember older rules: the run names the file to read, and the card.
  const prompt = actPrompt(7, 'Reply "now"')
  assert.ok(prompt.startsWith(`Card #7: your owner picked "Reply 'now'" in the Cards panel.`) && prompt.includes('skills/cards/SKILL.md') && prompt.includes('bin/card show 7'))
  assert.ok(actPrompt(7, 'Resume').startsWith('Card #7: your owner pressed Resume on it'))
})
