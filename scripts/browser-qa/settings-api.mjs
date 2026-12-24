// The signed-in API behind Home and Settings, in memory. Everything in it is invented.
// Shared by the browser fixture server and the settings unit tests.
const hues = [205, 28, 290, 150, 350, 45, 235, 90];
const art = (index, wide) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${wide ? '0 0 320 180' : '0 0 200 300'}"><rect width="100%" height="100%" fill="hsl(${hues[index % 8]} 38% 26%)"/><circle cx="${wide ? 230 : 130}" cy="${70 + index % 3 * 12}" r="34" fill="hsl(${hues[(index + 3) % 8]} 62% 66%)"/><path d="M0 ${wide ? 130 : 210}Q80 ${wide ? 90 : 160} 160 ${wide ? 130 : 210}T340 ${wide ? 120 : 200}V300H0Z" fill="hsl(${hues[index % 8]} 44% 14%)"/></svg>`)}`;
const titles = ['Paper Harbour', 'The Tin Orchard', 'Slow Comet', 'Marrow Lane', 'Eleven Lanterns', 'Glass Ferry', 'A Quiet Engine', 'Northbound Moth'];
const now = '2026-01-01T00:00:00.000Z';
const profile = (id, name, avatar) => ({ id, user_id: 'qa-user', name, avatar_key: avatar, theme_color: null, created_at: now, updated_at: now });
const addon = (id, name, resources, catalogs = [], extra = {}) => ({ id, source_url: `https://${id}.example.test/manifest.json`, transport: 'http', config: null, installed_at: now, updated_at: now, last_failed_at: null, last_error: null,
  manifest: { id: `test.${id}`, name, version: '1.2.0', description: `${name} is made up for testing.`, resources, types: ['movie', 'series'], catalogs, logo: art(id.length), ...extra } });
const both = (id, name) => [{ type: 'movie', id, name }, { type: 'series', id, name }];
const list = (id, name, isDefault = false) => ({ id, name, is_default: isDefault, description: null, created_at: now, updated_at: now });
const connection = (id, kind, name, scopes, days, used) => ({ id, kind, name, profile_name: 'Robin', scopes, expires_at: new Date(Date.now() + days * 864e5).toISOString(), last_used_at: used ? new Date().toISOString() : null });

export function scene(name) {
  if (name === 'player') return { profiles: [profile('qa-profile', 'QA', 'avatar-1')], addons: [{ id: 'qa-addon', manifest: { name: 'Synthetic QA', resources: ['stream'], types: ['movie', 'series'] } }], lists: [], connections: [], introdb: false };
  const base = {
    role: name === 'member' ? 'member' : 'admin',
    profiles: [profile('qa-profile', 'Robin', 'avatar-2'), profile('qa-second', 'Ash', 'avatar-5'), profile('qa-third', 'Juniors', 'avatar-6')],
    addons: [
      addon('film-shelf', 'Film Shelf', ['catalog', 'meta'], [...both('popular', 'Popular'), { type: 'movie', id: 'quiet', name: 'Quiet films' }]),
      addon('sample-streams', 'Sample Streams', ['stream'], [], { config: [{ key: 'region', type: 'text', title: 'Region' }] }),
      { ...addon('caption-box', 'Caption Box', ['subtitles']), last_failed_at: now, last_error: 'The addon provider (caption-box.example.test) took too long to respond. Please try again.' },
    ],
    lists: [list('list-saved', 'Saved', true), list('list-friday', 'Friday films')],
    connections: [connection('app-1', 'oauth', 'Desk helper', 'library:read', 60, true), connection('key-1', 'api_key', 'Backup script', 'library:read library:write', 12, false)],
    introdb: true,
  };
  if (name === 'empty') return { ...base, role: 'member', profiles: base.profiles.slice(0, 1), addons: [], lists: [], connections: [] };
  if (name === 'crowded') return { ...base,
    profiles: [profile('qa-profile', 'Bartholomew-Alexandrina Winterb', 'avatar-2'), ...['Ash', 'Juniors', 'Grandparents', 'Wwwwwwwwwwwwwwwwwwwwwwwwwwwwwwww'].map((label, index) => profile(`qa-${index}`, label, `avatar-${index + 3}`))],
    addons: Array.from({ length: 12 }, (_, index) => ({ ...addon(`addon-${index}`, index === 1 ? 'An addon with a remarkably long name that keeps on going past the edge' : `Sample addon ${index + 1}`, ['catalog', 'meta', 'stream', 'subtitles'], [...both(`row-${index}`, index === 1 ? 'The most watched films and series of the whole week everywhere' : `Collection ${index + 1}`), { type: 'movie', id: `extra-${index}`, name: `More of ${index + 1}` }]),
      ...(index === 2 ? { last_failed_at: now, last_error: 'The addon provider (addon-2.example.test) returned HTTP 503. Please try again later or check the addon URL.' } : {}) })),
    lists: [...base.lists, list('list-long', 'Films to watch together when everybody is finally free on the same evening')],
    connections: [...base.connections, connection('key-2', 'api_key', 'an-extremely-long-key-name-without-any-spaces-that-somebody-pasted-from-elsewhere', 'library:read', -3, true)],
  };
  return base;
}
const pick = (index, text = null) => ({ facts: { id: `pick-${index}`, type: index % 2 ? 'series' : 'movie', name: titles[index % 8], releaseInfo: String(2012 + index), runtime: 98 + index, genres: ['Drama'], cast: [], directors: [], poster: art(index), background: art(index, true), description: 'An invented title for testing.' }, reason: text && { kind: 'similar', text }, wildcard: index === 4 });
const invite = value => ({ id: 'invite-1', url: 'https://wadi.example.test/invite/QAQA-QAQA-QAQA-QAQA', allowed: null, max_joins: 1, joined: 0, status: 'active', created_at: now, expires_at: null, ...value });
const playerDefaults = { subtitles_enabled: true, subtitle_language: null, subtitle_delay_seconds: 0, subtitle_size: 1.15, subtitle_position: 0, subtitle_text_color: '#FFFFFF', subtitle_background_color: '#000000', subtitle_background_opacity: 0, subtitle_outline_color: '#000000', subtitle_outline_style: 'outline', subtitle_outline_width: 1.5, subtitle_font_family: 'sans-serif', subtitle_offset_x: 0, subtitle_offset_y: 0, playback_speed: 1, preferred_audio_language: null, preferred_audio_track_id: null };

