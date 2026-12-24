import { describe, expect, it } from 'vitest'
import type { AddonManifest } from '@/api/types'
import { readExport } from './stremio-export'
import { nextPart } from './send-import'

const manifest = (id: string, extra: AddonManifest = {}): AddonManifest => ({ id, name: `Addon ${id}`, resources: ['stream'], types: ['movie', 'series'], ...extra })
const addon = (host: string, extra?: AddonManifest) => ({ transportUrl: `https://${host}.example.test/manifest.json`, manifest: manifest(host, extra), flags: {} })
const at = (day: number) => `2025-01-${String(day).padStart(2, '0')}T10:00:00.000Z`
const row = (id: string, value: object = {}, state: object = {}) => ({ _id: id, name: `Title ${id}`, type: 'movie', removed: false, temp: false, _ctime: at(1), _mtime: at(2), state: { timeOffset: 0, duration: 0, timesWatched: 0, flaggedWatched: 0, ...state }, ...value })
const read = (file: unknown, installed: { source_url: string; manifest: AddonManifest }[] = []) => readExport(typeof file === 'string' ? file : JSON.stringify(file), installed)
const library = (...items: unknown[]) => read({ library: items })!

describe('addons in an export', () => {
  const three = [addon('one'), addon('two'), addon('three')]
  it.each([['a list', three], ['wrapped with a date', { addons: three, lastModified: at(1) }], ['by key', { a: three[0], b: three[1], c: three[2] }], ['wrapped by key', { addons: { 0: three[0], 1: three[1], 2: three[2] } }]])('are read from %s, in order', (_, addons) => {
    expect(read({ addons })!.addons.map(item => item.name)).toEqual(['Addon one', 'Addon two', 'Addon three'])
  })
  it('leaves out what Wadi cannot reach, and marks what is there', () => {
    const links = ['http://127.0.0.1:11470/local-addon/manifest.json', 'http://localhost:7000/manifest.json', 'http://192.168.1.4/manifest.json', 'http://[::1]/manifest.json', 'https://opensubtitles.strem.io/stremio/v1', 'javascript:alert(1)', 'data:text/html,hi', 'https://user:pass@one.example.test/manifest.json', '', 'nonsense']
    const { addons } = read({ addons: [...links.map(transportUrl => ({ transportUrl, manifest: manifest('x') })), {}, null, 7, { transportUrl: 5 }, three[0], three[0], { ...three[1], transportUrl: 'stremio://two.example.test/manifest.json' }, addon('three/KEY')] }, [{ source_url: 'http://ONE.example.test/', manifest: {} }, { source_url: 'https://mirror.example.test/manifest.json', manifest: manifest('two') }, { source_url: 'https://three.example.test/OTHER/manifest.json', manifest: manifest('three/KEY') }])!
    expect(addons.map(item => [item.url, item.installed])).toEqual([['https://one.example.test/manifest.json', true], ['stremio://two.example.test/manifest.json', true], ['https://three/KEY.example.test/manifest.json', false]])
  })
  it('names one without a manifest after its host, never its link', () => {
    expect(read({ addons: [{ transportUrl: 'https://four.example.test/PRIVATE-KEY/manifest.json', manifest: 'gone' }] })!.addons[0].name).toBe('four.example.test')
  })
})

