import { pictureFile, profilePictures } from './shared/avatars.js'

export default {
  output: 'standalone',
  devIndicators: false,
  logging: { incomingRequests: false },
  experimental: {
    // Keeps function names in the stacks that server/log.js writes.
    serverMinification: false,
    // Would add to AGENTS.md on every `next dev`, and stop an agent's build to suggest an upgrade. Dependabot does that.
    agentUpgrade: false,
  },
  serverExternalPackages: ['@node-rs/argon2', 'express', 'pg', '@modelcontextprotocol/sdk'],
  async headers() { return [{ source: '/:path*', headers: [{ key: 'X-Frame-Options', value: 'DENY' }, { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" }, { key: 'X-Content-Type-Options', value: 'nosniff' }] },
    // Files in public/ are otherwise asked for again on every visit. A changed picture gets a new name. Named one by one,
    // because the app's page answers for a picture this version doesn't have, and must not be kept in its place.
    ...profilePictures.map(({ key }) => ({ source: pictureFile(key), headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] })),
    // The address holds the invite code, so no other site or search engine may see it.
    { source: '/invite/:path*', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }, { key: 'X-Robots-Tag', value: 'noindex' }] }] },
  // Where password managers send someone to change their password.
  async redirects() { return [{ source: '/.well-known/change-password', destination: '/settings/account#password', statusCode: 302 }] },
  async rewrites() { return [{ source: '/health', destination: '/api/health' }, { source: '/.well-known/oauth-authorization-server', destination: '/api/oauth/metadata' }, { source: '/.well-known/oauth-protected-resource', destination: '/api/oauth/resource' }, { source: '/.well-known/oauth-protected-resource/api/mcp', destination: '/api/oauth/resource' }] },
}
