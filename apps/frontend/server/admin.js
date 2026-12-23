/**
 * Guards a route for admins: `app.use('/api/admin', requireAdmin)` covers everything under that address.
 * Sign-in reads the role from the database on every request, so a change applies to the next one.
 * Only scripts/set-role.mjs and the first account of an empty database (invites.js) set a role.
 */
export function requireAdmin(req, _res, next) {
  next(req.user?.role === 'admin' ? undefined : Object.assign(new Error('Only an admin can do this.'), { status: 403 }));
}
