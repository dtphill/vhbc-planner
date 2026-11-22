import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {applyPreferenceWrite,validatePreferenceWrite} from '../src/preference-writes.mjs';

const migration=readFileSync(new URL('../migrations/0006_preference_writes.sql',import.meta.url),'utf8');
const clientId='12345678-1234-4234-8234-123456789abc';
const clock=new Date('2026-11-22T00:00:00Z');
const fail=(status,message)=>{throw Object.assign(new Error(message),{status});};
const rating=(value,gameId='one')=>({type:'rating',gameId,rating:value});
const priority=gameId=>({type:'priority',gameId});
const identity=sequence=>({clientId,sequence});

function fixture(t){
  const sql=new DatabaseSync(':memory:');t.after(()=>sql.close());
  sql.exec("PRAGMA foreign_keys=ON; CREATE TABLE members(user_id TEXT PRIMARY KEY,priority_game_id TEXT);"
    +"CREATE TABLE ratings(user_id TEXT,game_id TEXT,value TEXT,updated_at INTEGER,PRIMARY KEY(user_id,game_id));"
    +"CREATE TABLE meetings(id TEXT PRIMARY KEY,status TEXT,revision INTEGER,plan_json TEXT,updated_at INTEGER);"
    +"CREATE TABLE meeting_exclusions(meeting_id TEXT PRIMARY KEY);"
    +"INSERT INTO members VALUES ('me',NULL),('other',NULL);"
    +"INSERT INTO ratings VALUES ('me','one','will',0);"
    +"INSERT INTO meetings VALUES ('2026-11-22','open',3,'plan',0),('2026-12-27','locked',3,'plan',0),"
    +"('2027-01-24','completed',3,'plan',0),('2027-02-28','locked',3,'plan',0),('2026-10-25','locked',3,'plan',0);"
    +"INSERT INTO meeting_exclusions VALUES ('2027-02-28');");
  sql.exec(migration);
  let prepared=0;
  const db={
    prepare(query){
      prepared++;const statement=sql.prepare(query);let args=[];
      return {
        bind(...values){args=values;return this;},
        async first(){return statement.get(...args)||null;},
        async run(){const row=statement.run(...args);return {success:true,meta:{changes:Number(row.changes)}};},
      };
    },
    async batch(statements){
      sql.exec('BEGIN IMMEDIATE');
      try{const results=[];for(const statement of statements)results.push(await statement.run());sql.exec('COMMIT');return results;}
      catch(error){sql.exec('ROLLBACK');throw error;}
    },
  };
  const save=(operation,sequence,user='me',stream=clientId)=>applyPreferenceWrite(db,user,operation,{clientId:stream,sequence},fail,clock);
  const snapshot=()=>Object.fromEntries(['members','ratings','meetings','preference_writes'].map(table=>[
    table,sql.prepare('SELECT * FROM '+table+' ORDER BY 1,2').all().map(row=>({...row})),
  ]));
  return {sql,db,save,snapshot,get prepared(){return prepared;}};
}

test('same request retry is acknowledged without reapplying or invalidating again',async t=>{
  const s=fixture(t);
  assert.equal((await s.save(rating('want'),1)).write.status,'applied');
  const after=s.snapshot();
  assert.equal((await s.save(rating('want'),1)).write.status,'replayed');
  assert.deepEqual(s.snapshot(),after);
});

test('a delayed original request cannot overwrite a newer saved Pass',async t=>{
  const s=fixture(t);
  await s.save(rating('want'),1);await s.save(rating('pass'),2);
  const after=s.snapshot();
  await assert.rejects(s.save(rating('want'),1),error=>error.status===409);
  assert.deepEqual(s.snapshot(),after);
  assert.equal(s.sql.prepare("SELECT value FROM ratings WHERE user_id='me' AND game_id='one'").get().value,'pass');
});

test('a sequence cannot be reused for another payload or another preference operation',async t=>{
  const s=fixture(t);await s.save(rating('want'),1);const after=s.snapshot();
  await assert.rejects(s.save(rating('will'),1),error=>error.status===409);
  await assert.rejects(s.save(priority('one'),1),error=>error.status===409);
  assert.deepEqual(s.snapshot(),after);
});

