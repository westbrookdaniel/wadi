import type { Episode } from '../types'

/** Such as "S02E04". */
export function episodeBadge({ season, episode }: Pick<Episode, 'season' | 'episode'>) {
  const two = (value: number) => String(Math.max(value, 0)).padStart(2, '0')
  return `${season === null ? 'EX' : `S${two(season)}`}${episode === null ? 'E--' : `E${two(episode)}`}`
}
