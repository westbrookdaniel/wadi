import { expect, it } from 'vitest'

import { openHistory } from './back'

it('counts from an entry that an older version of Wadi, or Next, left without a place', () => {
  window.history.replaceState({ url: '/[[...path]]', as: '/', options: {}, __N: true, key: 'abc' }, '')
  const history = openHistory()!
  history.push('/home'); history.flush()
  expect(window.history.state).toMatchObject({ __TSR_index: 1, trail: ['/?'] })
  history.destroy()
})
