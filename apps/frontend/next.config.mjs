export default {
  output: 'standalone',
  devIndicators: false,
  logging: { incomingRequests: false },
  serverExternalPackages: ['@node-rs/argon2', 'express', 'pg', '@modelcontextprotocol/sdk'],
  async headers() { return [{ source: '/:path*', headers: [{ key: 'X-Frame-Options', value: 'DENY' }, { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" }, { key: 'X-Content-Type-Options', value: 'nosniff' }] },
    // The address holds the invite code, so no other site or search engine may see it.
    { source: '/invite/:path*', headers: [{ key: 'Referrer-Policy', value: 'no-referrer' }, { key: 'X-Robots-Tag', value: 'noindex' }] }] },
  // Where password managers send someone to change their password.
  async redirects() { return [{ source: '/.well-known/change-password', destination: '/settings/account#password', statusCode: 302 }] },
  async rewrites() { return [{ source: '/health', destination: '/api/health' }, { source: '/.well-known/oauth-authorization-server', destination: '/api/oauth/metadata' }, { source: '/.well-known/oauth-protected-resource', destination: '/api/oauth/resource' }, { source: '/.well-known/oauth-protected-resource/api/mcp', destination: '/api/oauth/resource' }] },
}
