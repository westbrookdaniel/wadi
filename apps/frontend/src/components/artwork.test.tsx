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
