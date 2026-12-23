import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { UserPlus } from 'lucide-react'
import { meQuery } from '@/api/queries'
import { Button } from '@/components/ui/button'
import { useDeviceStore } from '@/store/device-store'
import { InviteDialog } from './invite-dialog'

/** Shown only to an admin; the server checks again. Hidden on a TV, where typing emails and sharing a link are impractical. */
export function InviteButton() {
  const [open, setOpen] = useState(false)
  const tvMode = useDeviceStore(state => state.tvMode)
  const role = useQuery(meQuery(true)).data?.role
  if (role !== 'admin' || tvMode) return null
  return <><Button variant="secondary" type="button" className="mt-5" onClick={() => setOpen(true)}><UserPlus aria-hidden="true" />Invite someone</Button>
    {open ? <InviteDialog onClose={() => setOpen(false)} /> : null}</>
}
