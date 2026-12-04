// Made-up cards for the panel's check and test.
import type { Card } from './cards'
import type { SetupStatus } from './protocol'

export const SAMPLE: Card[] = [
  { n: 3, title: 'Review the pull request', category: 'Actionable', priority: 'medium', group: 'decide', source: 'Slack', link: 'https://slack.com/app_redirect?channel=C1', gist: 'A review was promised for tomorrow.', needsYou: false, terminal: '', repo: 'web-app', ask: '', note: '', replies: [{ label: 'Agent reviews the pull request', detail: 'Findings on this card', recommended: true }, { label: 'Reply in the thread', detail: 'Text on this card first' }], description: '**From:** Slack DM' },
  { n: 7, title: 'Ticket in implementation', category: 'Actionable', priority: 'high', group: 'decide', source: 'Jira', link: 'https://example.atlassian.net/browse/CO-1', gist: 'Pick what to do.', needsYou: false, terminal: '', repo: '', ask: '', note: '', replies: [{ label: 'Comment on the ticket', recommended: true }, { label: 'Agent triages it' }], description: '' },
  { n: 9, title: 'Survey closes on Friday', category: 'Info', priority: '', group: 'info', source: '', link: '', gist: 'Nothing to do.', needsYou: false, terminal: '', repo: '', ask: '', note: '', replies: [], description: '' },
  { n: 11, title: 'Reply about the release date', category: 'Actionable', priority: '', group: 'doing', source: '', link: '', gist: 'The reply is drafted.', needsYou: true, terminal: 'term_2', repo: '', ask: 'Send this Slack message?', note: '', replies: [], description: '' },
  { n: 13, title: 'Fix the flaky test', category: 'Actionable', priority: '', group: 'paused', source: '', link: '', gist: 'An agent had found the cause.', needsYou: false, terminal: 'term_3', repo: 'web-app', ask: '', note: 'Cause found, fix not written yet', replies: [], description: '' }
]

export const STATUS: SetupStatus = {
  bot: 'ranger',
  skill: true,
  mail: 'on',
  poll: 'off',
  sources: { mail: 'subject has "urgent"', jira: 'example.atlassian.net', slack: 'U012ABCDEF', hours: '9:00 to 19:00, Monday to Friday' },
  skillOld: false,
  problems: []
}

/** Orca's projects, as the worker answers them with the cards. */
export const REPOS = ['web-app', 'api']