export function createSettingsApi(name = 'settings') {
  const initial = scene(name);
  const picks = name === 'player' || name === 'empty' ? [] : Array.from({ length: 8 }, (_, index) => pick(index, index ? null : 'Because you finished Salt Road'));
  const state = { ...initial, invites: [], shows: [], bells: {}, active: initial.profiles[0].id, layouts: {}, playback: {}, styles: {}, skip: {}, playerDefaults, preferences: { stream_action: 'internal', external_player_preset: 'vlc', external_player_template: 'vlc://{url}' }, next: 1 };
  const ok = (body, status = 200) => ({ status, body }), fail = (status, error) => ({ status, body: { error } });
  const media = (type, id, index) => ({ id: `${type}-${id}-${index}`, type, name: titles[(index + id.length) % 8], poster: art(index + id.length), background: art(index + id.length, true), releaseInfo: String(2010 + index), description: 'An invented title for testing.' });

  const bellOf = id => state.bells[id] ?? { opened_at: null, cleared: [] };

  /** Returns { status, body }, or null when this API does not have the route. */
  function handle({ method = 'GET', path, body = {}, profileId }) {
    const current = profileId || state.active, url = new URL(path, 'http://fixture'), route = `${method} ${decodeURIComponent(url.pathname)}`;
    const match = pattern => new RegExp(`^${pattern}$`).exec(route);
    let found;
    switch (route) {
      case 'GET /api/auth/me': return ok({ id: 'qa-user', email: 'qa@example.invalid', active_profile_id: state.active, ...(state.role ? { role: state.role } : {}) });
      case 'GET /api/auth/signup': return ok({ invite_required: false });
      case 'POST /api/auth/logout': return ok(null);
      case 'GET /api/profiles': return ok({ items: state.profiles });
      case 'POST /api/profiles': { if (state.profiles.length >= 5) return fail(400, 'You can have up to 5 profiles.'); const created = profile(`new-${state.next++}`, body.name, body.avatar_key); state.profiles = [...state.profiles, created]; return ok(created, 201); }
      case 'POST /api/profiles/select': state.active = body.profile_id; return ok({ active_profile_id: state.active });
      case 'GET /api/addons': return ok({ items: state.addons });
      case 'POST /api/addons/preview': return ok({ source_url: body.url, transport: 'http', manifest: addon('new-addon', 'Sample Newcomer', ['stream', 'catalog'], both('fresh', 'Fresh')).manifest, favicon_url: null, installed_addon_id: null });
      case 'POST /api/addons/install': { const created = { ...addon(`added-${state.next++}`, 'Sample Newcomer', ['stream', 'catalog'], both('fresh', 'Fresh')), source_url: body.url }; state.addons = [...state.addons, created]; return ok(created, 201); }
      // An addon whose link says "silent" does not answer, until something sets `awake`.
      case 'POST /api/import/addons': return ok({ items: body.urls.map(url => {
        if (url.includes('silent') && !state.awake) return { status: 'failed', error: 'The addon provider (silent.example.test) took too long to respond. Please try again.' };
        state.addons = [...state.addons, { ...addon(`added-${state.next++}`, `Imported ${state.next}`, ['stream']), source_url: url }]; return { status: 'added' }; }) });
      case 'POST /api/import/library': return ok({ ok: true });
      case 'POST /api/import/history': return ok({ missed: 0 });
      case 'GET /api/restore': return ok({ settings: Boolean(state.chosen) });
      case 'POST /api/restore/profiles': return ok({ ids: body.items.map(item => {
        const here = state.profiles.find(other => other.id === item.id) ?? state.profiles.find(other => other.name === item.name);
        if (here || state.profiles.length >= 5) return here?.id ?? null;
        const created = profile(`new-${state.next++}`, item.name, item.avatar_key); state.profiles = [...state.profiles, created]; return created.id; }) });
      case 'POST /api/restore/lists': case 'POST /api/restore/channels': return ok({ ids: body.items.map(item => `${item.id}-here`) });
      case 'POST /api/restore/items': case 'POST /api/restore/history': case 'POST /api/restore/dismissals': case 'POST /api/restore/cleared': case 'POST /api/restore/opened': case 'POST /api/restore/settings': case 'POST /api/restore/player': return ok({ ok: true });
      case 'PUT /api/addons/order': if (body.ids?.length !== state.addons.length) return fail(400, 'Invalid addon order'); state.addons = body.ids.map(id => state.addons.find(item => item.id === id)); return ok({ items: state.addons });
      case 'GET /api/catalogs': return ok({ items: state.addons.flatMap(item => (item.manifest.catalogs ?? []).map(catalog => ({ addon_id: item.id, addon_name: item.manifest.name, catalog }))) });
      case 'GET /api/lists': return ok({ items: state.lists });
      // `shows` holds what a test wants the bell to list.
      case 'GET /api/episode-library': return ok({ items: state.shows, truncated: false, bell: bellOf(current) });
      case 'PUT /api/new-episodes/opened': state.bells[current] = { ...bellOf(current), opened_at: new Date().toISOString() }; return ok({ opened_at: bellOf(current).opened_at });
      case 'PUT /api/new-episodes/cleared': {
        const pairs = body.items.flatMap(item => item.video_ids.map(id => [item.media_id, id])), others = bellOf(current).cleared.filter(([show, id]) => !pairs.some(pair => pair[0] === show && pair[1] === id));
        state.bells[current] = { ...bellOf(current), cleared: body.cleared ? [...others, ...pairs] : others }; return ok(null);
      }
      case 'GET /api/continue-watching': return ok({ items: [] });
      case 'GET /api/picks': case 'POST /api/picks/refresh': return ok({ day: '2030-01-01', stale: false, items: picks });
      case 'GET /api/channels': case 'POST /api/channels/refresh': return ok({ now: Math.floor(Date.now() / 1000), ready: state.layouts[current]?.madeForYou?.channels ?? true, pending: 0, channels: [] });
      case 'GET /api/settings/browse-layout': return ok(state.layouts[current] ?? { pages: { home: { order: [], hidden: [] } } });
      case 'PUT /api/settings/browse-layout': state.layouts[current] = { ...body, madeForYou: body.madeForYou ?? state.layouts[current]?.madeForYou }; return ok(state.layouts[current]);
      case 'GET /api/settings/introdb': return ok({ enabled: state.skip[current] ?? state.introdb });
      case 'PUT /api/settings/introdb': state.skip[current] = body.enabled; return ok({ enabled: body.enabled });
      case 'GET /api/settings/playback': return ok(state.preferences);
      case 'GET /api/settings/player-defaults': return ok(state.playerDefaults);
      case 'GET /api/account/integrations': return ok({ items: state.connections, mcp_url: 'https://wadi.example.test/api/mcp', api_url: 'https://wadi.example.test/api/v1' });
      case 'POST /api/account/integrations': state.connections = [...state.connections, { ...connection(`key-${state.next++}`, 'api_key', body.name, body.scope, body.expires_in_days, false), profile_name: state.profiles.find(item => item.id === body.profile_id)?.name }]; return ok({ key: 'synthetic-one-time-key' }, 201);
      case 'GET /api/account/export': return ok({ synthetic: true });
      case 'POST /api/account/password': return body.currentPassword === 'wrong-password' ? fail(400, 'Current password is incorrect.') : ok(null);
      case 'DELETE /api/account': return ok(null);
    }
    if (path.startsWith('/api/admin/') && state.role !== 'admin') return fail(403, 'Only an admin can do that.');
    if (route === 'GET /api/admin/invites') return ok({ items: state.invites });
    if (route === 'POST /api/admin/invites') { const created = invite({ id: `invite-${state.next++}`, allowed: body.allowed ?? null, max_joins: body.max_joins ?? null, expires_at: body.expires_in_days ? new Date(Date.now() + body.expires_in_days * 864e5).toISOString() : null }); state.invites = [created, ...state.invites]; return ok(created, 201); }
    if (found = match('DELETE /api/admin/invites/([^/]+)')) { state.invites = state.invites.filter(item => item.id !== found[1]); return ok(null); }
    if (found = match('(GET|PUT|DELETE) /api/profiles/([^/]+)/(playback-settings|subtitle-style)')) {
      const [, , id, kind] = found, store = kind === 'subtitle-style' ? state.styles : state.playback;
      if (!state.profiles.some(item => item.id === id)) return fail(404, 'Profile not found');
      if (kind === 'playback-settings' && method === 'PUT') {
        // The server's own rules: older apps leave out `preset`, and picking by marker needs a marker.
        if (body.enabled && body.cachedMode !== 'any' && !body.cachedIndicator.trim()) return fail(400, 'Enter a cached indicator');
        store[id] = { ...body, preset: 'preset' in body ? body.preset : store[id]?.preset ?? null };
      } else if (method === 'PUT') store[id] = body;
      if (method === 'DELETE') delete store[id];
      return ok({ [kind === 'subtitle-style' ? 'style' : 'settings']: store[id] ?? null });
    }
    if (found = match('(PUT|DELETE) /api/profiles/([^/]+)')) {
      if (method === 'DELETE') { state.profiles = state.profiles.filter(item => item.id !== found[2]); if (state.active === found[2]) state.active = state.profiles[0].id; return ok(null); }
      state.profiles = state.profiles.map(item => item.id === found[2] ? { ...item, name: body.name, avatar_key: body.avatar_key } : item);
      return ok(state.profiles.find(item => item.id === found[2]));
    }
    if (found = match('POST /api/addons/([^/]+)/(check|configure)')) {
      state.addons = state.addons.map(item => item.id !== found[1] ? item : found[2] === 'check' ? { ...item, last_failed_at: null, last_error: null } : { ...item, config: body });
      return ok(state.addons.find(item => item.id === found[1]));
    }
    if (found = match('DELETE /api/addons/([^/]+)')) { state.addons = state.addons.filter(item => item.id !== found[1]); return ok(null); }
    if (found = match('DELETE /api/account/integrations/([^/]+)')) { state.connections = state.connections.filter(item => item.id !== found[1]); return ok(null); }
    if (found = match('GET /api/lists/([^/]+)/items')) return ok({ items: Array.from({ length: 6 }, (_, index) => { const item = media('movie', found[1], index); return { id: item.id, list_id: found[1], addon_id: null, media_type: 'movie', media_id: item.id, video_id: null, title: item.name, poster: item.poster, release_info: item.releaseInfo, meta: null, created_at: now }; }) });
    if (found = match('GET /api/catalog/([^/]+)/([^/]+)')) return ok({ responses: [{ addon_id: url.searchParams.get('addon_id') ?? 'film-shelf', response: { metas: Array.from({ length: 10 }, (_, index) => media(found[1], found[2], index)) } }] });
    if (found = match('GET /api/settings/player-override/.+')) return ok({});
    return null;
  }
  return { state, handle };
}
