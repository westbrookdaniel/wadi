import { readdirSync, statSync } from 'node:fs'
import { fireEvent, render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { pictureFile, profilePictures } from '../../../shared/avatars.js'
import config from '../../../next.config.mjs'
import { ProfileAvatar } from './profile-avatar'

const show = (avatarKey: string) => render(<ProfileAvatar name="Robin" avatarKey={avatarKey} themeColor={null} />).container

it('has one small file for every picture, and no others', () => {
  const files = readdirSync('public/avatars')
  expect(files.map(file => `/avatars/${file}`).sort()).toEqual(profilePictures.map(({ key }) => pictureFile(key)).sort())
  for (const file of files) expect(statSync(`public/avatars/${file}`).size).toBeLessThan(14_000)
})
it('shows a picture without its letter, unless the picture does not load', () => {
  const view = show('avatar-camel'), image = view.querySelector('img')!
  expect(image).toHaveAttribute('src', '/avatars/camel.webp'); expect(view).toHaveTextContent('')
  fireEvent.error(image)
  expect(view.querySelector('img')).toBeNull(); expect(view).toHaveTextContent('R')
})
it('shows a colour and the first letter for colours and names it does not know', () => {
  for (const key of ['avatar-2', 'avatar-zebra']) { const view = show(key); expect(view.querySelector('img')).toBeNull(); expect(view).toHaveTextContent('R') }
})
it('has browsers keep the pictures there are, and never the page that answers for a missing one', async () => {
  const kept = (await config.headers()).filter(({ headers }) => headers.some(({ key }) => key === 'Cache-Control')).map(({ source }) => source)
  expect(kept).toEqual(profilePictures.map(({ key }) => pictureFile(key)))
})
it('shows a whole first letter, also of a name that starts with an emoji', () => {
  const view = render(<ProfileAvatar name=" 🦊 Fox" avatarKey="avatar-2" themeColor={null} />).container
  expect(view.textContent).toBe('🦊')
})
