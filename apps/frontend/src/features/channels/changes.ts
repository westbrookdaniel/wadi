import { isMix, sourceKey, titleKey, type ChannelInput, type MixSource, type Source } from './channels'

/** What was chosen, without what Wadi fills in: the titles of a mix, the ids of new things, and pictures. */
const chosen = (source: Source) => isMix(source) ? { ...source.mix, pinned: source.mix.pinned.map(titleKey) } : { key: sourceKey(source), seasons: 'list' in source ? undefined : source.seasons }

/** The same text for the same choices, whichever was made first. */
const text = (value: unknown): string => Array.isArray(value) ? `[${value.map(text).sort()}]`
  : value && typeof value === 'object' ? `{${Object.entries(value).filter(([, part]) => part !== undefined).map(([key, part]) => `${key}:${text(part)}`).sort()}}`
    : JSON.stringify(value)

/** Whether two drafts would save the same channel. Something changed and then changed back is no change. */
export function sameChannel(a: ChannelInput, b: ChannelInput) {
  const [one, other] = [a, b].map(({ name, number, colour, order, mode, sources, slots }) =>
    text({ name: name.trim(), number, colour, order, mode, sources: sources.map(chosen), slots: slots.map(slot => ({ ...slot, id: undefined, sources: slot.sources.map(chosen) })) }))
  return one === other
}
export const sameMix = (a: MixSource, b: MixSource) => text(chosen(a)) === text(chosen(b))
