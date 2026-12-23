import type { AddonRecord } from '@/api/types'
import type { PlayableStream } from './types'

export function streamAddon(addons: AddonRecord[] | undefined, stream: PlayableStream | undefined) {
  const addon = stream?.addon_id ? addons?.find(item => item.id === stream.addon_id) : undefined
  return { addon, name: addon?.manifest.name }
}