test('priority promotion, Pass clearing and unrated deletion obey the same order',async t=>{
  const s=fixture(t);await s.save(priority('one'),1);
  assert.equal(s.sql.prepare("SELECT priority_game_id FROM members WHERE user_id='me'").get().priority_game_id,'one');
  assert.equal(s.sql.prepare("SELECT value FROM ratings WHERE user_id='me' AND game_id='one'").get().value,'want');
  await s.save(rating('pass'),2);
  assert.equal(s.sql.prepare("SELECT priority_game_id FROM members WHERE user_id='me'").get().priority_game_id,null);
  await assert.rejects(s.save(priority('one'),1),error=>error.status===409);
  await s.save(rating(null),3);
  assert.equal(s.sql.prepare("SELECT COUNT(*) AS n FROM ratings WHERE user_id='me' AND game_id='one'").get().n,0);
  await assert.rejects(s.save(rating('pass'),2),error=>error.status===409);
  await s.save(priority('two'),4);await s.save(priority(null),5);
  assert.equal(s.sql.prepare("SELECT priority_game_id FROM members WHERE user_id='me'").get().priority_game_id,null);
  assert.equal(s.sql.prepare("SELECT value FROM ratings WHERE user_id='me' AND game_id='two'").get().value,'want');
});

test('guarded writes retain existing future-plan invalidation boundaries',async t=>{
  const s=fixture(t);await s.save(rating('want'),1);
  for(const id of ['2026-11-22','2026-12-27']){
    const row=s.sql.prepare('SELECT * FROM meetings WHERE id=?').get(id);
    assert.equal(row.status,'open');assert.equal(row.plan_json,null);assert.equal(row.revision,4);
  }
  for(const id of ['2027-01-24','2027-02-28','2026-10-25']){
    const row=s.sql.prepare('SELECT * FROM meetings WHERE id=?').get(id);
    assert.equal(row.plan_json,'plan');assert.equal(row.revision,3);
  }
});

test('a failed mutation rolls back its claim so the exact retry can succeed',async t=>{
  const s=fixture(t),before=s.snapshot();
  s.sql.exec("CREATE TRIGGER reject_rating BEFORE UPDATE ON ratings BEGIN SELECT RAISE(ABORT,'fixture failure'); END;");
  await assert.rejects(s.save(rating('want'),1),/fixture failure/);
  assert.deepEqual(s.snapshot(),before);
  s.sql.exec('DROP TRIGGER reject_rating');
  assert.equal((await s.save(rating('want'),1)).write.status,'applied');
});

test('ledger identity includes both the member and client stream',async t=>{
  const s=fixture(t);await s.save(rating('want'),5);await s.save(rating('pass'),1,'other');
  await s.save(priority('two'),1,'me','aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
  assert.equal(s.sql.prepare('SELECT COUNT(*) AS n FROM preference_writes').get().n,3);
  assert.equal(s.sql.prepare("SELECT value FROM ratings WHERE user_id='other' AND game_id='one'").get().value,'pass');
});

test('invalid metadata fails before DB work; omitted metadata leaves the legacy path',async t=>{
  const s=fixture(t),before=s.snapshot();
  const invalid=[null,{},[],{clientId:'bad',sequence:1},identity(0),identity(-1),identity(1.5),
    identity(Number.MAX_SAFE_INTEGER+1),{...identity(1),extra:true},{clientId,sequence:'1'}];
  for(const write of invalid){
    await assert.rejects(applyPreferenceWrite(s.db,'me',rating('want'),write,fail,clock),error=>error.status===400);
  }
  assert.equal(await applyPreferenceWrite(s.db,'me',rating('want'),undefined,fail,clock),null);
  assert.equal(s.prepared,0);assert.deepEqual(s.snapshot(),before);
  assert.deepEqual(validatePreferenceWrite({clientId:clientId.toUpperCase(),sequence:1},fail),identity(1));
});

test('reapplying the migration preserves existing ordering records',async t=>{
  const s=fixture(t);await s.save(rating('want'),1);const before=s.snapshot();
  s.sql.exec(migration);assert.deepEqual(s.snapshot(),before);
});
