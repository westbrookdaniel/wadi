import { fireEvent, render } from '@testing-library/react'
import { expect, it } from 'vitest'
import { AddonAvatar } from './addon-avatar'

it('shows the addon logo and falls back to its initial when the logo is missing or broken', () => {
  const view = render(<AddonAvatar manifest={{ name: 'Comet', logo: 'https://example.invalid/logo.png' }} sourceUrl="https://example.invalid/manifest.json" fallback="Comet" />)
  const logo = view.container.querySelector('img')!
  expect(logo).toHaveAttribute('src', expect.stringContaining('logo.png'))
  fireEvent.error(logo)
  expect(view.container.querySelector('img')).toBeNull()
  expect(view.container).toHaveTextContent('C')
  view.rerender(<AddonAvatar manifest={undefined} sourceUrl={undefined} fallback="Meteor" />)
  expect(view.container).toHaveTextContent('M')
})
