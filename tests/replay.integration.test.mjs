import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {randomBytes,createHash} from 'node:crypto';
import {replayResumeMonth} from '../src/replay.mjs';
import {Miniflare,Log,LogLevel,convertV4MiniflareOptions} from 'miniflare';

test('pauses skip whole calendar months across leap days, month ends and year boundaries',()=>{
  assert.equal(replayResumeMonth('2027-01-31',0),null);
  assert.equal(replayResumeMonth('2027-01-31',1),'2027-03');
  assert.equal(replayResumeMonth('2027-12-31',2),'2028-03');
  assert.equal(replayResumeMonth('2028-02-29',12),'2029-03');
});

test('Real Worker and D1: completed games clear per player and return only by consent', async t => {
  const origin='https://collective.test';
  const random=()=>randomBytes(32).toString('hex');
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules:true,scriptPath:'dist/worker.mjs',compatibilityDate:'2026-11-02',compatibilityFlags:['nodejs_compat'],
    cf:false,d1Databases:['DB'],bindings:{APP_URL:origin,BETTER_AUTH_SECRET:random()},log:new Log(LogLevel.ERROR)
  }));
  t.after(()=>mf.dispose());
  const db=await mf.getD1Database('DB');
  const directory=new URL('../migrations/',import.meta.url);
  for(const file of (await readdir(directory)).filter(name=>name.endsWith('.sql')).sort()){
    const sql=await readFile(new URL(file,directory),'utf8');
    await db.batch(sql.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
  }
  async function call(cookie,path,body,status=200,meeting){
    const headers={Origin:origin,'Content-Type':'application/json',Cookie:cookie,'CF-Connecting-IP':'192.0.2.1'};
    if(meeting)headers['x-vhbc-meeting']=meeting;
    const response=await mf.dispatchFetch(origin+'/api/'+path,{method:body?'POST':'GET',headers,body:JSON.stringify(body)});
    const data=await response.json();
    assert.equal(response.status,status,path+' '+JSON.stringify(data));
    return path==='register'?response.headers.getSetCookie().map(c=>c.split(';')[0]).join('; '):data;
  }
  async function register(name,role='member'){
    const token=random(),email=name+'@example.test';
    await db.prepare('INSERT INTO invites(token_hash,email,role,expires_at,created_at) VALUES (?,?,?,?,?)')
      .bind(createHash('sha256').update(token).digest('hex'),email,role,Date.now()+600000,Date.now()).run();
    return call('','register',{token,name,email,password:random()});
  }
  const boot=cookie=>call(cookie,'bootstrap');
  const admin=await register('owner','admin'),player=await register('player'),absent=await register('absent');
  const {gameId}=await call(admin,'games',{title:'Test duel',own:true,teach:true,counts:[2]});
  await call(admin,'priority',{gameId});
  await call(player,'rating',{gameId,rating:'will'});
  await call(absent,'priority',{gameId});

  // Use the calendar month before the next meeting so a one-month pause skips exactly that meeting.
  const before=await boot(admin),next=before.meeting.date;
  assert.deepEqual(before.games[0].interestCounts,{want:2,will:1});
  const [year,month]=next.split('-').map(Number);
  const playedOn=new Date(Date.UTC(year,month-2,1)).toISOString().slice(0,10);
  const resumeMonth=new Date(Date.UTC(year,month,1)).toISOString().slice(0,7);
  await db.prepare('INSERT INTO meetings(id,updated_at) VALUES (?,?)').bind(playedOn,Date.now()).run();
  async function attend(date){
    for(const cookie of [admin,player])await call(cookie,'attendance',{coming:true},200,date);
  }
  await attend(playedOn);
  const draft=await call(admin,'admin/plan',{},200,playedOn);
  assert.equal(draft.tables[0].gameId,gameId);
  const target={meetingDate:playedOn,revision:draft.revision};
  await call(admin,'admin/complete',target,409);
  await call(admin,'admin/lock',target);
  await call(admin,'admin/complete',target,409);
  assert.deepEqual((await boot(admin)).preferences,before.preferences);
  assert.deepEqual((await boot(player)).replays,[]);
  const locked={...target,revision:draft.revision+1};
  await call(admin,'admin/complete',locked);

  const game={gameId,playedOn};
  const pending={...game,status:'pending',months:null,resumeMonth:null};
  const owner=await boot(admin),other=await boot(player),spectator=await boot(absent);
  assert.deepEqual(owner.replays,[{...pending,rating:'want'}]);
  assert.deepEqual(other.replays,[{...pending,rating:'will'}]);
  assert.deepEqual(owner.preferences,{ratings:{},priorityGameId:null});
  assert.equal(other.preferences.ratings[gameId],undefined);
  assert.deepEqual(owner.games[0].offers,before.games[0].offers);
  assert.deepEqual(owner.games[0].interestCounts,{want:1,will:0});
  assert.equal(owner.history[0].priorityGameId,gameId);
  assert.equal(other.history[0].rating,'will');
  assert.deepEqual(spectator.preferences,before.preferences);
  assert.deepEqual(spectator.replays,[]);
  assert.deepEqual(spectator.history,[]);

  const immediate={...game,months:0,rating:'want'};
  await call('','replay',immediate,401);
  await call(absent,'replay',{...immediate,userId:owner.user.id},409);
  await call(admin,'replay',{...immediate,playedOn:next},409);
  await call(admin,'rating',{gameId,rating:'want'},409);
  await call(admin,'priority',{gameId},409);
  for(const invalid of [{months:-1},{months:13},{months:1.5},{months:'1'},{rating:'pass'}]){
    await call(admin,'replay',{...immediate,...invalid},400);
  }
  assert.deepEqual((await boot(admin)).replays,owner.replays);
  await call(player,'replay',{...game,months:null});
  const off=await boot(player);
  assert.equal(off.replays[0].status,'off');
  assert.equal(off.preferences.ratings[gameId],undefined);
  await call(player,'replay',immediate);
  await call(admin,'admin/complete',locked,409);
  const active=await boot(player);
  assert.deepEqual(active.preferences,{ratings:{[gameId]:'want'},priorityGameId:null});
  assert.deepEqual(active.history,other.history);
  assert.deepEqual((await boot(admin)).replays,owner.replays);

  await call(admin,'replay',{...game,months:12,rating:'want'});
  assert.equal((await boot(admin)).replays[0].months,12);
  await call(admin,'replay',{...game,months:1,rating:'will'});
  await call(admin,'rating',{gameId,rating:'want'},409);
  await call(admin,'priority',{gameId},409);
  const paused=await boot(admin);
  assert.deepEqual(paused.replays,[{...game,status:'paused',months:1,rating:'will',resumeMonth}]);
  assert.equal(paused.preferences.ratings[gameId],undefined);
  assert.deepEqual(paused.games[0].interestCounts,{want:2,will:0});
  await attend(next);
  const privateTest=await call(admin,'admin/planner-test',{});
  assert.deepEqual(privateTest.tables,[]);
  const skipped=await call(admin,'admin/plan',{});
  assert.deepEqual(skipped.tables,[]);
  await call(admin,'admin/meetings/remove',{date:next,revision:skipped.revision});
  const resumed=await boot(admin);
  assert.equal(resumed.meeting.date.slice(0,7),resumeMonth);
  assert.deepEqual(resumed.preferences,{ratings:{[gameId]:'will'},priorityGameId:null});
  assert.deepEqual(resumed.games[0].interestCounts,{want:2,will:1});
  assert.deepEqual(resumed.replays,[]);
  assert.deepEqual(resumed.history,owner.history);
  await attend(resumed.meeting.date);
  assert.equal((await call(admin,'admin/plan',{})).tables[0].gameId,gameId);
  await call(admin,'replay',{...game,months:null},409);
  await call(admin,'rating',{gameId,rating:'pass'});
  assert.equal((await boot(admin)).preferences.ratings[gameId],'pass');
});
