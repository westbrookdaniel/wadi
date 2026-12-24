import { afterEach, expect, it, vi } from 'vitest'
import { openFile, rankAudio, readProblem, SourceProblem, type FileAudio } from './web-source'

const read = (reachable = false) => openFile('https://example.test/film.mkv?token=synthetic', { reachable, signal: new AbortController().signal, onReconnecting: () => {} })
const answer = (body: BodyInit | null, init: ResponseInit) => vi.stubGlobal('fetch', vi.fn(async () => new Response(body, init)))
afterEach(() => vi.unstubAllGlobals())

it.each([[403, 'refused the link'], [404, 'could not find the video'], [410, 'has expired']])('says why a provider answered %i, once and without the link', async (status, words) => {
  answer(null, { status })
  const error = await read().catch((problem: unknown) => problem)
  expect(error).toBeInstanceOf(SourceProblem); expect(String(error)).toContain(words); expect(String(error)).not.toContain('token')
  expect(fetch).toHaveBeenCalledOnce()
})

it('knows a web page and a file type nobody reads', async () => {
  answer('<!doctype html>', { headers: { 'Content-Type': 'text/html' } }); await expect(read()).rejects.toThrow('sent a web page')
  answer('not a video at all', { headers: { 'Content-Type': 'video/x-msvideo' } }); await expect(read()).rejects.toThrow('cannot decode this type of file')
})

it('answers that a provider keeps web pages out, and asks only once to find out', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch') }))
  await expect(read()).resolves.toBe('closed'); expect(fetch).toHaveBeenCalledOnce()
})

it('tells a lost connection from a browser that refuses the video', () => {
  for (const error of [new TypeError('Load failed'), new DOMException('', 'NetworkError'), new DOMException('', 'AbortError')]) expect(readProblem(error)).toMatchObject({ passing: true, message: 'The network connection to the provider failed.' })
  for (const name of ['NotSupportedError', 'InvalidStateError', 'EncodingError']) expect(readProblem(new DOMException('', name))).toMatchObject({ passing: false, message: 'This video could not be decoded in this browser.' })
})

it('ranks sound by choice, then language, then the file’s default, with commentary last', () => {
  const audio = (id: string, language: string, more: Partial<FileAudio> = {}) => ({ id, language, label: '', default: false, track: {}, ...more }) as FileAudio
  const audios = [audio('1', 'eng', { kind: 'commentary', default: true }), audio('2', 'jpn', { default: true }), audio('3', 'en-GB'), audio('4', 'eng')]
  const order = (id: string | null, language: string | null) => rankAudio(audios, id, language).map(item => item.id)
  expect(order(null, 'eng')).toEqual(['3', '4']); expect(order(null, null)).toEqual(['2']); expect(order(null, 'fre')).toEqual(['2'])
  expect(order('1', 'jpn')).toEqual(['1']); expect(rankAudio([], null, null)).toEqual([])
})
