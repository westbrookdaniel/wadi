import { useState } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { DialogManagerProvider, preloadDialogs, useDialogManager } from './dialog-manager'

function SingleDialogHarness() {
  const { openDialog } = useDialogManager()
  const [result, setResult] = useState('')

  return (
    <>
      <button
        type="button"
        onClick={async () => {
          const next = await openDialog('watchlistCreate', { title: 'Create List' })
          setResult(JSON.stringify(next))
        }}
      >
        Open create
      </button>
      <p data-testid="result">{result}</p>
    </>
  )
}

function QueueHarness() {
  const { openDialog } = useDialogManager()
  const [result, setResult] = useState('')

  return (
    <>
      <button
        type="button"
        onClick={async () => {
          const first = openDialog('watchlistCreate', { title: 'First create' })
          const second = openDialog('watchlistCreate', { title: 'Second create' })
          const values = await Promise.all([first, second])
          setResult(JSON.stringify(values))
        }}
      >
        Open queued
      </button>
      <p data-testid="result">{result}</p>
    </>
  )
}

function ListHarness({ titles }: { titles?: number }) {
  const { openDialog } = useDialogManager()
  const [result, setResult] = useState('')
  return <><button type="button" onClick={async () => setResult((await openDialog('watchlistSettings', { listId: 'l', currentName: 'Friday films', canDelete: true, titles })).action)}>Manage</button><p data-testid="result">{result}</p></>
}

describe('DialogManagerProvider', () => {
  it.each([[12, 'The 12 titles on it go too.'], [1, 'The title on it goes too.'], [0, ''], [undefined, '']])('asks before deleting a list of %s titles', async (titles, consequence) => {
    const user = userEvent.setup()
    render(<DialogManagerProvider><ListHarness titles={titles} /></DialogManagerProvider>)
    await user.click(screen.getByRole('button', { name: 'Manage' }))
    await user.click(await screen.findByRole('button', { name: 'Delete' }))
    const question = screen.getByRole('dialog', { name: 'Delete Friday films?' })
    expect(question).toHaveAccessibleDescription(consequence)
    expect(screen.getByTestId('result')).toBeEmptyDOMElement()
    // Pressing Enter twice deletes nothing: it goes back.
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await user.keyboard('{Enter}')
    expect(screen.getByRole('dialog', { name: 'Manage watchlist' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Delete' }))
    await user.click(screen.getByRole('button', { name: 'Delete list' }))
    await waitFor(() => expect(screen.getByTestId('result')).toHaveTextContent('delete'))
  })

  it('renders the requested dialog and resolves cancel payload', async () => {
    const user = userEvent.setup()

    render(
      <DialogManagerProvider>
        <SingleDialogHarness />
      </DialogManagerProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Open create' }))

    expect(await screen.findByRole('heading', { name: 'Create List' })).toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: 'Close' }))

    await waitFor(() => {
      expect(screen.getByTestId('result')).toHaveTextContent('{"action":"cancel"}')
    })
  })

  it('queues dialogs FIFO and resolves each result in order', async () => {
    const user = userEvent.setup()

    render(
      <DialogManagerProvider>
        <QueueHarness />
      </DialogManagerProvider>,
    )

    await user.click(screen.getByRole('button', { name: 'Open queued' }))

    expect(await screen.findByRole('heading', { name: 'First create' })).toBeInTheDocument()

    const firstInput = screen.getByRole('textbox')
    await user.type(firstInput, 'First list')
    await user.click(screen.getByRole('button', { name: 'Create list' }))

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Second create' })).toBeInTheDocument()
    })

    await user.click(screen.getByRole('button', { name: 'Close' }))

    await waitFor(() => {
      expect(screen.getByTestId('result')).toHaveTextContent(
        '[{"action":"confirm","name":"First list"},{"action":"cancel"}]',
      )
    })
  })
  it('opens at once when the dialogs were fetched ahead', async () => {
    await preloadDialogs()
    render(<DialogManagerProvider><SingleDialogHarness /></DialogManagerProvider>)
    fireEvent.click(screen.getByRole('button', { name: 'Open create' }))
    expect(screen.getByRole('heading', { name: 'Create List' })).toBeInTheDocument()
  })
  it('cancels, and leaves the page as it was, when the dialog cannot be loaded', async () => {
    const user = userEvent.setup()
    vi.resetModules()
    vi.doMock('./dialogs', () => { throw new Error('Loading chunk 7 failed') })
    try {
      const fresh = await import('./dialog-manager')
      const { useToastStore: toasts } = await import('@/components/ui/toast-context')
      const Harness = () => {
        const { openDialog } = fresh.useDialogManager()
        const [result, setResult] = useState('')
        return <button type="button" onClick={async () => setResult((await openDialog('watchlistCreate', {})).action)}>Open {result}</button>
      }
      render(<fresh.DialogManagerProvider><Harness /></fresh.DialogManagerProvider>)
      await user.click(screen.getByRole('button', { name: 'Open' }))
      expect(await screen.findByRole('button', { name: 'Open cancel' })).toBeInTheDocument()
      expect(JSON.stringify(toasts.getState())).toContain('Couldn’t open this')
    } finally { vi.doUnmock('./dialogs'); vi.resetModules() }
  })
})
