import { autoPlaybackSchema } from '../shared/auto-playback.js';
import { isAvatarKey, profilePictures } from '../shared/avatars.js';
import { profileScope } from './profile-scope.js';
import { authThrottle, knownNetworks } from './auth-throttle.js';
import { addIntegrations } from './integrations.js';
import { addIntroDbRoutes } from './introdb.js';
import { addEpisodeRoutes } from './episodes.js';
import { library } from './library.js';
import { addChannelRoutes } from './channels.js';
import { addPickRoutes } from './picks.js';
import { addImportRoutes } from './import.js';
import { addRestoreRoutes } from './restore.js';
import { MAX_PROFILES } from '../shared/profiles.js';
import { madeForYouSchema } from './made-for-you.js';
import { emailVerification } from './email-verification.js';
import { passwordReset } from './password.js';
import { addInvites } from './invites.js';
import { fetchAddonJson } from './addon-fetch.js';
import { createDatabase } from './database.js';
import { databaseCheck } from './health.js';
import { ignoreExpected, logFault, trackRequests } from './log.js';
import { addDesktopAuth } from './desktop-auth.js';
import { requireAdmin } from './admin.js';
import { addAccountRoutes } from './account.js';
import express from 'express';
import { randomUUID, randomBytes, randomInt, createHash } from 'node:crypto';
import { hash, verify } from '@node-rs/argon2';
import { z } from 'zod';
const identity = z.string().trim().min(1).max(512);
const addonSource = z.string().trim().min(1).max(16384, 'Addon URL must be 16,384 characters or fewer');
const credentials = z.object({ email: z.email().transform(v => v.toLowerCase()), password: z.string().min(8).max(1024) });
const profileInput = z.object({ name: z.string().trim().min(1).max(40), avatar_key: z.string().trim().max(2048).refine(isAvatarKey, 'Choose an avatar or enter an HTTP image URL').default('avatar-1'), theme_color: z.string().nullable().optional() });
const listInput = z.object({ name: z.string().trim().min(1).max(100), description: z.string().nullable().optional() });
// Existing device styles are carried over as they are, so colours stay free text here.
const subtitleStyleSchema = z.object({
    subtitle_size: z.number().min(0.1).max(5), subtitle_text_color: z.string().max(100),
    subtitle_background_color: z.string().max(100), subtitle_background_opacity: z.number().min(0).max(1),
    subtitle_outline_color: z.string().max(100), subtitle_outline_width: z.number().min(0).max(6),
    subtitle_outline_style: z.string().max(100), subtitle_font_family: z.string().max(100),
}).strict();
// Checked when no account has the email, so that takes as long as a wrong password. Nobody knows what it is the hash of.
const NO_ACCOUNT = '$argon2id$v=19$m=19456,t=2,p=1$3IzHk/mxMVu+D/SbqhUTKw$EMn5MFsccbLq2UjCsOOrPE9Q+nNJ7PqgqguscVBmYLw';
const digest = value => createHash('sha256').update(value).digest('hex');
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const now = () => new Date().toISOString();
export function createApp({ database = process.env.DATABASE_URL, sessionDays = 30, allowPrivateAddons = false, publicOrigin = process.env.WADI_PUBLIC_ORIGIN || 'https://watchwadi.com', sendVerificationEmail, sendResetCode, sendPasswordChanged, passwordHashers = { hash, verify }, slowMs } = {}) {
    const db = createDatabase(database);
    const { get, all, run } = db;
    const app = express();
    app.disable('x-powered-by');
    app.use(trackRequests({ slowMs }));
    app.use((req, res, next) => {
        res.set('Cache-Control', 'private, no-store');
        if (req.path.startsWith('/api/oauth/') || req.path.startsWith('/.well-known/')) res.set('Access-Control-Allow-Origin', '*');
        else if (req.headers.origin === 'wadi://app')
            res.set('Access-Control-Allow-Origin', 'wadi://app');
        res.set('Vary', 'Origin');
        res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, Range, MCP-Protocol-Version, X-Wadi-Profile');
        res.set('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, DELETE, OPTIONS');
        res.set('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type, Retry-After, X-Request-Id');
        if (req.method === 'OPTIONS')
            return res.sendStatus(204);
        next();
    });
    app.use(express.json({ limit: '1mb' }));
    const databaseAnswers = databaseCheck(db);
    app.get(['/health', '/api/health'], async (_req, res) => { const ok = await databaseAnswers(); res.status(ok ? 200 : 503).json({ ok }); });
    const ensureList = async (user, profile) => {
        if (!(await get('SELECT id FROM lists WHERE user_id=? AND profile_id=? AND lower(name)=?', user, profile, 'saved')))
            (await run('INSERT INTO lists(id,user_id,profile_id,name) VALUES(?,?,?,?) ON CONFLICT DO NOTHING', randomUUID(), user, profile, 'Saved'));
    };
    const session = async (user, res, status = 200) => {
        let profile = (await get('SELECT * FROM profiles WHERE user_id=? ORDER BY created_at LIMIT 1', user.id));
        if (!profile) {
            const id = randomUUID();
            (await run('INSERT INTO profiles(id,user_id,name,avatar_key) VALUES(?,?,?,?) ON CONFLICT(user_id,name) DO NOTHING', id, user.id, 'Main', profilePictures[randomInt(profilePictures.length)].key));
            profile = (await get('SELECT * FROM profiles WHERE user_id=? AND name=?', user.id, 'Main'));
        }
        (await ensureList(user.id, profile.id));
        const token = randomBytes(32).toString('base64url');
        // Waits for a password change under way, then only goes ahead if this is still the password that was checked.
        if (!await get('INSERT INTO sessions(id,user_id,profile_id,token_hash,expires_at) SELECT ?,id,?,?,? FROM users WHERE id=? AND password_hash=? FOR SHARE RETURNING id', randomUUID(), profile.id, digest(token), new Date(Date.now() + sessionDays * 86400000).toISOString(), user.id, user.password_hash))
            fail(401, 'Invalid email or password');
        await known.remember(res.req, user.email);
        res.status(status).json({ token, user: { id: user.id, email: user.email, created_at: user.created_at }, active_profile_id: profile.id });
    };
    const known = knownNetworks(db);
    addDesktopAuth(app, { db, sessionDays });
    const throttleAuth = authThrottle(db, known);
    const invites = addInvites(app, { db, publicOrigin });
    const verification = emailVerification({ app, db, session, invites, known, sendEmail: sendVerificationEmail });
    passwordReset({ app, db, session, known, hash: passwordHashers.hash, sendCode: sendResetCode, sendChanged: sendPasswordChanged });
    app.post('/api/auth/register', async (req, res) => {
        const body = credentials.parse(req.body);
        // Before the sign-in limits, so a mistyped invite can be corrected at once.
        const inviteId = await invites.check(req, res, body.email);
        await throttleAuth(req, res, body.email);
        if ((await get('SELECT id FROM users WHERE email=?', body.email)))
            fail(409, 'Email is already registered');
        await verification.admit(req, res, body.email);
        res.status(202).json(await verification.begin({ email: body.email, passwordHash: await passwordHashers.hash(body.password), inviteId }));
    });
    app.post('/api/auth/login', async (req, res) => {
        const body = credentials.parse(req.body);
        await throttleAuth(req, res, body.email);
        const user = (await get('SELECT * FROM users WHERE email=?', body.email));
        const right = await passwordHashers.verify(user?.password_hash ?? NO_ACCOUNT, body.password);
        if (!user || !right)
            fail(401, 'Invalid email or password');
        if (!user.email_verified_at) {
            await verification.admit(req, res, user.email);
            return res.status(202).json(await verification.begin({ email: user.email, passwordHash: user.password_hash, userId: user.id }));
        }
        (await session(user, res));
    });
    const addIntegrationManagement = addIntegrations(app, { db, publicOrigin, searchMedia: (userId, query, type) => searchIntegrationMedia(userId, query, type) });
    app.use('/api', async (req, _res, next) => {
        const token = req.headers.authorization?.replace(/^Bearer /, '');
        if (!token)
            return next(Object.assign(new Error('Sign in to continue'), { status: 401 }));
        // Resolve the session and the ownership of the requested profile in one round trip.
        const user = (await get('SELECT users.id,users.email,users.role,sessions.profile_id,sessions.expires_at AS session_expires_at,(SELECT profiles.id FROM profiles WHERE profiles.id=? AND profiles.user_id=users.id) AS owned_profile_id FROM sessions JOIN users ON users.id=sessions.user_id WHERE token_hash=? AND expires_at>? AND users.email_verified_at IS NOT NULL', req.get('X-Wadi-Profile') ?? null, digest(token), now()));
        if (!user)
            return next(Object.assign(new Error('Session expired'), { status: 401 }));
        req.user = user;
        req.tokenHash = digest(token);
        next();
    });
    app.use('/api', profileScope(get));
    app.use('/api/admin', requireAdmin);
    addAccountRoutes(app, db);
    addIntegrationManagement();
    addIntroDbRoutes(app, { db });
    invites.addManagement();
    app.get('/api/server-capabilities', (_req, res) => res.json({ conversion: false }));
    app.get('/api/auth/me', async (req, res) => {
        // Renew active sessions near expiry without writing on every request.
        const renewBefore = new Date(Date.now() + sessionDays * 86400000 / 2).toISOString();
        if (req.user.session_expires_at < renewBefore) {
            await run('UPDATE sessions SET expires_at=? WHERE token_hash=? AND expires_at<?', new Date(Date.now() + sessionDays * 86400000).toISOString(), req.tokenHash, renewBefore);
            // Someone who stays signed in for months can still sign in again here.
            await known.remember(req, req.user.email);
        }
        res.json({ id: req.user.id, email: req.user.email, active_profile_id: req.user.profile_id, role: req.user.role });
    });
    app.post('/api/auth/logout', async (req, res) => { (await run('DELETE FROM sessions WHERE token_hash=?', req.tokenHash)); res.sendStatus(204); });
    const ownProfile = async (req, id) => (await get('SELECT * FROM profiles WHERE id=? AND user_id=?', id, req.user.id)) ?? fail(404, 'Profile not found');
    app.get('/api/profiles/:id/playback-settings', async (req, res) => {
        await ownProfile(req, req.params.id);
        const row = await get('SELECT auto_playback_json AS value FROM user_settings WHERE user_id=? AND profile_id=?', req.user.id, req.params.id);
        const saved = row ? JSON.parse(row.value) : {};
        res.json({ settings: Object.keys(saved).length ? autoPlaybackSchema.parse(saved) : null });
    });
    app.put('/api/profiles/:id/playback-settings', async (req, res) => {
        await ownProfile(req, req.params.id);
        const value = autoPlaybackSchema.strict().parse(req.body);
        // Older apps leave out what they don't know. That is not a choice to change it.
        const unknown = ['preset', 'askStillWatching'].filter(key => !(key in req.body));
        if (unknown.length) {
            const row = await get('SELECT auto_playback_json AS value FROM user_settings WHERE user_id=? AND profile_id=?', req.user.id, req.params.id);
            const saved = row ? JSON.parse(row.value) : {};
            for (const key of unknown) value[key] = saved[key] ?? value[key];
        }
        if (value.enabled && value.cachedMode !== 'any' && !value.cachedIndicator.replace(/[\uFE0E\uFE0F]/g, '').trim()) fail(400, 'Enter a cached indicator');
        await run('INSERT INTO user_settings(user_id,profile_id,auto_playback_json) VALUES(?,?,?) ON CONFLICT(user_id,profile_id) DO UPDATE SET auto_playback_json=excluded.auto_playback_json,updated_at=wadi_now()', req.user.id, req.params.id, JSON.stringify(value));
        res.json({ settings: value });
    });
    app.delete('/api/profiles/:id/playback-settings', async (req, res) => {
        await ownProfile(req, req.params.id);
        await run("UPDATE user_settings SET auto_playback_json='{}',updated_at=wadi_now() WHERE user_id=? AND profile_id=?", req.user.id, req.params.id);
        res.json({ settings: null });
    });
    const subtitlePath = '/api/profiles/:id/subtitle-style';
    app.get(subtitlePath, async (req, res) => {
        await ownProfile(req, req.params.id);
        const row = await get('SELECT subtitle_style_json AS value FROM user_settings WHERE user_id=? AND profile_id=?', req.user.id, req.params.id);
        const saved = row ? JSON.parse(row.value) : {};
        res.json({ style: Object.keys(saved).length ? saved : null });
    });
    app.put(subtitlePath, async (req, res) => {
        await ownProfile(req, req.params.id);
        const value = subtitleStyleSchema.parse(req.body);
        await run('INSERT INTO user_settings(user_id,profile_id,subtitle_style_json) VALUES(?,?,?) ON CONFLICT(user_id,profile_id) DO UPDATE SET subtitle_style_json=excluded.subtitle_style_json,updated_at=wadi_now()', req.user.id, req.params.id, JSON.stringify(value));
        res.json({ style: value });
    });
    app.delete(subtitlePath, async (req, res) => {
        await ownProfile(req, req.params.id);
        await run("UPDATE user_settings SET subtitle_style_json='{}',updated_at=wadi_now() WHERE user_id=? AND profile_id=?", req.user.id, req.params.id);
        res.json({ style: null });
    });
    app.get('/api/profiles', async (req, res) => res.json({ items: (await all('SELECT * FROM profiles WHERE user_id=? ORDER BY created_at', req.user.id)) }));
    app.post('/api/profiles', async (req, res) => {
        const b = profileInput.parse(req.body);
        if ((await get('SELECT count(*) AS count FROM profiles WHERE user_id=?', req.user.id)).count >= MAX_PROFILES)
            fail(400, 'Profile limit reached');
        const id = randomUUID();
        (await run('INSERT INTO profiles(id,user_id,name,avatar_key,theme_color) VALUES(?,?,?,?,?)', id, req.user.id, b.name, b.avatar_key, b.theme_color ?? null));
        (await ensureList(req.user.id, id));
        res.status(201).json((await ownProfile(req, id)));
    });
    app.post('/api/profiles/select', async (req, res) => {
        const id = identity.parse(req.body.profile_id);
        (await ownProfile(req, id));
        (await run('UPDATE sessions SET profile_id=? WHERE token_hash=?', id, req.tokenHash));
        res.json({ active_profile_id: id });
    });
    app.put('/api/profiles/:id', async (req, res) => {
        (await ownProfile(req, req.params.id));
        const b = profileInput.parse(req.body);
        (await run("UPDATE profiles SET name=?,avatar_key=?,theme_color=?,updated_at=wadi_now() WHERE id=?", b.name, b.avatar_key, b.theme_color ?? null, req.params.id));
        res.json((await ownProfile(req, req.params.id)));
    });
    app.delete('/api/profiles/:id', async (req, res) => {
        (await ownProfile(req, req.params.id));
        const replacement = (await get('SELECT id FROM profiles WHERE user_id=? AND id<>? LIMIT 1', req.user.id, req.params.id));
        if (!replacement)
            fail(400, 'Cannot delete the last profile');
        (await run('UPDATE sessions SET profile_id=? WHERE user_id=? AND profile_id=?', replacement.id, req.user.id, req.params.id));
        (await run('DELETE FROM profiles WHERE id=?', req.params.id));
        res.sendStatus(204);
    });
    const listView = row => ({ ...row, is_default: row.name.toLowerCase() === 'saved' });
    const ownList = async (req, id) => (await get('SELECT id,name,description,created_at,updated_at FROM lists WHERE id=? AND user_id=? AND profile_id=?', id, req.user.id, req.user.profile_id)) ?? fail(404, 'List not found');
    app.get('/api/lists', async (req, res) => {
        const read = async () => (await all('SELECT id,name,description,created_at,updated_at FROM lists WHERE user_id=? AND profile_id=? ORDER BY updated_at DESC', req.user.id, req.user.profile_id)).map(listView);
        let items = await read();
        if (!items.some(list => list.is_default)) { await ensureList(req.user.id, req.user.profile_id); items = await read(); }
        res.json({ items });
    });
    // Saved is identified by its name, so a second one could never be renamed or deleted.
    const listBody = body => {
        const b = listInput.parse(body);
        if (b.name.toLowerCase() === 'saved') fail(409, 'You already have a list with that name.');
        return b;
    };
    app.post('/api/lists', async (req, res) => {
        const b = listBody(req.body), id = randomUUID();
        (await run('INSERT INTO lists(id,user_id,profile_id,name,description) VALUES(?,?,?,?,?)', id, req.user.id, req.user.profile_id, b.name, b.description ?? null));
        res.status(201).json(listView((await ownList(req, id))));
    });
    for (const method of ['put', 'delete'])
        app[method]('/api/lists/:id', async (req, res) => {
            const list = (await ownList(req, req.params.id));
            if (listView(list).is_default)
                fail(400, 'The Saved list cannot be changed');
            if (method === 'delete') {
                (await run('DELETE FROM lists WHERE id=?', list.id));
                return res.sendStatus(204);
            }
            const b = listBody(req.body);
            (await run("UPDATE lists SET name=?,description=?,updated_at=wadi_now() WHERE id=?", b.name, b.description ?? null, list.id));
            res.json(listView((await ownList(req, list.id))));
        });
    const itemView = ({ meta_json, user_id, profile_id, ...row }) => ({ ...row, meta: meta_json ? JSON.parse(meta_json) : null });
    app.get('/api/lists/:id/items', async (req, res) => {
        (await ownList(req, req.params.id));
        // Saved metadata can hold every episode of a series; lists only show the summary columns.
        res.json({ items: (await all('SELECT id,list_id,addon_id,media_type,media_id,video_id,title,poster,release_info,created_at FROM list_items WHERE list_id=? ORDER BY created_at DESC', req.params.id)).map(itemView) });
    });
    app.post('/api/lists/:id/items', async (req, res) => {
        (await ownList(req, req.params.id));
        const b = z.object({ media_type: identity, media_id: identity, title: identity, video_id: identity.nullable().optional(), addon_id: z.string().nullable().optional(), poster: z.string().nullable().optional(), release_info: z.string().nullable().optional(), meta: z.unknown().optional() }).parse(req.body);
        const existing = (await get("SELECT id FROM list_items WHERE list_id=? AND media_type=? AND media_id=? AND COALESCE(video_id,'')=?", req.params.id, b.media_type, b.media_id, b.video_id ?? ''));
        const id = existing?.id ?? randomUUID();
        if (!existing)
            (await run('INSERT INTO list_items(id,list_id,user_id,profile_id,addon_id,media_type,media_id,video_id,title,poster,release_info,meta_json) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)', id, req.params.id, req.user.id, req.user.profile_id, b.addon_id ?? null, b.media_type, b.media_id, b.video_id ?? null, b.title, b.poster ?? null, b.release_info ?? null, b.meta ? JSON.stringify(b.meta) : null));
        res.status(201).json(itemView((await get('SELECT * FROM list_items WHERE id=?', id))));
    });
    app.delete('/api/lists/:id/items/:item', async (req, res) => { (await ownList(req, req.params.id)); (await run('DELETE FROM list_items WHERE id=? AND list_id=?', req.params.item, req.params.id)); res.sendStatus(204); });
    const watchView = row => {
        const { media_type, media_id, video_id, watched, position_seconds, duration_seconds, updated_at } = row;
        return { media_type, media_id, video_id, watched: Boolean(watched), position_seconds, duration_seconds, updated_at };
    };
    const watch = async (req, type, id, video) => (await get("SELECT * FROM watch_states WHERE user_id=? AND profile_id=? AND media_type=? AND media_id=? AND COALESCE(video_id,'')=?", req.user.id, req.user.profile_id, type, id, video ?? '')) ?? { media_type: type, media_id: id, video_id: video ?? null, watched: false, position_seconds: 0, duration_seconds: null, updated_at: null };
    app.get('/api/watch-state/:type/:id', async (req, res) => res.json(watchView((await watch(req, req.params.type, req.params.id, req.query.video_id)))));
    app.get('/api/watch-data/:type/:id', async (req, res) => res.json({ media_type: req.params.type, media_id: req.params.id, items: (await all('SELECT * FROM watch_states WHERE user_id=? AND profile_id=? AND media_type=? AND media_id=?', req.user.id, req.user.profile_id, req.params.type, req.params.id)).map(watchView) }));
    for (const route of ['watch-state', 'watch-progress'])
        app.put(`/api/${route}`, async (req, res) => {
            const common = z.object({ media_type: identity, media_id: identity, video_id: identity.nullable().optional() });
            const b = (route === 'watch-state' ? common.extend({ watched: z.boolean(), position_seconds: z.number().int().nonnegative().optional() }) : common.extend({ position_seconds: z.number().int().nonnegative(), duration_seconds: z.number().int().positive().nullable().optional(), ignore_start_seconds: z.number().int().min(0).max(300).default(0), finish_remaining_seconds: z.number().int().min(0).max(600).default(0) })).parse(req.body);
            res.json(watchView(await db.transaction(async tx => {
                // Writing the row, even as it was, holds it: a save that overlaps waits here and then sees what this one saved.
                const previous = await tx.get("INSERT INTO watch_states(id,user_id,profile_id,media_type,media_id,video_id) VALUES(?,?,?,?,?,?) ON CONFLICT(user_id,profile_id,media_type,media_id,COALESCE(video_id,'')) DO UPDATE SET media_id=excluded.media_id RETURNING *", randomUUID(), req.user.id, req.user.profile_id, b.media_type, b.media_id, b.video_id ?? null);
                const rawPosition = b.position_seconds ?? previous.position_seconds, duration = b.duration_seconds ?? previous.duration_seconds;
                const finished = duration && rawPosition >= Math.max(duration / 2, duration - (b.finish_remaining_seconds ?? 0));
                // A finished title marked unwatched starts over instead of returning to Continue Watching at its credits.
                const restart = b.watched === false && previous.watched && b.position_seconds === undefined && duration && rawPosition >= duration * 0.9;
                const position = restart || (route === 'watch-progress' && !finished && rawPosition < (b.ignore_start_seconds ?? 0)) ? 0 : rawPosition;
                const watched = b.watched ?? (finished ? true : previous.watched);
                return tx.get(`UPDATE watch_states SET watched=?,position_seconds=?,duration_seconds=?,updated_at=?${route === 'watch-progress' ? ',dismissed_at=NULL' : ''} WHERE id=? RETURNING *`, Number(watched), position, duration, now(), previous.id);
            })));
        });
    app.put('/api/continue-watching/dismissed', async (req, res) => {
        const b = z.object({ media_type: identity, media_id: identity, video_id: identity.nullable().optional(), dismissed: z.boolean() }).parse(req.body);
        (await run("UPDATE watch_states SET dismissed_at=? WHERE user_id=? AND profile_id=? AND media_type=? AND media_id=? AND COALESCE(video_id,'')=?", b.dismissed ? now() : null, req.user.id, req.user.profile_id, b.media_type, b.media_id, b.video_id ?? ''));
        res.sendStatus(204);
    });
    app.get('/api/continue-watching', async (req, res) => res.json({ items: (await all('SELECT * FROM watch_states WHERE user_id=? AND profile_id=? AND watched=0 AND position_seconds>0 AND dismissed_at IS NULL ORDER BY updated_at DESC LIMIT ?', req.user.id, req.user.profile_id, Math.max(1, Math.min(100, Math.floor(Number(req.query.limit)) || 20)))).map(watchView) }));
    const emptyPage = () => ({ order: [], hidden: [] }), settingSchemas = {};
    const defaults = { subtitles_enabled: true, subtitle_language: null, subtitle_delay_seconds: 0, subtitle_size: 1.15, subtitle_position: 0, subtitle_text_color: '#FFFFFF', subtitle_background_color: '#000000', subtitle_background_opacity: 0, subtitle_outline_width: 1.5, subtitle_outline_color: '#000000', subtitle_outline_style: 'outline', subtitle_font_family: 'sans-serif', subtitle_offset_x: 0, subtitle_offset_y: 0, playback_speed: 1, preferred_audio_language: null, preferred_audio_track_id: null };
    for (const [route, column, fallback, schema] of [
        ['browse-layout', 'browse_layout_json', { pages: { home: emptyPage() } }, z.object({ newEpisodes: z.object({ showBadges: z.boolean(), showCalendar: z.boolean().default(true), days: z.number().int().min(1).max(90), includeSpecials: z.boolean(), listId: z.string().max(512) }).optional(), hero: z.object({ hidden: z.boolean(), source: z.string().max(512), rotate: z.boolean(), sources: z.array(z.object({ key: z.string().max(512), on: z.boolean() })).max(200).optional(), keepRows: z.boolean().optional() }).optional(), madeForYou: madeForYouSchema.optional(), pages: z.object(Object.fromEntries(['home'].map(key => [key, z.object({ order: z.array(identity).default([]), hidden: z.array(identity).default([]), catalogModes: z.record(z.string(), z.enum(["combined", "movie", "series"])).optional() }).default(emptyPage())]))).default({}) })],
        ['playback', 'playback_prefs_json', { stream_action: 'internal', external_player_preset: 'vlc', external_player_template: 'vlc://{url}' }, z.object({ stream_action: z.enum(['internal', 'copy', 'external']), external_player_preset: z.enum(['choose','vlc','mpv','iina','mxplayer','justplayer','outplayer','moonplayer','cineultra','infuse','vidhub','m3u','custom']).optional(), external_player_template: z.string().refine(v => /^[a-z][a-z\d+.-]*:/i.test(v) && v.includes('{url}') && !/^(javascript|data|vbscript|file|shell|powershell|cmd|ms-settings):/i.test(v)) })],
    ]) {
        settingSchemas[route] = schema;
        app.get(`/api/settings/${route}`, async (req, res) => {
            const row = (await get(`SELECT ${column} AS value FROM user_settings WHERE user_id=? AND profile_id=?`, req.user.id, req.user.profile_id));
            const saved = row ? JSON.parse(row.value) : {};
            res.json(route === 'browse-layout' ? schema.parse(Object.keys(saved).length ? saved : fallback) : Object.keys(saved).length ? saved : fallback);
        });
        app.put(`/api/settings/${route}`, async (req, res) => {
            const value = schema.parse(req.body);
            if (route === 'browse-layout' && !value.madeForYou) {
                // Apps from before these switches save the layout without them. That is not a choice to turn them back on.
                const row = await get('SELECT browse_layout_json AS value FROM user_settings WHERE user_id=? AND profile_id=?', req.user.id, req.user.profile_id);
                const { madeForYou } = row ? JSON.parse(row.value) : {};
                if (madeForYou) value.madeForYou = madeForYou;
            }
            (await run(`INSERT INTO user_settings(user_id,profile_id,${column}) VALUES(?,?,?) ON CONFLICT(user_id,profile_id) DO UPDATE SET ${column}=excluded.${column},updated_at=wadi_now()`, req.user.id, req.user.profile_id, JSON.stringify(value)));
            res.json(value);
        });
    }
    const prefsSchema = z.object(Object.fromEntries(Object.entries(defaults).map(([key, value]) => [key, (value === null ? z.string().nullable() : typeof value === 'number' ? z.number().finite() : typeof value === 'boolean' ? z.boolean() : z.string().max(100)).optional()])))
        .refine(({ subtitle_outline_width: width = 0 }) => width >= 0 && width <= 6, 'Outline width must be between 0 and 6').refine(({ playback_speed: speed = 1 }) => speed >= 0.25 && speed <= 4, 'Playback speed must be between 0.25 and 4');
    for (const route of ['/api/settings/player-defaults', '/api/settings/player-override/:type/:id']) {
        app.get(route, async (req, res) => {
            const row = (await get('SELECT value FROM player_settings WHERE profile_id=? AND media_type=? AND media_id=?', req.user.profile_id, req.params.type ?? '', req.params.id ?? ''));
            res.json({ ...(req.params.id ? {} : defaults), ...(row ? JSON.parse(row.value) : {}) });
        });
        app.put(route, async (req, res) => {
            const value = prefsSchema.parse(req.body);
            const prior = (await get('SELECT value FROM player_settings WHERE profile_id=? AND media_type=? AND media_id=?', req.user.profile_id, req.params.type ?? '', req.params.id ?? ''));
            const merged = { ...(prior ? JSON.parse(prior.value) : {}), ...value };
            (await run('INSERT INTO player_settings(profile_id,media_type,media_id,value) VALUES(?,?,?,?) ON CONFLICT(profile_id,media_type,media_id) DO UPDATE SET value=excluded.value', req.user.profile_id, req.params.type ?? '', req.params.id ?? '', JSON.stringify(merged)));
            res.json({ ...(req.params.id ? {} : defaults), ...merged });
        });
    }
    const httpUrl = input => {
        let url;
        try {
            url = new URL(input);
        }
        catch {
            fail(400, 'Invalid URL');
        }
        if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password)
            fail(400, 'Use an HTTP or HTTPS URL without credentials');
        return url;
    };
    const manifestUrl = source => {
        let url;
        if (/^ip[fn]s:\/\//.test(source)) {
            const parsed = new URL(source);
            url = httpUrl(`${process.env.IPFS_GATEWAY ?? 'https://ipfs.io'}/${parsed.protocol.slice(0, -1)}/${parsed.host}${parsed.pathname}`);
        }
        else
            url = httpUrl(source.replace(/^stremio:/, 'https:'));
        url.pathname = url.pathname.replace(/\/$/, '').replace(/\/manifest.json$/, '') + '/manifest.json';
        return url;
    };
    const fetchJson = (url, timeoutMs) => fetchAddonJson(url, { allowPrivate: allowPrivateAddons, timeoutMs });
    const manifestSchema = z.object({ id: identity, name: identity, version: identity, resources: z.array(z.union([identity, z.object({ name: identity, types: z.array(identity).default([]), idPrefixes: z.array(identity).default([]) }).passthrough()])).min(1), types: z.array(identity).default([]), idPrefixes: z.array(identity).default([]), catalogs: z.array(z.object({ id: identity, type: identity }).passthrough()).default([]) }).passthrough();
    const readManifest = async source => manifestSchema.parse(await fetchJson(manifestUrl(source)));
    const transportOf = source => /^ip[fn]s:/.test(source) ? 'ipfs' : /\/stremio\/v1\/?$/.test(source) ? 'legacy' : 'http';
    const addonView = ({ manifest_json, config_json, user_id, ...row }) => ({ ...row, manifest: manifestSchema.parse(JSON.parse(manifest_json)), config: config_json ? JSON.parse(config_json) : null });
    const userAddons = async (req) => (await all('SELECT * FROM addons WHERE user_id=? ORDER BY sort_order, installed_at, id', req.user.id)).map(addonView);
    const ownAddon = async (req, id) => addonView((await get('SELECT * FROM addons WHERE id=? AND user_id=?', id, req.user.id)) ?? fail(404, 'Addon not found'));
    // Write only when an addon starts or stops failing. A 404 is an answer, not a failure.
    const recordAddonResults = async results => {
        const changed = results.map(([addon, error]) => ({ addon, failure: error && error.upstreamStatus !== 404 ? error.message : null }))
            .filter(({ addon, failure }) => failure !== (addon.last_error ?? null));
        if (!changed.length) return;
        // One trip for all of them. Requests that finish together would write the same thing, so whoever is second leaves it.
        await run(`WITH changed AS (SELECT addons.id, result.error FROM addons JOIN unnest(?::text[], ?::text[]) AS result(id, error) ON addons.id=result.id
            WHERE addons.last_error IS DISTINCT FROM result.error FOR UPDATE OF addons SKIP LOCKED)
            UPDATE addons SET last_failed_at=CASE WHEN changed.error IS NULL THEN NULL ELSE ? END, last_error=changed.error FROM changed WHERE addons.id=changed.id`,
            changed.map(({ addon }) => addon.id), changed.map(({ failure }) => failure), now());
    };
    app.get('/api/addons', async (req, res) => res.json({ items: (await userAddons(req)) }));
    app.put('/api/addons/order', async (req, res) => {
        const ids = z.object({ ids: z.array(identity).max(200) }).parse(req.body).ids;
        const owned = (await all('SELECT id FROM addons WHERE user_id=?', req.user.id)).map(addon => addon.id);
        if (ids.length !== owned.length || new Set(ids).size !== ids.length || ids.some(id => !owned.includes(id)))
            fail(400, 'Order must contain each installed addon exactly once');
        await db.transaction(async (tx) => {
            for (const [position, id] of ids.entries())
                await tx.run('UPDATE addons SET sort_order=? WHERE id=? AND user_id=?', position, id, req.user.id);
        });
        res.json({ items: (await userAddons(req)) });
    });
    for (const action of ['preview', 'install'])
        app.post(`/api/addons/${action}`, async (req, res) => {
            const source = addonSource.parse(req.body.url), url = manifestUrl(source);
            const manifest = await readManifest(source), transport = transportOf(source);
            const existing = (await get('SELECT id FROM addons WHERE user_id=? AND source_url=?', req.user.id, source));
            if (action === 'preview')
                return res.json({ source_url: source, transport, manifest, favicon_url: manifest.logo ?? new URL('/favicon.ico', url).href, installed_addon_id: existing?.id ?? null });
            const id = existing?.id ?? randomUUID();
            (await run("INSERT INTO addons(id,user_id,source_url,transport,manifest_json,sort_order) VALUES(?,?,?,?,?,(SELECT COALESCE(MAX(sort_order),-1)+1 FROM addons)) ON CONFLICT(user_id,source_url) DO UPDATE SET manifest_json=excluded.manifest_json,transport=excluded.transport,last_failed_at=NULL,last_error=NULL,updated_at=wadi_now()", id, req.user.id, source, transport, JSON.stringify(manifest)));
            res.status(201).json((await ownAddon(req, id)));
        });
    app.get('/api/addons/:id', async (req, res) => res.json((await ownAddon(req, req.params.id))));
    app.delete('/api/addons/:id', async (req, res) => { (await ownAddon(req, req.params.id)); (await run('DELETE FROM addons WHERE id=?', req.params.id)); res.sendStatus(204); });
    app.post('/api/addons/:id/check', async (req, res) => {
        const addon = await ownAddon(req, req.params.id);
        let error = null;
        try { await readManifest(addon.source_url); }
        catch (caught) {
            error = caught instanceof z.ZodError ? new Error('The addon sent an unexpected answer.') : caught;
            if (error === caught) ignoreExpected(caught);
        }
        // Asking for the addon itself, so even a 404 means it is not there.
        await recordAddonResults([[addon, error && { message: error.message }]]);
        res.json(await ownAddon(req, addon.id));
    });
    app.post('/api/addons/:id/configure', async (req, res) => { (await ownAddon(req, req.params.id)); (await run("UPDATE addons SET config_json=?,updated_at=wadi_now() WHERE id=?", JSON.stringify(req.body), req.params.id)); res.json((await ownAddon(req, req.params.id))); });
    async function searchIntegrationMedia(userId, query, type) {
        const addons = await userAddons({ user: { id: userId } });
        const catalogs = addons.flatMap(addon => addon.manifest.catalogs.filter(c => c.type === type && Array.isArray(c.extra) && c.extra.some(e => e?.name === 'search')).map(catalog => ({ addon, catalog }))).slice(0, 10);
        const results = await Promise.allSettled(catalogs.map(async ({ addon, catalog }) => {
            const url = manifestUrl(addon.source_url);
            const extras = new URLSearchParams({ search: query });
            url.pathname = url.pathname.replace(/\/manifest.json$/, '') + '/catalog/' + encodeURIComponent(type) + '/' + encodeURIComponent(catalog.id) + (addon.transport === 'legacy' ? '' : '/' + extras) + '.json';
            if (addon.transport === 'legacy') url.searchParams.set('search', query);
            if (addon.config) url.searchParams.set('config', JSON.stringify(addon.config));
            const response = await fetchJson(url);
            return Array.isArray(response?.metas) ? response.metas.slice(0, 50).flatMap(meta => typeof meta.id === 'string' && typeof meta.name === 'string' ? [{ media_id: meta.id.slice(0,512), media_type: type, title: meta.name.slice(0,512), ...(typeof meta.poster === 'string' && /^https:\/\//.test(meta.poster) ? { poster: meta.poster.slice(0,2048) } : {}), ...(typeof meta.releaseInfo === 'string' ? { release_info: meta.releaseInfo.slice(0,100) } : {}) }] : []) : [];
        }));
        for (const { reason } of results) if (reason) ignoreExpected(reason);
        const seen = new Set();
        return { items: results.flatMap(result => result.status === 'fulfilled' ? result.value : []).filter(item => !seen.has(item.media_id) && seen.add(item.media_id)).slice(0,100), unavailable_catalogs: results.filter(r => r.status === 'rejected').length, searched_catalogs: catalogs.length };
    }
    app.get('/api/catalogs', async (req, res) => res.json({ items: (await userAddons(req)).flatMap(a => a.manifest.catalogs.map(catalog => ({ addon_id: a.id, addon_name: a.manifest.name, catalog }))) }));
    const addonResource = kind => async (addon, type, id, timeoutMs, extras) => {
        const url = manifestUrl(addon.source_url), more = new URLSearchParams(extras);
        url.pathname = url.pathname.replace(/\/manifest.json$/, '') + `/${kind}/${encodeURIComponent(type)}/${encodeURIComponent(id)}${more.size && addon.transport !== 'legacy' ? `/${more}` : ''}.json`;
        if (addon.transport === 'legacy') more.forEach((value, key) => url.searchParams.set(key, value));
        if (addon.config) url.searchParams.set('config', JSON.stringify(addon.config));
        return fetchJson(url, timeoutMs);
    };
    const fetchMetadata = addonResource('meta');
    addEpisodeRoutes(app, { db, userAddons, fetchMetadata });
    // Background work gives up on a slow addon sooner than a viewer's own request does.
    const titles = library({ db, userAddons, fetchMetadata: (...args) => fetchMetadata(...args, 5000), fetchCatalog: (addon, type, id, extras) => addonResource('catalog')(addon, type, id, 5000, extras) });
    const picks = addPickRoutes(app, { db, titles });
    addChannelRoutes(app, { db, titles, picks, userAddons });
    const savedList = async (user, profile) => { await ensureList(user, profile); return (await get("SELECT id FROM lists WHERE user_id=? AND profile_id=? AND lower(name)='saved'", user, profile)).id; };
    const { admit } = addImportRoutes(app, { db, titles, userAddons, savedList, readManifest, transport: transportOf });
    addRestoreRoutes(app, { db, admit, allowPrivate: allowPrivateAddons, schemas: { profile: profileInput, layout: settingSchemas['browse-layout'], playback: settingSchemas.playback, automatic: autoPlaybackSchema, subtitles: subtitleStyleSchema, player: prefsSchema } });
    for (const [route, kind] of [['catalog', 'catalog'], ['meta', 'meta'], ['streams', 'stream'], ['subtitles', 'subtitles']])
        app.get(`/api/${route}/:type/:id`, async (req, res) => {
            const { type, id } = req.params;
            const addons = (await userAddons(req)).filter(a => !req.query.addon_id || a.id === req.query.addon_id).filter(a => kind === 'catalog' ? a.manifest.catalogs.some(c => c.id === id && c.type === type) : a.manifest.resources.some(r => {
                const name = typeof r === 'string' ? r : r.name;
                const types = typeof r === 'string' ? a.manifest.types : r.types;
                const prefixes = typeof r === 'string' ? a.manifest.idPrefixes : r.idPrefixes;
                return name === kind && types.includes(type) && (!prefixes.length || prefixes.some(prefix => id.startsWith(prefix)));
            }));
            const results = await Promise.allSettled(addons.map(async (a) => {
                const extras = Object.entries(req.query).filter(([key, value]) => key !== 'addon_id' && typeof value === 'string').sort(([a], [b]) => a.localeCompare(b));
                return { addon_id: a.id, response: await addonResource(kind)(a, type, id, undefined, extras) };
            }));
            for (const { reason } of results) if (reason) ignoreExpected(reason);
            await recordAddonResults(results.map((result, index) => [addons[index], result.reason])).catch(ignoreExpected);
            if (Buffer.byteLength(JSON.stringify(results)) > 4 * 1024 * 1024) fail(502, 'Combined addon response is too large. Reduce installed addons or narrow the query.');
            res.json({ responses: results.flatMap(r => r.status === 'fulfilled' ? [r.value] : []), errors: results.flatMap((r, i) => r.status === 'rejected' ? [{ addon_id: addons[i].id, error: r.reason.message }] : []) });
        });
    app.use((err, req, res, _next) => {
        if (res.headersSent) {
            logFault(err, { event: 'answer cut short', status: res.statusCode });
            return res.destroy(err);
        }
        const status = err instanceof z.ZodError ? 400 : err.status ?? ((err.code === '23505' || String(err.code).includes('CONSTRAINT') || [19, 1555, 2067].includes(err.errcode)) ? 409 : 500);
        const message = status === 500 ? 'Server error'
            : err instanceof z.ZodError ? err.issues.map(issue => [issue.path.join('.'), issue.message].filter(Boolean).join(': ')).join('; ')
            : err.code === '23505' ? ({ lists: 'You already have a list with that name.', profiles: 'You already have a profile with that name.' }[err.table] ?? 'That already exists.')
            : err.message;
        // 502 is only ever an addon's failure.
        const fault = status >= 500 && status !== 502;
        if (fault) logFault(err, { status });
        res.status(status).json({ error: message, ...(fault ? { request_id: req.id } : {}), ...(err.code === 'ADDON_PROVIDER_ERROR' || err.code?.startsWith?.('INVITE_') ? { code: err.code } : {}) });
    });
    return { app, db };
}
