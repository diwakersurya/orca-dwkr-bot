// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { existsSync } from 'node:fs'
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { SAMPLE, STATUS } from './sample'

test('closes cards here, and sends an action to the bot when it is pressed', async () => {
  const sentPicks: unknown[] = []
  const openedChats: unknown[] = []
  // Stands in for src/worker.ts: what each plugin.request answers.
  const host = mockHost({
    requests: {
      'cards.list': () => ({ bot: 'ranger', cards: SAMPLE }),
      'cards.send': ({ picks }) => {
        sentPicks.push(...picks)
        return { sent: picks.length }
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

  // A card handed to the bot is answered in the bot's chat: no answer buttons here, only the way there.
  assert.equal(view.find({ testId: 'pick-11-Send it' }), null)
  await view.press({ testId: 'answer-11' })
  assert.deepEqual(openedChats, ['chat-2'])
  // Pause, done and drop are said in that chat: a card in hand has no Pause and no Clear here.
  assert.equal(view.find({ testId: 'pause-11' }), null)
  assert.equal(view.find({ testId: 'clear-11' }), null)
  // A paused card shows where the bot stopped. Resume goes to the bot at once, and the card is in hand without waiting for it.
  assert.ok(view.find({ text: 'Paused: cause found, fix not written yet' }))
  await view.press({ testId: 'resume-13' })
  assert.deepEqual(sentPicks.splice(0), [{ n: 13, label: 'Resume' }])
  assert.ok(view.find({ text: 'Sent: Resume' }))
  assert.ok(view.find({ text: 'In hand (2)' }))

  // Snooze hides the card here and tells the bot nothing.
  await view.press({ testId: 'snooze-7' })
  await view.press({ testId: 'snooze-7-3600000' })
  assert.equal(view.find({ testId: 'clear-7' }), null)
  assert.ok(view.find({ text: '1 snoozed' }))
  await view.press({ text: 'Wake all' })
  assert.ok(view.find({ testId: 'clear-7' }))

  // Acknowledge closes a note here, at once, and can be undone. So does Clear on any other card.
  await view.press({ testId: 'ack-9' })
  assert.equal(view.find({ testId: 'ack-9' }), null)
  await view.press({ text: 'Undo' })
  assert.ok(view.find({ testId: 'ack-9' }))
  await view.press({ testId: 'ack-9' })
  await view.press({ testId: 'clear-3' })
  assert.equal(view.find({ testId: 'clear-3' }), null)
  assert.equal(view.find({ text: 'For your information (1)' }), null)
  assert.deepEqual(sentPicks, [])

  // Pressing an action sends it at once: there is no Send button. The cards closed here are not named: the bot never hears of them.
  assert.equal(view.find({ testId: 'send' }), null)
  await view.press({ testId: 'pick-7-Agent triages it' })
  assert.deepEqual(sentPicks, [{ n: 7, label: 'Agent triages it' }])
  assert.ok(view.find({ text: 'Sent: Agent triages it' }))
  assert.equal(view.find({ testId: 'pick-7-Comment on the ticket' }), null)
  // Sent, so the card is the bot's from now on.
  assert.ok(view.find({ text: 'In hand (3)' }))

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

test('opens with the last cards, and without the ones closed here, when the worker cannot be read', async () => {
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
  await first.press({ testId: 'ack-9' })
  // Left by 0.3.2: a Clear that was sent and never applied, and a pick the bot never took up.
  const old = { 3: { label: 'Clear', version: 2 }, 7: { label: 'Agent triages it', version: 4 } }
  const persisted = { plugin: { ...first.persisted.plugin, sent: old } }
  await first.unmount()
  down = true
  const view = await mount(panel, { host, persisted })
  assert.ok(view.find({ text: /worker is down/ }))
  assert.ok(view.find({ testId: 'clear-7' }))
  assert.equal(view.find({ testId: 'ack-9' }), null)
  assert.equal(view.find({ testId: 'clear-3' }), null)
  assert.ok(view.find({ testId: 'pick-7-Agent triages it' }))
  await view.unmount()
})
