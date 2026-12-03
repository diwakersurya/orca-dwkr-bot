import { assert, test } from 'orca/testing'
import { answerText, byPriority, sendPrompt, simplify, validPicks } from './cards'

test('maps an Orca item to a card and its group', () => {
  const triage = simplify({
    number: 3,
    version: 7,
    title: 'Actionable: review PR',
    status: 'needs_you',
    links: [{ kind: 'url', ref: 'https://example.atlassian.net/browse/FE-1' }],
    question: {
      gist: 'g',
      decisions: [{ question: 'Accept this card, and as what?', replies: [{ label: 'Actionable' }] }]
    }
  })
  assert.deepEqual(
    [triage.group, triage.category, triage.source, triage.title, triage.version],
    ['decide', 'Actionable', 'Jira', 'review PR', 7]
  )
  const info = simplify({
    number: 4,
    title: 'Info: x',
    description: '**Priority:** High — the release waits on it\n\nFrom Slack',
    status: 'needs_you',
    question: { decisions: [{ question: 'Which action should I take?' }] }
  })
  // A note is acknowledged, never answered: its category decides, not its question.
  assert.equal(info.group, 'info')
  const doing = simplify({ number: 5, title: 'No prefix: kept', status: 'in_progress' })
  assert.deepEqual([doing.group, doing.category, doing.title], ['doing', '', 'No prefix: kept'])
  // After the first question the card is the bot's: a later question is answered in its chat, not here.
  const followUp = simplify({ number: 8, title: 'Actionable: reply', status: 'needs_you', chat: { id: 'c1' }, question: { decisions: [{ question: 'Send this Slack message?', replies: [{ label: 'Send it' }] }] } })
  assert.deepEqual([followUp.group, followUp.needsYou, followUp.chat], ['doing', true, 'c1'])
  const waiting = { number: 9, title: 'Actionable: fix', status: 'waiting' }
  const parked = simplify({ ...waiting, wait: { text: 'Paused: draft written, not sent' } })
  assert.deepEqual([parked.group, parked.note], ['paused', 'Paused: draft written, not sent'])
  assert.equal(simplify({ ...waiting, wait: { text: 'CI on #12' } }).group, 'doing')
  assert.deepEqual([triage.priority, info.priority], ['', 'high'])
  assert.equal(simplify({ number: 6, description: 'From mail\npriority: low' }).priority, 'low')
  assert.deepEqual(byPriority([triage, doing, info]).map((card) => card.n), [4, 3, 5])
})

test('builds the answer line and drops malformed picks', () => {
  const picks = validPicks([
    { n: 3, label: 'Actionable' },
    { n: 5, label: 'Reject; #9 Actionable' },
    { n: 0, label: 'Reject' },
    { n: 8, label: '' },
    'junk'
  ])
  assert.equal(answerText(picks), 'Cards: #3 Actionable')
  assert.deepEqual(validPicks('nope'), [])
  // The bot may remember an older skill: the run names the file to read again and what Resume means.
  const prompt = sendPrompt([{ n: 5, label: 'Resume' }])
  assert.ok(prompt.startsWith('Cards: #5 Resume\n') && prompt.includes('skills/cards/SKILL.md') && prompt.includes('Resume = take'))
})
