import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

test('new-game review renders a stable complete batch with teaching counts and simple choices',async()=>{
  const source=await readFile(new URL('../public/app.js',import.meta.url),'utf8');
  const start=source.indexOf('function beginReview()'),end=source.indexOf('function preferenceHTML(',start);
  assert.ok(start>=0&&end>start);
  const code=source.slice(start,end);
  const games=Array.from({length:10},(_,index)=>({id:'g'+index,title:index?'Game '+index:'<unsafe & title>',bggId:100+index,offers:[{teach:true,counts:[2,4]},{teach:true,counts:[6,4]},{teach:false,counts:[3,5]}]}));
  const state={view:'meeting',data:{preferences:{ratings:{g9:'pass'}}},review:{active:false}};
  const rating=id=>state.data.preferences.ratings[id]||null;
  const esc=value=>String(value??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
  const ui=new Function('state','unratedIds','gameById','rating','esc','bggLink',code+'; return {beginReview,endReview,reviewHTML,reviewTeachingCounts};')(
    state,()=>games.filter(game=>!rating(game.id)).map(game=>game.id),id=>games.find(game=>game.id===id),rating,esc,game=>'<a href="https://boardgamegeek.com/boardgame/'+game.bggId+'">BGG</a>');
  ui.beginReview();
  const original=ui.reviewHTML();
  assert.equal((original.match(/class="mq-game review-card"/g)||[]).length,9);
  const ids=html=>[...html.matchAll(/data-review-game="([^"]*)"/g)].map(match=>match[1]);
  state.data.preferences.ratings.g0='want';state.review.saveStates.g0={status:'saving'};
  const saving=ui.reviewHTML();
  assert.deepEqual(ids(saving),ids(original));
  assert.match(saving,/data-rate="want" data-game="g0" data-review="true" aria-pressed="true"/);
  assert.deepEqual(ui.reviewTeachingCounts(games[0]),[2,4,6]);
  assert.match(saving,/2, 4, 6 players/);assert.doesNotMatch(saving,/2–6/);
  assert.match(saving,/&lt;unsafe &amp; title&gt;/);
  assert.doesNotMatch(saving,/data-priority=|data-offer=|class="offers"|ce-interest-counts/);
  state.review.saveStates.g0={status:'error',message:'Save not confirmed'};
  assert.match(ui.reviewHTML(),/Save not confirmed/);
  games.splice(4,1);
  assert.equal((ui.reviewHTML().match(/class="mq-game review-card"/g)||[]).length,8,'Removed games leave the batch without throwing');
  ui.endReview();assert.equal(state.view,'meeting');
  state.view='games';ui.beginReview();ui.endReview();assert.equal(state.view,'games');
});
