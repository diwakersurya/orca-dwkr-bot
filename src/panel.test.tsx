// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { existsSync } from 'node:fs'
import { assert, mockHost, mount, test } from 'orca/testing'
import type { Card } from './cards'
import * as panel from './panel'
import { SAMPLE, STATUS } from './sample'

test('closes cards here, and hands an action to the bot when it is pressed', async () => {
  let cards: Card[] = SAMPLE
  const marks: unknown[] = []
  const acts: unknown[] = []
  const openedChats: unknown[] = []
  const answer = () => ({ bot: 'ranger', cards })
  // Stands in for src/worker.ts, which changes the card's file and answers with the cards after it.
  const host = mockHost({
    requests: {
      'cards.list': answer,
      'cards.mark': ({ n, status }) => {
        marks.push({ n, status })
        cards = status === 'new' ? [...cards, SAMPLE.find((card) => card.n === n)!] : cards.filter((card) => card.n !== n)
        return answer()
      },
      'cards.act': ({ n, label }) => {
        acts.push({ n, label })
        cards = cards.map((card) => (card.n === n ? { ...card, group: 'doing', chat: 'chat-9' } : card))
        return answer()
      },
      'cards.openChat': ({ chat }) => {
        openedChats.push(chat)
        return { opened: true }
      },
      'setup.status': () => STATUS,
      'setup.apply': () => STATUS
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: 'Pick an action (2)' }))
  assert.ok(view.find({ text: 'For your information (1)' }))
  assert.ok(view.find({ text: 'In hand (1)' }))
  assert.ok(view.find({ text: 'Paused (1)' }))
  // The category is a label on the card, never something to pick.
  assert.ok(view.find({ text: 'Actionable' }))
  assert.equal(view.find({ testId: 'pick-3-Actionable' }), null)
  // A wrong icon path only shows a placeholder, so check each one is a file.
  const icons = view.findAll({ type: 'Image' }).map((image) => String(image.props.src))
  assert.equal(icons.length, 8)
  for (const src of icons) assert.ok(existsSync(new URL(`../${src}`, import.meta.url)), src)
  // Highest priority first, and a card's link opens from its icon button.
  assert.ok(view.findAll({ type: 'Image' }).some((image) => image.props.alt === 'High priority'))
  await view.press({ testId: 'open-7' })
  assert.deepEqual(host.callsOf('shell.openExternal'), [{ url: 'https://example.atlassian.net/browse/CO-1' }])

  // A card handed to the bot is answered in its own chat: here is only the way there.
  await view.press({ testId: 'answer-11' })
  assert.deepEqual(openedChats, ['chat-2'])
  // Pause, done and drop are said in that chat: a card in hand has no Pause and no Clear here.
  assert.equal(view.find({ testId: 'pause-11' }), null)
  assert.equal(view.find({ testId: 'clear-11' }), null)
  // A paused card shows where the bot stopped, and Resume starts the bot again.
  assert.ok(view.find({ text: 'Cause found, fix not written yet' }))
  await view.press({ testId: 'resume-13' })
  assert.deepEqual(acts.splice(0), [{ n: 13, label: 'Resume' }])
  assert.ok(view.find({ text: 'In hand (2)' }))

  // Snooze hides the card here and changes nothing else.
  await view.press({ testId: 'snooze-7' })
  await view.press({ testId: 'snooze-7-3600000' })
  assert.equal(view.find({ testId: 'clear-7' }), null)
  assert.ok(view.find({ text: '1 snoozed' }))
  await view.press({ text: 'Wake all' })
  assert.ok(view.find({ testId: 'clear-7' }))

  // Acknowledge closes a note, Clear any card not yet handed over: at once, in the card's file, and with an Undo. The bot is not started.
  await view.press({ testId: 'ack-9' })
  assert.equal(view.find({ testId: 'ack-9' }), null)
  await view.press({ text: 'Undo' })
  assert.ok(view.find({ testId: 'ack-9' }))
  await view.press({ testId: 'ack-9' })
  await view.press({ testId: 'clear-3' })
  assert.equal(view.find({ testId: 'clear-3' }), null)
  assert.equal(view.find({ text: 'For your information (1)' }), null)
  assert.deepEqual(marks, [{ n: 9, status: 'done' }, { n: 9, status: 'new' }, { n: 9, status: 'done' }, { n: 3, status: 'dropped' }])
  assert.deepEqual(acts, [])

  // Pressing an action hands the card over at once: there is no Send button, and only that card is named.
  assert.equal(view.find({ testId: 'send' }), null)
  await view.press({ testId: 'pick-7-Agent triages it' })
  assert.deepEqual(acts, [{ n: 7, label: 'Agent triages it' }])
  assert.ok(view.find({ text: /Sent #7 to ranger: Agent triages it/ }))
  assert.equal(view.find({ testId: 'pick-7-Comment on the ticket' }), null)
  assert.ok(view.find({ text: 'In hand (3)' }))
  assert.ok(view.find({ testId: 'chat-7' }))

  // The Setup form saves into the plugin's settings.
  await view.select({ label: 'Cards' }, 'setup')
  await view.type({ label: 'Jira site' }, 'acme.atlassian.net')
  await view.press({ text: 'Save and update' })
  assert.equal(host.data().settings.jiraSite, 'acme.atlassian.net')
  assert.equal(host.data().settings.workStart, 9)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('opens with the last cards when the worker cannot be read', async () => {
  let down = false
  const host = mockHost({
    requests: {
      'cards.list': () => {
        if (down) throw new Error('worker is down')
        return { bot: 'ranger', cards: SAMPLE }
      },
      'setup.status': () => STATUS
    }
  })
  const first = await mount(panel, { host })
  const persisted = first.persisted
  await first.unmount()
  down = true
  const view = await mount(panel, { host, persisted })
  assert.ok(view.find({ text: /worker is down/ }))
  assert.ok(view.find({ testId: 'clear-7' }))
  assert.ok(view.find({ testId: 'pick-7-Agent triages it' }))
  await view.unmount()
})
