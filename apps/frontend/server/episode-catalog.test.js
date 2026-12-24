import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { createApp } from './main.js';
import { testDatabase } from './test-database.js';
async function listen(server) {server.listen(0,'127.0.0.1');await once(server,'listening');return `http://127.0.0.1:${server.address().port}`;}
test('episode catalog refresh, outage fallback, provider removal and profile isolation', async t => {
  let code, requests=0, failing=false;
  const {app,db}=createApp({database:await testDatabase(t),allowPrivateAddons:true,sendVerificationEmail:async value=>{code=value.code;}});
  const server=createServer(app),base=await listen(server);
  t.after(async()=>{server.closeAllConnections();server.close();await db.close();});
  const provider=createServer((req,res)=>{
    res.setHeader('Content-Type','application/json');
    if(req.url.endsWith('/manifest.json'))return res.end(JSON.stringify({id:'episodes',name:'Episodes',version:'1',resources:['meta'],types:['series'],catalogs:[]}));
    requests++;if(failing){res.writeHead(503);return res.end('{}');}
    const prefix=req.url.startsWith('/b/')?'b':'a';
    res.end(JSON.stringify({meta:{id:'show',videos:[{id:prefix+':1',season:1,episode:1,title:'Pilot',released:'2026-01-01'}]}}));
  });const upstream=await listen(provider);t.after(()=>{provider.closeAllConnections();provider.close();});
  let token;
  async function request(path,method='GET',body,status=200){const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{})},body:body?JSON.stringify(body):undefined});assert.equal(response.status,status);return response.status===204?null:response.json();}
  const pending=await request('/api/auth/register','POST',{email:'episode@example.com',password:'local-episode-test'},202);
  const auth=await request('/api/auth/verify-email','POST',{challenge:pending.challenge,code});token=auth.token;
  const saved=(await request('/api/lists')).items[0];
  await request(`/api/lists/${saved.id}/items`,'POST',{media_type:'series',media_id:'show',title:'Example show'},201);
  const library=await request('/api/episode-library');assert.equal(library.items.length,1);assert.equal(library.items[0].media_id,'show');
  assert.equal((await request('/api/episode-library?listId=someone-elses-list')).items.length,0);
  await request('/api/episode-library?listId=one&listId=two','GET',undefined,400);
  // A big library brought over from elsewhere does not push out the shows someone is watching.
  await db.run("INSERT INTO list_items(id,list_id,user_id,profile_id,media_type,media_id,title,created_at) SELECT 'old'||n,list_id,user_id,profile_id,'series','a'||lpad(n::text,3,'0'),'Old',to_char(date '2020-01-01'+n,'YYYY-MM-DD\"T\"00:00:00.000\"Z\"') FROM list_items,generate_series(1,60) n WHERE media_id='show'");
  await request('/api/watch-state','PUT',{media_type:'series',media_id:'a001',video_id:'x',watched:true});
  const many=await request('/api/episode-library');assert.deepEqual([many.items.length,many.truncated,...many.items.slice(0,3).map(item=>item.media_id)],[50,true,'a001','show','a060']);
  await db.run("DELETE FROM list_items WHERE id LIKE 'old%'");
  const a=await request('/api/addons/install','POST',{url:upstream+'/a/manifest.json'},201);
  await request('/api/addons/install','POST',{url:upstream+'/b/manifest.json'},201);
  const first=await request('/api/episodes/series/show');assert.equal(first.items.length,1);assert.deepEqual(first.items[0].videoIds,['a:1','b:1']);assert.equal(requests,2);
  await request('/api/episodes/series/show');assert.equal(requests,2,'fresh metadata is cached');
  await request('/api/watch-state','PUT',{media_type:'series',media_id:'show',video_id:'b:1',watched:true});
  assert.equal((await request('/api/episodes/series/show')).items[0].watched,true);
  // The shared answer holds only episodes near today, and never asks an addon itself.
  const near=new Date(Date.now()-86400000).toISOString().slice(0,10),asked=requests,kept=await db.all('SELECT addon_id,episodes_json FROM episode_catalogs');
  await db.run("UPDATE episode_catalogs SET episodes_json=?",JSON.stringify([{id:'old',season:1,episode:1,title:'Old',released:'2001-01-01',releasePrecision:'date'},{id:'b:1',season:1,episode:2,title:'New',released:near,releasePrecision:'date'}]));
  const releases=async()=>(await request('/api/episode-library?releases=1')).items[0];
  const current=await releases();assert.equal(current.fresh,true);assert.deepEqual(current.episodes.map(item=>[item.id,item.watched]),[['b:1',true]]);
  await db.run("UPDATE episode_catalogs SET fetched_at='2000-01-01T00:00:00Z'");
  const old=await releases();assert.equal(old.fresh,false);assert.equal(old.episodes.length,1);
  await db.run("UPDATE episode_catalogs SET fetched_at=?",new Date().toISOString());assert.equal(requests,asked);
  for(const row of kept)await db.run('UPDATE episode_catalogs SET episodes_json=? WHERE addon_id=?',row.episodes_json,row.addon_id);
  const profile=await request('/api/profiles','POST',{name:'Second',avatar_key:'avatar-2'},201);
  await request('/api/profiles/select','POST',{profile_id:profile.id});
  assert.equal((await request('/api/episodes/series/show')).items[0].watched,false);
  assert.equal((await request('/api/episode-library')).items.length,0,'release library is profile scoped');
  await db.run("UPDATE episode_catalogs SET fetched_at='2000-01-01T00:00:00Z'");failing=true;
  const stale=await request('/api/episodes/series/show');assert.equal(stale.stale,true);assert.equal(stale.items.length,1);assert.equal(stale.sources.length,2);
  await request('/api/addons/'+a.id,'DELETE',undefined,204);
  const removed=await request('/api/episodes/series/show');assert.deepEqual(removed.items[0].videoIds,['b:1']);
  await request('/api/episodes/movie/show','GET',undefined,400);
});

