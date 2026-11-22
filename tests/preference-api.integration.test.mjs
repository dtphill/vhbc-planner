import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,readdir} from 'node:fs/promises';
import {createHash,randomBytes} from 'node:crypto';
import {Miniflare,Log,LogLevel,convertV4MiniflareOptions} from 'miniflare';

test('standing preferences bypass meeting resolution while preserving access, archive and invalidation rules',async()=>{
  const origin='https://preference.test';
  const mf=new Miniflare(convertV4MiniflareOptions({
    modules:true,scriptPath:'dist/worker.mjs',compatibilityDate:'2026-11-02',compatibilityFlags:['nodejs_compat'],cf:false,
    d1Databases:['DB'],bindings:{APP_URL:origin,BETTER_AUTH_SECRET:randomBytes(32).toString('hex')},log:new Log(LogLevel.ERROR),
  }));
  try{
    const db=await mf.getD1Database('DB');
    const directory=new URL('../migrations/',import.meta.url);
    for(const file of (await readdir(directory)).filter(name=>name.endsWith('.sql')).sort()){
      const source=await readFile(new URL(file,directory),'utf8');
      await db.batch(source.replace(/^--.*$/gm,'').split(';').map(s=>s.trim()).filter(Boolean).map(s=>db.prepare(s)));
    }
    const token=randomBytes(32).toString('hex'),password=randomBytes(20).toString('hex');
    await db.prepare("INSERT INTO invites(token_hash,email,role,expires_at,created_at) VALUES (?,?,'admin',?,?)")
      .bind(createHash('sha256').update(token).digest('hex'),'fixture@example.test',Date.now()+600000,Date.now()).run();
    let cookie='';
    async function call(path,body,options={}){
      const response=await mf.dispatchFetch(origin+path,{method:'POST',headers:{
        Origin:options.origin??origin,'Content-Type':'application/json',Cookie:options.cookie??cookie,
        'CF-Connecting-IP':'192.0.2.100','Sec-Fetch-Site':options.site??'same-origin',
        'X-VHBC-Meeting':'not-a-meeting-date',
      },body:JSON.stringify(body)});
      return {response,data:await response.json()};
    }
    const registration=await call('/api/register',{token,email:'fixture@example.test',name:'Fixture',password});
    assert.equal(registration.response.status,200);
    cookie=registration.response.headers.getSetCookie().map(value=>value.split(';')[0]).join('; ');
    const userId=registration.data.user.id;
    for(const id of ['one','two','other','archived']){
      await db.prepare('INSERT INTO games(id,title,normalized_title,created_by,created_at,archived_at) VALUES (?,?,?,?,?,?)')
        .bind(id,id,id,userId,Date.now(),id==='archived'?1:null).run();
    }
    const first=await call('/api/rating',{gameId:'one',rating:'want'});
    assert.equal(first.response.status,200,JSON.stringify(first.data));
    assert.deepEqual(first.data.affectedGameIds,['one']);
    assert.deepEqual(first.data.gameStats.map(game=>game.id),['one']);
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM meetings').first()).n,0,'Saving a standing rating must not create a meeting');
    const initialPriority=await call('/api/priority',{gameId:'one'});
    assert.equal(initialPriority.response.status,200,JSON.stringify(initialPriority.data));
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM meetings').first()).n,0,'Saving a priority must not create a meeting');
    for(const [date,status]of [['2099-01-01','open'],['2099-02-01','locked'],['2099-03-01','completed'],['2099-04-01','locked'],['2020-01-01','locked']]){
      await db.prepare('INSERT INTO meetings(id,status,revision,plan_json,updated_at) VALUES (?,?,7,?,1)').bind(date,status,'{"saved":true}').run();
    }
    await db.prepare('INSERT INTO meeting_exclusions(meeting_id,removed_at) VALUES (?,1)').bind('2099-04-01').run();
    const switched=await call('/api/priority',{gameId:'two'});
    assert.equal(switched.response.status,200);
    assert.deepEqual(switched.data.affectedGameIds,['one','two']);
    assert.deepEqual(switched.data.gameStats.map(game=>game.id),['one','two']);
    for(const date of ['2099-01-01','2099-02-01']){
      const row=await db.prepare('SELECT status,revision,plan_json FROM meetings WHERE id=?').bind(date).first();
      assert.deepEqual(row,{status:'open',revision:8,plan_json:null});
    }
    for(const date of ['2099-03-01','2099-04-01','2020-01-01']){
      const row=await db.prepare('SELECT revision,plan_json FROM meetings WHERE id=?').bind(date).first();
      assert.deepEqual(row,{revision:7,plan_json:'{"saved":true}'});
    }
    const passed=await call('/api/rating',{gameId:'two',rating:'pass'});
    assert.equal(passed.response.status,200);
    assert.deepEqual(passed.data.gameStats,[{id:'two',thumbnail:null,interestCounts:{want:0,will:0}}]);
    assert.equal((await db.prepare('SELECT priority_game_id FROM members WHERE user_id=?').bind(userId).first()).priority_game_id,null);
    const cleared=await call('/api/priority',{gameId:null});
    assert.deepEqual(cleared.data.affectedGameIds,[]);assert.deepEqual(cleared.data.gameStats,[]);
    assert.equal((await db.prepare('SELECT value FROM ratings WHERE user_id=? AND game_id=?').bind(userId,'one').first()).value,'want');
    assert.equal((await call('/api/rating',{gameId:'archived',rating:'want'})).response.status,404);
    assert.equal((await call('/api/priority',{gameId:'archived'})).response.status,404);
    assert.equal((await call('/api/rating',{gameId:'one',rating:'invalid'})).response.status,400);
    assert.equal((await call('/api/rating',{gameId:'one',rating:'will'},{cookie:''})).response.status,401);
    assert.equal((await call('/api/rating',{gameId:'one',rating:'will'},{origin:'https://elsewhere.test'})).response.status,403);
    assert.equal((await call('/api/priority',{gameId:'one'},{site:'cross-site'})).response.status,403);
    assert.equal((await call('/api/attendance',{coming:true})).response.status,400,'Meeting-scoped operations still validate their meeting header');
    await db.prepare('UPDATE members SET disabled=1 WHERE user_id=?').bind(userId).run();
    assert.equal((await call('/api/rating',{gameId:'one',rating:'want'})).response.status,403);
  }finally{await mf.dispose();}
});