describe('titles in an export', () => {
  it('takes what is in the library, newest first, with its own dates', () => {
    const wrapped = { _id: 'tt2', _mtime: at(9), user_id: 'someone', d: row('tt2', { type: 'series', _ctime: at(5), year: 2019, poster: 'http://art.example.test/2.jpg' }) }
    expect(library(row('tt1'), wrapped, row('tt3', { removed: true }), row('tt4', { temp: true }), row('tt5', { removed: true, temp: true })).library).toEqual([
      { type: 'series', id: 'tt2', name: 'Title tt2', poster: 'https://art.example.test/2.jpg', year: '2019', at: at(5) }, { type: 'movie', id: 'tt1', name: 'Title tt1', poster: undefined, year: undefined, at: at(1) }])
    expect(read({ library: { a: row('tt1'), b: row('tt2') } })!.library).toHaveLength(2)
  })
  it('keeps the latest copy of a repeated title, and skips rows that are only an id', () => {
    const { library: saved } = library(row('tt1', { name: 'Older' }), row('tt1', { name: 'Latest', _mtime: at(8) }), row('tt1', { name: 'Older' }), { _id: 'tt7' }, { _id: 'tt8', d: {} }, null, 'tt9', [], {})
    expect(saved.map(item => item.name)).toEqual(['Latest'])
  })
  it('keeps only what an addon can open', () => {
    const items = [row('kitsu:1', { type: 'series' }), row('tmdb:2'), row('tt3', { type: 'other' }), row('yt_id:4', { type: 'channel' }), row('news:5', { type: 'tv' }), row('tt6')]
    expect(library(...items).library.map(item => item.id)).toEqual(['tt6'])
    const kitsu = addon('kitsu', { resources: [{ name: 'meta', types: ['series'], idPrefixes: ['kitsu:'] }] }), news = manifest('news', { resources: ['meta'], types: ['tv'] })
    expect(read({ library: items, addons: [kitsu] }, [{ source_url: 'https://news.example.test/manifest.json', manifest: news }])!.library.map(item => item.id)).toEqual(['kitsu:1', 'news:5', 'tt6'])
  })
  it('reads films, places and shows', () => {
    const { history } = library(
      row('tt1', {}, { timesWatched: 2, lastWatched: at(20) }), row('tt2', {}, { flaggedWatched: 1, lastWatched: at(19) }), row('tt3', { removed: true, temp: true }, { timeOffset: 1_800_400, duration: 6_000_000, lastWatched: at(18) }),
      row('tt4', { type: 'series' }, { video_id: 'tt4:1:5', timeOffset: 60_000, duration: 1_500_000, timesWatched: 4, watched: 'tt4:1:4:4:abc', lastWatched: at(17) }),
      row('tt5', { type: 'series' }, { video_id: 'tt5:1:2', timeOffset: 1, duration: 1_500_000, timesWatched: 1, watched: 'undefined:1:abc', lastWatched: at(16) }),
      row('tt6', { type: 'series' }, { timesWatched: 3, lastWatched: at(15) }), row('tt7'), row('tt8', { removed: true }, { timeOffset: 5000, lastWatched: at(14) }), row('tt9', { type: 'tv' }, { timeOffset: 5000 }))
    expect(history.map(item => JSON.parse(JSON.stringify(item)))).toEqual([
      { type: 'movie', id: 'tt1', at: at(20), position: 0, watched: true, hidden: false }, { type: 'movie', id: 'tt2', at: at(19), position: 0, watched: true, hidden: false },
      { type: 'movie', id: 'tt3', at: at(18), position: 1800, duration: 6000, watched: false, hidden: false },
      { type: 'series', id: 'tt4', at: at(17), video: 'tt4:1:5', position: 60, duration: 1500, watched: false, seen: 'tt4:1:4:4:abc', hidden: false },
      { type: 'series', id: 'tt5', at: at(16), video: 'tt5:1:2', position: 1, watched: false, hidden: false },
      { type: 'movie', id: 'tt8', at: at(14), position: 5, watched: false, hidden: true }])
  })
  it('leaves only the latest places in Continue Watching', () => {
    const { history } = library(...Array.from({ length: 60 }, (_, index) => row(`tt${index}`, { _mtime: new Date(Date.UTC(2024, 0, index + 1)).toISOString() }, { timeOffset: 90_000, duration: 900_000 })))
    expect(history).toHaveLength(60)
    expect(history.filter(item => !item.hidden).map(item => item.id)).toEqual(Array.from({ length: 20 }, (_, index) => `tt${59 - index}`))
  })
  it('makes do with odd dates and numbers', () => {
    const odd = library(row('tt1', { _ctime: '', _mtime: null }, { timeOffset: 'x', duration: -5, timesWatched: '1', lastWatched: '0001-01-01T00:00:00Z' }), row('tt2', { _ctime: '2999-01-01T00:00:00Z', state: null }), row('tt3', { state: [] }), row('tt4', { type: 'series' }, { video_id: {}, watched: 5, timeOffset: 1e20 }))
    expect(odd.history).toEqual([expect.objectContaining({ id: 'tt1', at: '1970-01-01T00:00:00.000Z', position: 0, duration: undefined, watched: true })])
    expect(odd.library[0].id).toBe('tt2'); expect(odd.library[0].at <= new Date().toISOString()).toBe(true)
  })
})

