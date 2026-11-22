export async function runPreferenceQueueChecks(createPreferenceQueue) {
  const results=[];
  const assert=(ok,message)=>{if(!ok)throw new Error(message);};
  const equal=(a,b,message)=>assert(JSON.stringify(a)===JSON.stringify(b),message+' '+JSON.stringify(a));
  const ticks=async()=>{await Promise.resolve();await Promise.resolve();await Promise.resolve();};
  async function check(name,work){await work();results.push(name);}
  function fixture(initial={ratings:{},priorityGameId:null}) {
    const calls=[],changes=[],accepted=[];
    const q=createPreferenceQueue({initial,
      send:operation=>new Promise((resolve,reject)=>calls.push({operation,resolve,reject})),
      onChange:value=>changes.push(value),
      onAccepted:(...args)=>accepted.push(args),
    });
    return {q,calls,changes,accepted};
  }
  await check('immediate projection and ordered requests',async()=>{
    const {q,calls}=fixture();
    q.enqueue({type:'rating',gameId:'a',rating:'want'});q.enqueue({type:'rating',gameId:'b',rating:'will'});
    equal(q.snapshot().value.ratings,{a:'want',b:'will'},'Both buttons change before requests finish');
    assert(calls.length===1,'Only one request in flight');
    calls[0].resolve({ok:true});await ticks();assert(calls.length===2,'Next save starts after acknowledgement');
    calls[1].resolve({ok:true});assert(await q.wait(),'Queue finishes');
  });
  await check('older response never replaces newer same-game choice',async()=>{
    const {q,calls}=fixture();
    for(const rating of ['want','will','pass'])q.enqueue({type:'rating',gameId:'a',rating});
    calls[0].resolve({ok:true});await ticks();
    equal(q.snapshot().value.ratings,{a:'pass'},'Pass stays selected');
    calls[1].resolve({ok:true});await ticks();
    equal(q.snapshot().value.ratings,{a:'pass'},'Pass stays selected after second save');
    calls[2].resolve({ok:true});await q.wait();equal(q.snapshot().confirmed.ratings,{a:'pass'},'Final confirmed value is Pass');
  });
  await check('priority then Pass remains ordered and clears the pick',async()=>{
    const {q,calls}=fixture({ratings:{a:'will'},priorityGameId:null});
    q.enqueue({type:'priority',gameId:'a'});q.enqueue({type:'rating',gameId:'a',rating:'pass'});
    equal(q.snapshot().value,{ratings:{a:'pass'},priorityGameId:null},'Immediate priority consistency');
    calls[0].resolve({ok:true});await ticks();assert(q.snapshot().value.priorityGameId===null,'Older priority response cannot restore the star');
    calls[1].resolve({ok:true});await q.wait();assert(q.snapshot().confirmed.priorityGameId===null,'Confirmed pick is empty');
  });
  await check('priority switching retains Want on the previous game',async()=>{
    const {q,calls}=fixture({ratings:{a:'want',b:'will'},priorityGameId:'a'});
    q.enqueue({type:'priority',gameId:'b'});
    equal(q.snapshot().value,{ratings:{a:'want',b:'want'},priorityGameId:'b'},'Only the pick moves');
    equal(calls[0].operation.affectedIds,['b','a'],'Both count displays are affected');
    calls[0].resolve({ok:true});await q.wait();
  });
  await check('definite rejection rolls back only the failed operation',async()=>{
    const {q,calls}=fixture({ratings:{a:'will'},priorityGameId:null});
    q.enqueue({type:'rating',gameId:'a',rating:'want'});q.enqueue({type:'rating',gameId:'b',rating:'will'});
    calls[0].reject(Object.assign(new Error('Game unavailable'),{uncertain:false}));await ticks();
    equal(q.snapshot().value.ratings,{a:'will',b:'will'},'Other pending card preserved');
    assert(q.snapshot().statuses.a.status==='error','Failure visible on affected card');
    calls[1].resolve({ok:true});await q.wait();equal(q.snapshot().confirmed.ratings,{a:'will',b:'will'},'Other card saves normally');
  });
  await check('older failure preserves a newer choice on that game',async()=>{
    const {q,calls}=fixture();
    q.enqueue({type:'rating',gameId:'a',rating:'want'});q.enqueue({type:'rating',gameId:'a',rating:'pass'});
    calls[0].reject(Object.assign(new Error('Rejected'),{uncertain:false}));await ticks();
    equal(q.snapshot().value.ratings,{a:'pass'},'Newer intent retained');
    assert(q.snapshot().statuses.a.status==='saving','Newer intent still saving');
    calls[1].resolve({ok:true});await q.wait();assert(!q.snapshot().statuses.a,'Successful later choice clears failure');
  });
  await check('unknown outcome pauses, preserves choices and retries in order',async()=>{
    const {q,calls}=fixture();
    q.enqueue({type:'rating',gameId:'a',rating:'want'});q.enqueue({type:'rating',gameId:'b',rating:'will'});
    calls[0].reject(new Error('Connection lost'));await ticks();
    assert(q.snapshot().paused,'Queue pauses after an unconfirmed write');
    assert(!(await q.wait()),'Planning flush does not claim success');
    equal(q.snapshot().value.ratings,{a:'want',b:'will'},'Choices stay visible');
    assert(calls.length===1,'Later requests do not overtake uncertain write');
    q.retry();assert(calls.length===2,'Explicit retry starts');
    equal(calls[1].operation,calls[0].operation,'Same idempotent write is retried');
    calls[1].resolve({ok:true});await ticks();calls[2].resolve({ok:true});assert(await q.wait(),'Retry finishes queued choices');
  });
  await check('more choices while paused remain queued',async()=>{
    const {q,calls}=fixture();
    q.enqueue({type:'rating',gameId:'a',rating:'want'});calls[0].reject(new Error('Lost'));await ticks();
    q.enqueue({type:'rating',gameId:'a',rating:'pass'});
    equal(q.snapshot().value.ratings,{a:'pass'},'Latest choice visible while offline');
    assert(calls.length===1,'No implicit repeated retries');
    q.retry();calls[1].resolve({ok:true});await ticks();calls[2].resolve({ok:true});await q.wait();
    equal(q.snapshot().confirmed.ratings,{a:'pass'},'Latest choice eventually saved');
  });
  await check('queued undo returns the original rating and pick',async()=>{
    const {q,calls}=fixture({ratings:{a:'want',b:'will'},priorityGameId:'a'});
    q.enqueue({type:'priority',gameId:'b'});
    q.enqueue([{type:'rating',gameId:'b',rating:'will'},{type:'priority',gameId:'a'}]);
    equal(q.snapshot().value,{ratings:{a:'want',b:'will'},priorityGameId:'a'},'Undo is immediate');
    calls[0].resolve({ok:true});await ticks();calls[1].resolve({ok:true});await ticks();calls[2].resolve({ok:true});await q.wait();
    equal(q.snapshot().confirmed,{ratings:{a:'want',b:'will'},priorityGameId:'a'},'Undo persisted in order');
  });
  await check('partly saved undo retains acknowledged state on later rejection',async()=>{
    const {q,calls}=fixture({ratings:{a:'want',b:'want'},priorityGameId:'b'});
    q.enqueue([{type:'rating',gameId:'b',rating:'will'},{type:'priority',gameId:'a'}]);
    calls[0].resolve({ok:true});await ticks();calls[1].reject(Object.assign(new Error('Unavailable'),{uncertain:false}));await q.wait();
    equal(q.snapshot().confirmed,{ratings:{a:'want',b:'will'},priorityGameId:null},'Acknowledged first half kept, no invented restored priority');
  });
  await check('deleting a rating remains distinct from Pass',async()=>{
    const {q,calls}=fixture({ratings:{a:'want'},priorityGameId:'a'});
    q.enqueue({type:'rating',gameId:'a',rating:null});equal(q.snapshot().value,{ratings:{},priorityGameId:null},'Unrated has no consent');
    calls[0].resolve({ok:true});await q.wait();
  });
  await check('flush waits for every queued write',async()=>{
    const {q,calls}=fixture();let done=false;
    q.enqueue({type:'rating',gameId:'a',rating:'want'});q.enqueue({type:'rating',gameId:'b',rating:'will'});
    const waiting=q.wait().then(ok=>{done=ok;});await ticks();assert(!done,'Flush waits');
    calls[0].resolve({ok:true});await ticks();assert(!done,'Flush still waits after one write');
    calls[1].resolve({ok:true});await waiting;assert(done,'Flush completes only after last save');
  });
  return results;
}