test('the bell is kept per profile, clears and brings back episodes, and goes with the account', async t => {
  let code;
  const {app,db}=createApp({database:await testDatabase(t),allowPrivateAddons:true,sendVerificationEmail:async value=>{code=value.code;}});
  const server=createServer(app),base=await listen(server);
  t.after(async()=>{server.closeAllConnections();server.close();await db.close();});
  let token,profile;
  async function request(path,method='GET',body,status=200){const response=await fetch(base+path,{method,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`}:{}),...(profile?{'X-Wadi-Profile':profile}:{})},body:body?JSON.stringify(body):undefined});assert.equal(response.status,status);return response.status===204?null:response.json();}
  await request('/api/new-episodes/opened','PUT',{},401);await request('/api/new-episodes/cleared','PUT',{items:[]},401);
  const pending=await request('/api/auth/register','POST',{email:'bell@example.com',password:'local-episode-test'},202);
  token=(await request('/api/auth/verify-email','POST',{challenge:pending.challenge,code})).token;
  const second=(await request('/api/profiles','POST',{name:'Second',avatar_key:'avatar-2'},201)).id;
  const bell=async()=>(await request('/api/episode-library?releases=1')).bell,clear=(items,cleared=true,status=204)=>request('/api/new-episodes/cleared','PUT',{items,cleared},status);
  assert.deepEqual(await bell(),{opened_at:null,cleared:[]});
  assert.equal('bell' in await request('/api/episode-library'),false);
  const {opened_at}=await request('/api/new-episodes/opened','PUT');
  assert.ok(Math.abs(Date.parse(opened_at)-Date.now())<60000);
  await clear([{media_id:'show',video_ids:['a:1','b:1']},{media_id:'other',video_ids:['x']}]);
  await clear([{media_id:'show',video_ids:['a:1']}]);
  const sorted=async()=>(await bell()).cleared.map(pair=>pair.join()).sort();
  assert.deepEqual(await sorted(),['other,x','show,a:1','show,b:1']);assert.equal((await bell()).opened_at,opened_at);
  // Looking at the list is not a setting: a row there means this profile has chosen some of its own.
  assert.equal((await db.all('SELECT 1 FROM user_settings')).length,0);
  await clear([{media_id:'show',video_ids:['a:1','b:1']}],false);assert.deepEqual(await sorted(),['other,x']);
  for(const items of [[],[{media_id:'show',video_ids:[]}],[{media_id:'',video_ids:['x']}],[{media_id:'show',video_ids:['a\0']}],[{media_id:'字'.repeat(512),video_ids:['x']}],Array(51).fill({media_id:'a',video_ids:['x']})])await clear(items,true,400);
  const exported=await request('/api/account/export'),text=JSON.stringify(exported);
  assert.ok(text.includes('"cleared_episodes":[{'));assert.ok(text.includes(opened_at));
  await db.run("UPDATE cleared_episodes SET cleared_at='2000-01-01T00:00:00Z'");
  await clear([{media_id:'show',video_ids:['c']}]);assert.deepEqual(await sorted(),['show,c'],'old ones are forgotten');
  const both=Array.from({length:40},(_,show)=>({media_id:`many-${show}`,video_ids:Array.from({length:150},(_,video)=>`${video}`)}));
  for(const cleared of [true,false,true,false,true,false])await Promise.all([clear(both,cleared),clear(both.toReversed(),cleared)]);
  assert.deepEqual(await sorted(),['show,c'],'two devices at once');
  const many=Array.from({length:12},(_,show)=>({media_id:`many-${show}`,video_ids:Array.from({length:1000},(_,video)=>`${video}`)}));
  await clear(many);await clear([{media_id:'show',video_ids:['d']}]);
  const kept=await sorted();assert.equal(kept.length,10000,'nobody can fill the table');assert.ok(kept.includes('show,d'));
  await db.run("DELETE FROM cleared_episodes WHERE video_id<>'c'");
  const first=(await request('/api/profiles')).items.find(item=>item.id!==second).id;
  profile=second;assert.deepEqual(await bell(),{opened_at:null,cleared:[]});
  await clear([{media_id:'show',video_ids:['c']}]);profile=first;await clear([{media_id:'show',video_ids:['c']}],false);
  profile=second;assert.deepEqual(await sorted(),['show,c']);
  profile=first;await request('/api/profiles/'+second,'DELETE',undefined,204);
  assert.equal((await db.all('SELECT 1 FROM cleared_episodes')).length,0);
});
