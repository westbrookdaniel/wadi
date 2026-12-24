import { testDatabase } from './test-database.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { profilePictures } from '../shared/avatars.js';
import { createApp } from './main.js';

async function start(server) { server.listen(0, '127.0.0.1'); await once(server, 'listening'); return `http://127.0.0.1:${server.address().port}`; }
test('Node API preserves auth, profile isolation, lists, progress, addons without cloud video proxying', async t => {
 let sentCode;
 const { app, db } = createApp({ database: await testDatabase(t), allowPrivateAddons: true, sendVerificationEmail: async ({code}) => { sentCode=code; } });
 const server = createServer(app), base = await start(server);
 t.after(async () => { server.closeAllConnections(); server.close(); await db.close(); });
 const media = Buffer.from('0123456789abcdefghijklmnopqrstuvwxyz');
 const upstream = createServer((req,res) => {
  if (req.url === '/manifest.json' || req.url === '/other/manifest.json') return res.end(JSON.stringify({id:'fixture',name:'Fixture',version:'1',resources:['catalog','meta','stream'],types:['movie'],catalogs:[{id:'test',type:'movie'}]}));
  if (req.url === '/other/catalog/movie/test.json') return res.end(JSON.stringify({metas:[{id:'other:film',type:'movie',name:'Other film'}]}));
  if (req.url === '/catalog/movie/test/genre=Action&skip=100.json') return res.end(JSON.stringify({metas:[{id:'page:film',type:'movie',name:'Next page film'}]}));
  if (req.url === '/catalog/movie/test.json') return res.end(JSON.stringify({metas:[{id:'test:film',type:'movie',name:'Test film'}]}));
  if (req.url === '/other/stream/movie/independent.json') return;
  if (req.url === '/stream/movie/independent.json') return res.end(JSON.stringify({streams:[{url:`${fixture}/fast.mp4`}]}));
  if (req.url === '/stream/movie/test%3Afilm.json') return res.end(JSON.stringify({streams:[{url:`${fixture}/media.mp4`}]}));
  if (req.url === '/media.mp4') {
   res.setHeader('Content-Type','video/mp4'); res.setHeader('Accept-Ranges','bytes');
   const range = req.headers.range?.match(/^bytes=(\d+)-(\d*)$/);
   if(range) { const start=Number(range[1]), end=range[2]?Number(range[2]):media.length-1;
    if(start>=media.length) {res.writeHead(416,{'Content-Range':`bytes */${media.length}`});return res.end();}
    res.writeHead(206,{'Content-Range':`bytes ${start}-${end}/${media.length}`,'Content-Length':end-start+1});return res.end(media.subarray(start,end+1));
   } res.setHeader('Content-Length',media.length); return res.end(media);
  } res.writeHead(404);res.end();
 });
 const fixture = await start(upstream); t.after(()=>{upstream.closeAllConnections();upstream.close();});
 let token;
 async function request(path, method='GET', body, expected=200) {
  const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:body===undefined?undefined:JSON.stringify(body)});
  const text=await response.text(); assert.equal(response.status,expected,`${method} ${path}: ${text}`);return text?JSON.parse(text):null;
 }
 await request('/api/auth/me','GET',undefined,401);
 const pending=await request('/api/auth/register','POST',{email:'test@example.com',password:'test-password'},202);
 const auth=await request('/api/auth/verify-email','POST',{challenge:pending.challenge,code:sentCode});token=auth.token;
 const [first]=(await request('/api/profiles')).items;assert.ok(profilePictures.some(({key})=>key===first.avatar_key),`a new account starts with a picture, not ${first.avatar_key}`);
 const shortExpiry = new Date(Date.now() + 60000).toISOString();
 await db.run('UPDATE sessions SET expires_at=? WHERE user_id=?', shortExpiry, auth.user.id);
 assert.equal((await request('/api/auth/me')).id,auth.user.id);
 const renewed = await db.get('SELECT expires_at FROM sessions WHERE user_id=?', auth.user.id);
 assert.ok(Date.parse(renewed.expires_at) > Date.now() + 20 * 86400000, 'active session renews near expiry');
 await request('/api/auth/login','POST',{email:'test@example.com',password:'test-password'});assert.deepEqual((await request('/api/profiles')).items,[first],'and keeps it');
 const saved=(await request('/api/lists')).items[0];assert.equal(saved.is_default,true);
 await request(`/api/lists/${saved.id}`,'DELETE',undefined,400);
 await request(`/api/lists/${saved.id}/items`,'POST',{media_type:'movie',media_id:'test:film',title:'Film',meta:{name:'Film',videos:['episode']}},201);
 const savedItems=(await request(`/api/lists/${saved.id}/items`)).items;
 assert.equal(savedItems.length,1);assert.equal(savedItems[0].title,'Film');assert.equal(savedItems[0].meta,null,'lists leave out stored metadata');
 assert.match((await db.get('SELECT meta_json FROM list_items WHERE id=?',savedItems[0].id)).meta_json,/episode/);
 await request('/api/watch-progress','PUT',{media_type:'movie',media_id:'test:film',position_seconds:12,duration_seconds:60});
 assert.equal((await request('/api/continue-watching')).items[0].position_seconds,12);
 const timing = {media_type:'series',media_id:'timing:test',video_id:'ep:1',duration_seconds:3600,ignore_start_seconds:15,finish_remaining_seconds:120};
 const timingProgress = position_seconds => request('/api/watch-progress','PUT',{...timing,position_seconds});
 assert.equal((await timingProgress(14)).position_seconds,0);
 assert.equal((await request('/api/continue-watching')).items.length,1);
 assert.equal((await timingProgress(15)).position_seconds,15);
 assert.equal((await request('/api/continue-watching')).items.length,2);
 assert.equal((await timingProgress(3479)).watched,false);
 assert.equal((await timingProgress(3480)).watched,true);
 assert.equal((await request('/api/continue-watching')).items.length,1);
 assert.equal((await timingProgress(100)).watched,true, 'later saves preserve completed status');
 const short = {...timing,video_id:'short',duration_seconds:60};
 assert.equal((await request('/api/watch-progress','PUT',{...short,position_seconds:29})).watched,false);
 assert.equal((await request('/api/watch-progress','PUT',{...short,position_seconds:30})).watched,true);
 const unknown = {...timing,video_id:'unknown',duration_seconds:null};
 assert.equal((await request('/api/watch-progress','PUT',{...unknown,position_seconds:14})).watched,false);
 assert.equal((await request('/api/watch-progress','PUT',{...unknown,position_seconds:14})).position_seconds,0);
 await request('/api/watch-progress','PUT',{...timing,position_seconds:5,finish_remaining_seconds:601},400);

 const profile=await request('/api/profiles','POST',{name:'Second'},201);
 await request('/api/profiles/select','POST',{profile_id:profile.id});
 await request(`/api/lists/${saved.id}/items`,'GET',undefined,404);
 assert.equal((await request('/api/continue-watching')).items.length,0);
 await request('/api/profiles/select','POST',{profile_id:auth.active_profile_id});
 assert.equal((await request('/api/continue-watching')).items.length,1);
 await request('/api/addons/install','POST',{url:fixture+'/manifest.json'},201);
 const firstAddon = (await request('/api/addons')).items[0];
 await request('/api/addons/install','POST',{url:fixture+'/other/manifest.json'},201);
 const secondAddon = (await request('/api/addons')).items[1];
 await request('/api/addons/order','PUT',{ids:[secondAddon.id,firstAddon.id]});
 assert.deepEqual((await request('/api/addons')).items.map(addon=>addon.id),[secondAddon.id,firstAddon.id]);
 await request('/api/addons/order','PUT',{ids:[firstAddon.id,firstAddon.id]},400);
 await request('/api/addons/order','PUT',{ids:[firstAddon.id,'foreign']},400);
 await request('/api/addons/order','PUT',{ids:[]},400);
 await request(`/api/profiles/${profile.id}`,'PUT',{name:'Second',avatar_key:fixture+'/avatar.png'});
 assert.equal((await request('/api/profiles')).items.find(item=>item.id===profile.id).avatar_key,fixture+'/avatar.png');
 await request(`/api/profiles/${profile.id}`,'PUT',{name:'Second',avatar_key:'avatar-swamp-monster'});
 assert.equal((await request('/api/profiles')).items.find(item=>item.id===profile.id).avatar_key,'avatar-swamp-monster');
 for(const avatar_key of ['javascript:alert(1)','avatar-zebra','avatar-7','avatar-','camel','avatar-camel/../../x','https://user:pass@example.test/a.png']) for(const [path,method] of [[`/api/profiles/${profile.id}`,'PUT'],['/api/profiles','POST']]) await request(path,method,{name:'Third',avatar_key},400);
 const layout = {pages:{home:{order:[],hidden:[],catalogModes:{popular:'series'}},movies:{order:[],hidden:[]},series:{order:[],hidden:[]}}};
 await request('/api/settings/browse-layout','PUT',layout);
 assert.equal((await request('/api/settings/browse-layout')).pages.home.catalogModes.popular,'series');
 assert.equal((await request('/api/catalogs')).items[0].catalog.id,'test');
 assert.equal((await request('/api/catalog/movie/test')).responses.length,2);
 const scoped=await request(`/api/catalog/movie/test?addon_id=${firstAddon.id}`);
 assert.deepEqual(scoped.responses.map(item=>item.addon_id),[firstAddon.id]);
 assert.equal(scoped.responses[0].response.metas[0].name,'Test film');
 assert.equal((await request(`/api/catalog/movie/test?addon_id=${secondAddon.id}`)).responses[0].response.metas[0].name,'Other film');
 assert.equal((await request(`/api/catalog/movie/test?addon_id=${firstAddon.id}&genre=Action&skip=100`)).responses[0].response.metas[0].name,'Next page film');
 assert.equal((await request('/api/catalog/movie/test?addon_id=foreign')).responses.length,0);
 assert.deepEqual(Object.keys((await request('/api/settings/browse-layout')).pages),['home']);
 const streams=await request('/api/streams/movie/test%3Afilm');assert.equal(streams.responses[0].response.streams[0].url,fixture+'/media.mp4');
 // A scoped request must not query or wait for the other (hung) addon.
 const fast = await Promise.race([
  request(`/api/streams/movie/independent?addon_id=${firstAddon.id}`),
  new Promise((_,reject)=>{ const timer=setTimeout(()=>reject(new Error('Fast addon blocked by another addon')),1000);timer.unref(); }),
 ]);
 assert.deepEqual(fast.responses.map(item=>item.addon_id),[firstAddon.id]);
 assert.equal(fast.responses[0].response.streams[0].url,fixture+'/fast.mp4');
 assert.equal((await request('/api/streams/movie/independent?addon_id=foreign')).responses.length,0);
 const proxy=base+'/api/stream-proxy?url='+encodeURIComponent(fixture+'/media.mp4');
 assert.equal((await fetch(proxy,{headers:{Authorization:`Bearer ${token}`}})).status,404);
 assert.equal((await request('/api/server-capabilities')).conversion,false);
 await request('/api/settings/player-defaults','PUT',{playback_speed:1.5});assert.equal((await request('/api/settings/player-defaults')).playback_speed,1.5);
 await request('/api/settings/player-defaults','PUT',{playback_speed:-2},400);
 await request('/api/auth/logout','POST',undefined,204);await request('/api/auth/me','GET',undefined,401);
 const login=await request('/api/auth/login','POST',{email:'test@example.com',password:'test-password'});assert.ok(login.token);
});

test('Postgres accounts and sessions survive a Node server restart', async t => {
 const database=await testDatabase(t);
 let sentCode;
 let runtime=createApp({database,sendVerificationEmail:async({code})=>{sentCode=code;}}); let server=createServer(runtime.app);let base=await start(server);
 const pending=await fetch(base+'/api/auth/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'persist@example.com',password:'persist-password'})}).then(r=>r.json());
 const auth=await fetch(base+'/api/auth/verify-email',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({challenge:pending.challenge,code:sentCode})}).then(r=>r.json());
 server.closeAllConnections(); await new Promise(resolve=>server.close(resolve));await runtime.db.close();
 runtime=createApp({database});server=createServer(runtime.app);base=await start(server);
 t.after(async()=>{server.closeAllConnections();server.close();await runtime.db.close();});
 const response=await fetch(base+'/api/auth/me',{headers:{Authorization:`Bearer ${auth.token}`}});assert.equal(response.status,200);assert.equal((await response.json()).id,auth.user.id);
 const login=await fetch(base+'/api/auth/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'persist@example.com',password:'persist-password'})});assert.equal(login.status,200);
});
