// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { existsSync } from 'node:fs'
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { SAMPLE, STATUS } from './sample'

test('picks, snoozes and clears cards, and sends the bot one message', async () => {
  const sentPicks: unknown[] = []
  // Stands in for src/worker.ts: what each plugin.request answers.
  const host = mockHost({
    requests: {
      'cards.list': () => ({ bot: 'ranger', cards: SAMPLE }),
      'cards.send': ({ picks }) => {
        sentPicks.push(...picks)
        return { sent: picks.length }
      },
      'setup.status': () => STATUS,
      'setup.apply': () => STATUS
    }
  })
  const view = await mount(panel, { host })
  assert.ok(view.find({ text: 'To triage (1)' }))
  assert.ok(view.find({ text: 'In hand (1)' }))
  assert.equal(view.find({ text: 'Reject' }), null)
  // A wrong icon path only shows a placeholder, so check each one is a file.
  const icons = view.findAll({ type: 'Image' }).map((image) => String(image.props.src))
  assert.equal(icons.length, 7)
  // Highest priority first, and a card's link opens from its icon button.
  assert.ok(view.findAll({ type: 'Image' }).some((image) => image.props.alt === 'High priority'))
  await view.press({ testId: 'open-7' })
  assert.deepEqual(host.callsOf('shell.openExternal'), [{ url: 'https://example.atlassian.net/browse/CO-1' }])
  for (const src of icons) assert.ok(existsSync(new URL(`../${src}`, import.meta.url)), src)

  // Snooze hides the card here and tells the bot nothing.
  await view.press({ testId: 'snooze-7' })
  await view.press({ testId: 'snooze-7-3600000' })
  assert.equal(view.find({ testId: 'clear-7' }), null)
  assert.ok(view.find({ text: '1 snoozed' }))
  await view.press({ text: 'Wake all' })
  assert.ok(view.find({ testId: 'clear-7' }))

  // Clear hides the card at once and can be undone.
  await view.press({ testId: 'clear-9' })
  assert.equal(view.find({ testId: 'clear-9' }), null)
  await view.press({ text: 'Undo' })
  assert.ok(view.find({ testId: 'clear-9' }))
  await view.press({ testId: 'clear-9' })

  await view.press({ testId: 'suggested' })
  await view.press({ testId: 'pick-7-Nothing for now' })
  await view.press({ text: 'Send 2 to ranger' })
  assert.deepEqual(sentPicks, [
    { n: 3, label: 'Actionable' },
    { n: 7, label: 'Nothing for now' },
    { n: 9, label: 'Clear' }
  ])
  assert.ok(view.find({ text: 'Sent: Actionable' }))
  assert.equal(view.find({ testId: 'pick-3-Informational' }), null)
  assert.equal(view.find({ testId: 'clear-9' }), null)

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
  const persisted = { plugin: { ...first.persisted.plugin } }
  await first.unmount()
  down = true
  const view = await mount(panel, { host, persisted })
  assert.ok(view.find({ text: /worker is down/ }))
  assert.ok(view.find({ testId: 'clear-7' }))
  await view.unmount()
})