describe('any other file', () => {
  it.each(['', 'null', '[]', '7', '"library"', '{}', '{"items":[]}', '{"__proto__":{"library":[]}}', '<html>', '{"library":[', '\0\x01'])('%j is no export', text => expect(read(text)).toBeNull())
  it.each([{ library: null }, { library: 'x', addons: 3 }, { addons: [], library: [] }, { library: { library: {} } }])('%j has nothing in it', file => expect(read(file)).toEqual({ addons: [], library: [], history: [] }))
  it('does not trust what is inside', () => {
    const hostile = `{"library":[{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"_id":"tt1","type":"movie","name":"<img src=x onerror=alert(1)>\\u0000\\ud800","poster":"javascript:alert(1)","state":{"__proto__":{"timesWatched":9}}},{"_id":"__proto__","type":"movie","name":"x"},{"_id":"tt2\\u0000","type":"movie","name":"x"}],"addons":{"__proto__":{"transportUrl":"javascript:alert(1)"}}}`
    const found = read(hostile)!
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
    expect(found.library).toEqual([{ type: 'movie', id: 'tt1', name: '<img src=x onerror=alert(1)> \ufffd', poster: undefined, year: undefined, at: '1970-01-01T00:00:00.000Z' }])
    expect(found.history).toEqual([]); expect(found.addons).toEqual([])
  })
  it('goes on past what cannot be a number, a list or an id', () => {
    const deep = `${'['.repeat(100_000)}${']'.repeat(100_000)}`
    const found = read(`{"library":[{"_id":"tt1","type":"series","name":"x","state":{"video_id":"tt1:1:1","timeOffset":{"valueOf":1,"toString":1},"watched":${deep}}},{"_id":"tt2","type":"movie","name":"y","state":{"timeOffset":${deep}}},{"_id":"x${'漢'.repeat(400)}","type":"movie","name":"z"}],"addons":[{"transportUrl":"https://one.example.test/a\\u0000b/manifest.json"}]}`)!
    expect(found.library.map(item => item.id)).toEqual(['tt1', 'tt2']); expect(found.history).toEqual([])
    expect(found.addons[0].url).not.toMatch(/\p{Cc}/u)
  })
  it('is through a file made to be slow in no time', () => {
    const wide = { transportUrl: 'https://wide.example.test/manifest.json', manifest: { resources: Array.from({ length: 20_000 }, () => ({ name: 'meta', types: ['movie'], idPrefixes: ['no'] })) } }
    const began = performance.now()
    expect(read({ addons: [wide, ...Array.from({ length: 20_000 }, () => ({ transportUrl: wide.transportUrl }))], library: Array.from({ length: 60_000 }, (_, index) => row(`x${index}`)) })!.addons).toHaveLength(1)
    expect(performance.now() - began).toBeLessThan(5000)
  })
  it('leaves the account itself behind', () => {
    const found = read({ _id: 'account-id', email: 'maya@example.test', authKey: 'PRIVATE', gdpr_consent: {}, addons: [addon('one')], library: [{ ...row('tt1'), user_id: 'account-id', d: row('tt1', { email: 'maya@example.test' }, { timesWatched: 1 }) }] })
    expect(JSON.stringify(found)).not.toMatch(/maya|PRIVATE|account-id/)
  })
})

describe('parts', () => {
  it('stay within a number, a weight and a count of slow ones', () => {
    const size = (items: unknown[], ...rest: [number, { is: (item: unknown) => boolean; max: number }?]) => { const lengths = []; for (let from = 0; from < items.length;) { const part = nextPart(items, from, ...rest); lengths.push(part.length); from += part.length } return lengths }
    expect(size(Array(12).fill(1), 5)).toEqual([5, 5, 2])
    expect(size(Array(5).fill('x'.repeat(100_000)), 500)).toEqual([2, 2, 1])
    expect(size(['x'.repeat(400_000), 'y'], 500)).toEqual([1, 1])
    expect(size([1, 0, 1, 0, 1, 1], 500, { is: item => item === 1, max: 2 })).toEqual([4, 2])
  })
})
