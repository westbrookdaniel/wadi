/** @typedef {{ key: string, on: boolean }} TopSource */

/**
 * What may feed the top of Home, in order: 'auto' is Made for you, 'first' the first available catalog, anything else a row key.
 * The release before this one only knows `hidden` and one `source`, which are always saved too. Where they
 * disagree with `sources` that release made the last choice, so it wins.
 * @param {{ hidden?: boolean, source?: string, sources?: TopSource[] } | null | undefined} hero
 * @returns {TopSource[]}
 */
export function topSources(hero) {
  const hidden = Boolean(hero?.hidden), chosen = hero?.source ?? 'auto'
  const saved = hero?.sources?.length ? hero.sources : [{ key: chosen, on: !hidden }]
  const off = saved.map(source => ({ ...source, on: false }))
  const sources = hidden ? off : saved.find(source => source.on)?.key === chosen ? saved : [{ key: chosen, on: true }, ...off.filter(source => source.key !== chosen)]
  // Always in the list, to be turned on.
  return sources.some(source => source.key === 'auto') ? sources : [...sources, { key: 'auto', on: false }]
}
