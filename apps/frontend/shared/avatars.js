/** What a profile's `avatar_key` may hold: one of the names below, or a link to an image. */

export const profileColours = [
  { key: 'avatar-1', color: '#526a8e', name: 'Slate' },
  { key: 'avatar-2', color: '#397d91', name: 'Ocean' },
  { key: 'avatar-3', color: '#457369', name: 'Sage' },
  { key: 'avatar-4', color: '#667750', name: 'Moss' },
  { key: 'avatar-5', color: '#ab7046', name: 'Copper' },
  { key: 'avatar-6', color: '#886287', name: 'Plum' },
]
/** Behind the letter for a name this version does not know, and behind a linked image until it is there. */
export const unknownColour = '#334155'

/** In the picker's order. `color` is the picture's own background, there until it has loaded. `name` is only read out. */
export const profilePictures = [
  { key: 'avatar-fennec', color: '#531c3c', name: 'Fennec fox in 3-D glasses' },
  { key: 'avatar-robot', color: '#d29190', name: 'Robot with a projector eye' },
  { key: 'avatar-hoopoe', color: '#122a3f', name: 'Startled hoopoe' },
  { key: 'avatar-ghost', color: '#104142', name: 'Ghost peeking from a sheet' },
  { key: 'avatar-hedgehog', color: '#aab370', name: 'Hedgehog hugging popcorn' },
  { key: 'avatar-gecko', color: '#271431', name: 'Gecko licking its eye' },
  { key: 'avatar-camel', color: '#fac2a5', name: 'Camel carrying popcorn' },
  { key: 'avatar-moth', color: '#521a3b', name: 'Moth watching the light' },
  { key: 'avatar-astronaut', color: '#e3c59f', name: 'Astronaut with dunes in the visor' },
  { key: 'avatar-caracal', color: '#934338', name: 'Caracal in an evening collar' },
  { key: 'avatar-moon', color: '#1c234a', name: 'Sleepy crescent moon' },
  { key: 'avatar-jerboa', color: '#d38d95', name: 'Jerboa in headphones' },
  { key: 'avatar-cactus', color: '#2e0f41', name: 'Flowering cactus with a tear' },
  { key: 'avatar-vulture', color: '#cba97e', name: 'Vulture with a monocle' },
  { key: 'avatar-alien', color: '#0d4952', name: 'Four-handed alien applauding' },
  { key: 'avatar-tortoise', color: '#efa67a', name: 'Tortoise with a sleep mask' },
  { key: 'avatar-owl', color: '#9a3d30', name: 'Owl in a detective hat' },
  { key: 'avatar-jellyfish', color: '#a8a979', name: 'Jellyfish with opera glasses' },
  { key: 'avatar-viper', color: '#0c2149', name: 'Horned viper in a bow tie' },
  { key: 'avatar-mummy', color: '#643950', name: 'Mummy with a loose bandage' },
  { key: 'avatar-meerkat', color: '#e2955d', name: 'Meerkat in an usher cap' },
  { key: 'avatar-swamp-monster', color: '#c07f72', name: 'Shy swamp monster' },
  { key: 'avatar-bat', color: '#dab986', name: 'Bat hanging upside down' },
  { key: 'avatar-scorpion', color: '#23494c', name: 'Bashful scorpion' },
]

/** Browsers keep these files for a year, so a changed picture needs a new name. */
export const pictureFile = key => `/avatars/${key.slice('avatar-'.length)}.webp`

export function isImageLink(value) {
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password } catch { return false }
}

export const isAvatarKey = value => [...profileColours, ...profilePictures].some(({ key }) => key === value) || isImageLink(value)
