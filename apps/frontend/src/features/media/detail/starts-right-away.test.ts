import { describe, expect, it } from 'vitest'
import { saysHowItStarts, startState } from './starts-right-away'

describe('which sources start right away', () => {
  it.each([
    ['[RD+] Example\n4K'], ['[TB+] Example'], ['[AD+]'], ['[DL+]'], ['[RD⚡] Example 1080p'], ['🧲 RD ⚡️ Example'], ['⚡ [PM] Example'], ['⚡️ Instant'], ['Example (Instant RD)'],
    ['Example (Your Media)'], ['🚀 ORION'], ['🎫 Example'], ['Cached 1080p'],
  ])('ready: %s', name => expect(startState({ name }, '⚡')).toBe('ready'))
  it.each([
    ['[RD download] Example\n4K'], ['[TB download]'], ['[PM⬇️] Example 1080p'], ['🧲 RD ⏳ Example'], ['⏳ [RD] Example'], ['⬇️ 35%'], ['❌ Not Ready'], ['🎟️ Example'], ['Uncached 1080p'], ['not cached yet'],
  ])('has to download first: %s', name => expect(startState({ name }, '⚡')).toBe('download'))
  it.each([['[RD] Example'], ['1080p WEB-DL'], ['☁️ Example'], ['⏳ 45 min'], ['Download it here'], ['']])('does not say: %s', name => expect(startState({ name }, '⚡')).toBe('unknown'))

  it('reads the description, and lets the name decide when they differ', () => {
    expect(startState({ name: 'Example', description: '⚡ Ready' }, '⚡')).toBe('ready')
    expect(startState({ name: '[RD download]', description: 'Usually cached' }, '⚡')).toBe('download')
    // An arrow in a description sits beside a speed or a size.
    expect(startState({ name: 'Example', description: '⬇️ 12 MB/s' }, '⚡')).toBe('unknown')
  })
  it('never reads the file name, which is not the addon speaking', () => {
    expect(startState({ behaviorHints: { filename: 'Cached.Secrets.2024.1080p.mkv' } }, '⚡')).toBe('unknown')
  })
  it('works itself out for a blank or default marker, with or without the emoji variation', () => {
    for (const marker of ['', ' ', '⚡', '⚡️']) expect(startState({ name: '[RD+]' }, marker)).toBe('ready')
  })
  it('puts a typed marker before anything it finds', () => {
    expect(startState({ name: '[RD download] INSTANT' }, 'instant')).toBe('ready')
    expect(startState({ name: '[RD+]' }, 'instant')).toBe('unknown')
    expect(startState({ name: '[RD download]' }, 'instant')).toBe('download')
    expect(startState({ name: 'instantly' }, 'instant')).toBe('unknown')
  })
  it('tells an addon that says nothing from one that says something unclear', () => {
    expect(saysHowItStarts({ name: '1080p' })).toBe(false)
    expect(saysHowItStarts({ name: '[RD] 1080p' })).toBe(true)
  })
})
