import { assert, test } from 'orca/testing'
import { mailEvents, mailPrompt, pollPrompt, pollTrigger, readSettings, withAllowHook } from './setup'

test('keeps well-formed settings and reports the rest', () => {
  const { settings, problems } = readSettings({
    bot: 'ranger',
    mailFrom: 'vendor.com, bad domain!, alerts.example.org',
    mailSubject: 'ur"gent',
    jiraSite: 'https://acme.atlassian.net/jira/',
    slackUserId: 'not-an-id',
    workStart: 20,
    workEnd: 8,
    pollMinutes: 7,
    pollMinutesOff: 30,
    pollModel: 'small model!'
  })
  assert.deepEqual(settings.mailFrom, ['vendor.com', 'alerts.example.org'])
  assert.equal(settings.mailSubject, 'urgent')
  assert.equal(settings.jiraSite, 'acme.atlassian.net')
  assert.equal(settings.slackUserId, '')
  assert.deepEqual([settings.workStart, settings.workEnd], [9, 19])
  assert.equal(settings.pollModel, '')
  // A time between checks the schedule cannot keep falls back; the tick is the shorter of the two.
  assert.deepEqual([settings.pollEvery, settings.pollEveryOff, pollTrigger(settings)], [5, 30, '*/5 * * * *'])
  assert.equal(pollTrigger({ ...settings, pollEvery: 60, pollEveryOff: 60 }), '0 * * * *')
  assert.deepEqual([readSettings({}).settings.pollEvery, readSettings({}).settings.pollEveryOff], [5, 15])
  assert.equal(problems.length, 6)
  assert.deepEqual(mailEvents(settings), [
    'gmail.new_email from=vendor.com,alerts.example.org',
    'gmail.new_email subject="urgent"'
  ])
  assert.ok(mailPrompt(settings).includes('from vendor.com or alerts.example.org'))
})

test('builds the poll prompt only for the sources that are set', () => {
  const off = readSettings({}).settings
  assert.equal(pollPrompt(off), null)
  assert.deepEqual(mailEvents({ ...off, mailSubject: '' }), [])
  const jiraOnly = pollPrompt({ ...off, jiraSite: 'acme.atlassian.net' }) ?? ''
  assert.ok(jiraOnly.includes('https://acme.atlassian.net/browse/<KEY>') && jiraOnly.startsWith('Check Jira for') && !jiraOnly.includes('<@'))
  const both = pollPrompt({ ...off, jiraSite: 'acme.atlassian.net', slackUserId: 'U012ABCDEF' }) ?? ''
  assert.ok(both.includes('<@U012ABCDEF>') && both.includes('5. For each ticket'))
})

test('adds the permission hook once and keeps the other settings', () => {
  const mine = { model: 'x', hooks: { Stop: [1], PreToolUse: [{ matcher: 'Write', hooks: [{ type: 'command', command: 'lint' }] }] } }
  const once = withAllowHook(mine, '/old home/bin/cards-allow.sh')
  const twice = withAllowHook(once, '/home/bin/cards-allow.sh')
  assert.deepEqual(twice, {
    model: 'x',
    hooks: {
      Stop: [1],
      PreToolUse: [
        { matcher: 'Write', hooks: [{ type: 'command', command: 'lint' }] },
        { matcher: 'Bash', hooks: [{ type: 'command', command: 'sh "/home/bin/cards-allow.sh"' }] }
      ]
    }
  })
  assert.equal(withAllowHook({}, '/h/bin/cards-allow.sh').hooks.PreToolUse.length, 1)
})
