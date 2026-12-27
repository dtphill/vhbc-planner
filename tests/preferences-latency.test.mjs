import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {catalogueStats,withCatalogueEnhancements} from '../src/catalogue-enhancements.mjs';

function fixture(t){
  const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
  sql.exec(`CREATE TABLE games(id TEXT PRIMARY KEY,bgg_id INTEGER,archived_at INTEGER);
    CREATE TABLE game_metadata(bgg_id INTEGER PRIMARY KEY,thumbnail TEXT);
    CREATE TABLE members(user_id TEXT PRIMARY KEY,disabled INTEGER);
    CREATE TABLE replay_choices(user_id TEXT,game_id TEXT,resume_month TEXT);
    CREATE TABLE meetings(id TEXT PRIMARY KEY);
    CREATE TABLE meeting_exclusions(meeting_id TEXT PRIMARY KEY);
    CREATE TABLE ratings(user_id TEXT,game_id TEXT,value TEXT,PRIMARY KEY(user_id,game_id));
    INSERT INTO games VALUES ('one',1,NULL),('two',2,NULL),('other',3,NULL),('archived',4,1);
    INSERT INTO members VALUES ('me',0),('other-person',0),('disabled',1);
    INSERT INTO ratings VALUES ('me','one','want'),('other-person','one','will'),('disabled','one','want'),('me','other','want'),('me','archived','want');`);
  let reads=0;
  const env={DB:{prepare(query){const statement=sql.prepare(query);let args=[];return {
    bind(...values){args=values;return this;},
    async all(){reads++;return {results:statement.all(...args)};},
  };}}};
  return {sql,env,get reads(){return reads;}};
}
test('scoped preference statistics return only requested active games in one query',async t=>{
  const s=fixture(t);
  const rows=await catalogueStats(s.env,['one','one','archived']);
  assert.deepEqual(rows,[{id:'one',thumbnail:null,interestCounts:{want:1,will:1}}]);
  assert.equal(s.reads,1);
  assert.deepEqual(await catalogueStats(s.env,["one') OR 1=1 --"]),[]);
});
test('clearing an already-empty priority needs no statistics query',async t=>{
  const s=fixture(t);assert.deepEqual(await catalogueStats(s.env,[]),[]);assert.equal(s.reads,0);
});
test('rating response uses affected IDs after the base consumes and saves the body',async t=>{
  const s=fixture(t);
  const base={async fetch(request){
    const body=await request.json();
    s.sql.prepare('UPDATE ratings SET value=? WHERE user_id=? AND game_id=?').run(body.rating,'me',body.gameId);
    return Response.json({ok:true,affectedGameIds:[body.gameId]});
  }};
  const request=new Request('https://collective.test/api/rating',{method:'POST',body:JSON.stringify({gameId:'one',rating:'will'})});
  const response=await withCatalogueEnhancements(base,{},{}).fetch(request,s.env,{});
  const data=await response.json();
  assert.equal(response.status,200);assert.equal(request.bodyUsed,true);
  assert.deepEqual(data.affectedGameIds,['one']);
  assert.deepEqual(data.gameStats,[{id:'one',thumbnail:null,interestCounts:{want:0,will:2}}]);assert.equal(s.reads,1);
});
test('priority changes reconcile old and new games without unrelated totals',async t=>{
  const s=fixture(t);const base={async fetch(){return Response.json({ok:true,affectedGameIds:['one','two']});}};
  const response=await withCatalogueEnhancements(base,{},{}).fetch(new Request('https://collective.test/api/priority',{method:'POST'}),s.env,{});
  const data=await response.json();assert.deepEqual(data.gameStats.map(game=>game.id),['one','two']);assert.equal(s.reads,1);
});
test('statistics failure cannot turn an already-saved rating into a failed mutation',async t=>{
  const s=fixture(t);let committed=false;
  const base={async fetch(){committed=true;return Response.json({ok:true,affectedGameIds:['one']});}};
  s.sql.exec('DROP TABLE game_metadata');
  const response=await withCatalogueEnhancements(base,{},{}).fetch(new Request('https://collective.test/api/rating',{method:'POST'}),s.env,{});
  const data=await response.json();
  assert.equal(committed,true);assert.equal(response.status,200);assert.equal(data.ok,true);
  assert.equal(data.refreshRequired,true);assert.equal(data.gameStats,undefined);
});
test('rejected preference mutations do not trigger statistics reads',async t=>{
  const s=fixture(t);
  for(const status of [400,401,403,404,429]){
    const base={async fetch(){return Response.json({error:'Rejected'},{status});}};
    const response=await withCatalogueEnhancements(base,{},{}).fetch(new Request('https://collective.test/api/rating',{method:'POST'}),s.env,{});
    assert.equal(response.status,status);assert.deepEqual(await response.json(),{error:'Rejected'});
  }
  assert.equal(s.reads,0);
});
