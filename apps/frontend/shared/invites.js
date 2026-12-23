import { z } from 'zod'

/** One entry of an invite for certain people: an email, or @example.org for everyone at exactly that domain. */
export const inviteEntry = z.string().trim().toLowerCase().max(254)
  .refine(value => z.email().safeParse(value.startsWith('@') ? `a${value}` : value).success, 'Enter an email or @domain.')

export const inviteInput = z.object({
  allowed: z.array(inviteEntry).min(1).max(500).nullable(),
  max_joins: z.number().int().min(1).max(10000).nullable(),
  expires_in_days: z.union([z.literal(1), z.literal(7), z.literal(30)]).nullable(),
}).strict()
