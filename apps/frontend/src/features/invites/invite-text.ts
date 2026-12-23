import { inviteEntry } from '../../../shared/invites.js'
import type { Invite } from '@/api/types'

const HOUR = 3600000, DAY = 24 * HOUR
const count = (amount: number, one: string, many: string) => `${amount} ${amount === 1 ? one : many}`

/** Reads typed or pasted text, including lists copied from a mail app such as '"Shah, Priya" <priya@example.com>, …'. */
export function parseEntries(text: string) {
  const found: string[] = [], rest: string[] = []
  // A name is only looked for where an entry can start. From every character, a long list would freeze the page.
  for (const part of text.replace(/(?<=^|[,;\n>])(?:"[^"]*"|[^",;\n<])*<([^>]*)>/g, ' $1 ').split(/[\s,;]+/).filter(Boolean)) {
    const entry = inviteEntry.safeParse(part)
    if (entry.success) found.push(entry.data)
    else rest.push(part)
  }
  return { found, rest: rest.join(' ') }
}

export function inviteTitle({ allowed }: Invite) {
  if (!allowed) return 'Anyone with the link'
  const first = allowed[0].startsWith('@') ? `Anyone at ${allowed[0]}` : allowed[0]
  return allowed.length > 1 ? `${first} and ${allowed.length - 1} more` : first
}

export function inviteDetails({ status, joined, max_joins, expires_at }: Invite, now = Date.now()) {
  if (status === 'used_up') return max_joins === 1 ? 'Used up' : `Used up, ${joined} joined`
  if (status === 'ended') return `Ended, ${joined} joined`
  const people = max_joins ? `${joined} of ${max_joins} joined` : `${joined} joined`
  if (!expires_at) return `${people}, ${max_joins ? 'no end date' : 'no limit'}`
  const left = Math.max(1, Date.parse(expires_at) - now)
  return `${people}, ends in ${left > DAY ? count(Math.ceil(left / DAY), 'day', 'days') : count(Math.ceil(left / HOUR), 'hour', 'hours')}`
}

export function linkSummary({ max_joins, expires_at }: Invite) {
  const people = max_joins ? `${count(max_joins, 'person', 'people')} can join.` : 'No limit on how many can join.'
  return `${people} ${expires_at ? `Stops working on ${new Date(expires_at).toLocaleDateString(undefined, { day: 'numeric', month: 'long' })}.` : 'Works until you turn it off.'}`
}
