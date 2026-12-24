import { fireEvent, render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { Artwork } from './artwork'
it('replaces failed artwork and retries when the source changes', () => {
  const view = render(<Artwork src="/missing.jpg" alt="Poster" />)
  fireEvent.error(screen.getByAltText('Poster'))
  expect(screen.queryByAltText('Poster')).not.toBeInTheDocument()
  expect(view.container.querySelector('img')).toBeNull()
  view.rerender(<Artwork src="/working.jpg" alt="Poster" />)
  expect(screen.getByAltText('Poster')).toHaveAttribute('src', '/working.jpg')
})

it('shows the fallback for missing or failed artwork, then the placeholder', () => {
  const view = render(<Artwork fallback="/poster.jpg" alt="Still" />)
  expect(screen.getByAltText('Still')).toHaveAttribute('src', '/poster.jpg')
  view.rerender(<Artwork src="/still.jpg" fallback="/poster.jpg" alt="Still" />)
  expect(screen.getByAltText('Still')).toHaveAttribute('src', '/still.jpg')
  fireEvent.error(screen.getByAltText('Still'))
  expect(screen.getByAltText('Still')).toHaveAttribute('src', '/poster.jpg')
  fireEvent.error(screen.getByAltText('Still'))
  expect(screen.getByRole('img', { name: 'Still, artwork unavailable' })).toBeInTheDocument()
  expect(view.container.querySelector('img')).toBeNull()
})

it('blurs a spoiler from the first moment, without words about it, but never the picture that stands in for it', () => {
  const view = render(<Artwork src="/still.jpg" fallback="/poster.jpg" alt="She did it" spoiler />)
  const image = () => view.container.querySelector('img')!
  expect(image().closest('[data-spoiler]')).not.toBeNull(); expect(image()).toHaveAttribute('alt', '')
  fireEvent.error(image())
  expect(image()).toHaveAttribute('src', '/poster.jpg'); expect(image().closest('[data-spoiler]')).toBeNull()
})
