import type { NextApiRequest, NextApiResponse } from 'next'
import { beginRequest, logFault } from '../../server/log.js'
import { createApp } from '../../server/main.js'
declare global { var wadiRuntime: ReturnType<typeof createApp> | undefined }
export const config = { api: { bodyParser: false, externalResolver: true }, maxDuration: 30 }
export default function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
  globalThis.wadiRuntime ??= createApp({ sessionDays: Math.max(1, Math.min(365, Number(process.env.SESSION_TTL_DAYS) || 30)) })
  return globalThis.wadiRuntime.app(req, res)
  } catch (error) {
    const request_id = beginRequest(req, res)
    logFault(error, { event: 'server did not start', status: 503, request: req })
    return res.status(503).json({ error: 'Wadi is temporarily unavailable. Please try again in a moment.', request_id })
  }
}
