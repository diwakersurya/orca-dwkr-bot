// `orca plugin check` renders the panel once per scenario. `requests` stands in for the worker,
// so a check never touches the bot's card files or the Orca CLI.
import { defineCheck } from 'orca/testing'
import { SAMPLE, STATUS } from './sample'

export default defineCheck({
  empty: { requests: { 'cards.list': () => ({ bot: 'ranger', cards: [] }), 'setup.status': () => STATUS } },
  board: { requests: { 'cards.list': () => ({ bot: 'ranger', cards: SAMPLE }), 'setup.status': () => STATUS } },
  notSetUp: {
    requests: {
      'cards.list': () => ({ bot: 'ranger', cards: [] }),
      'setup.status': () => ({ ...STATUS, skill: false, mail: 'none', poll: 'none' })
    }
  }
})
