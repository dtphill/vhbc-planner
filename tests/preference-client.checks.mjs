export async function runPreferenceClientChecks(makeClient) {
  const assert=(ok,message)=>{if(!ok)throw new Error(message);};
  class Element {
    constructor(dataset={}){this.dataset=dataset;this.attributes={};this.children=[];this.events={};this._text='';this.hidden=false;this.classList={contains:name=>name==='review-card'};}
    set textContent(value){this._text=value;this.children=[];} get textContent(){return this._text;}
    setAttribute(key,value){this.attributes[key]=value;} append(...nodes){this.children.push(...nodes);}
    addEventListener(name,callback){this.events[name]=callback;} after(){} querySelector(){return this.note;}
  }
  const state={view:'meeting',data:{user:{id:'me'},preferences:{ratings:{},priorityGameId:null},meeting:{status:'locked'},plan:{locked:true,tables:[{}]},games:[{id:'a',title:'Angola',interestCounts:{want:2,will:3}},{id:'b',title:'Baltic Empires',interestCounts:{want:1,will:4}}]},review:{ids:['a','b'],saveStates:{}},undo:null};
  const elements=Object.fromEntries(['notice','review-remaining','review-save-summary','meeting-plan'].map(id=>[id,new Element()]));
  elements['meeting-plan'].innerHTML='Confirmed tables';
  const buttons=['a','b'].flatMap(game=>['want','will','pass'].map(rate=>new Element({game,rate})));
  const cards=['a','b'].map(id=>{const card=new Element({reviewGame:id});card.id='game-'+id;card.note=new Element();return card;});
  const main={querySelectorAll:selector=>selector==='[data-rate][data-game]'?buttons:selector==='.mq-game'?cards:[],querySelector:()=>null};
  Object.defineProperty(main,'innerHTML',{set(){throw new Error('A preference must not rebuild the whole view');}});
  const document={getElementById:id=>elements[id]||null,createElement:()=>new Element(),createTextNode:text=>({textContent:text})};
  const events={},window={addEventListener:(name,fn)=>events[name]=fn,dispatchEvent:()=>{}};
  const CustomEvent=class{constructor(name,options){this.name=name;this.detail=options.detail;}};
  let generated=0;
  const crypto={randomUUID:()=> '00000000-0000-4000-8000-'+String(++generated).padStart(12,'0')};
  const createClient=makeClient(document,window,CustomEvent,crypto);
  const requests=[],status=[];
  const prefs=()=>state.data.preferences,rating=id=>prefs().ratings[id]||null;
  const client=createClient({
    state,root:{},main,undoButton:new Element(),games:()=>state.data.games,prefs,rating,
    same:(a,b)=>String(a??'')===String(b??''),gameName:id=>id,
    capturePreferenceUndo:gameId=>({gameId,previousRating:rating(gameId),previousPriority:prefs().priorityGameId}),
    post:(path,body)=>new Promise((resolve,reject)=>requests.push({path,body,resolve,reject})),
    announce:text=>status.push(text),showError:error=>elements.notice.textContent=error.message,clearError:()=>elements.notice.textContent='',
    planHTML:()=>'<h2>Tables</h2><p>Tables have not been arranged yet.</p>',
  });
  const ticks=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
  const ack=(index,result={})=>requests[index].resolve({...result,ok:true,write:{...requests[index].body.write,status:'applied'}});
  client.acceptData(state.data);
  client.rating('a','want');client.rating('b','will');
  assert(buttons.find(b=>b.dataset.game==='a'&&b.dataset.rate==='want').attributes['aria-pressed']==='true','Choice did not respond immediately');
  assert(state.data.games[0].interestCounts.want===3&&state.data.games[1].interestCounts.will===5,'Optimistic counts incorrect');
  assert(requests[0].body.write.sequence===1,'First write missing sequence');
  ack(0,{ok:true,gameStats:[{id:'a',interestCounts:{want:3,will:3}}]});await ticks();
  assert(!elements['meeting-plan'].innerHTML.includes('Confirmed tables'),'Invalidated plan is still visibly confirmed');
  assert(state.data.meeting.status==='open'&&state.data.plan===null,'Plan state did not invalidate');
  assert(state.data.games[1].interestCounts.will===5,'Earlier acknowledgement erased pending counts');
  assert(requests[1].body.write.sequence===2&&requests[1].body.write.clientId===requests[0].body.write.clientId,'Queue write identity/order changed');
  ack(1,{ok:true,gameStats:[{id:'b',interestCounts:{want:1,will:5}}]});await client.flush();
  state.view='review';
  client.rating('a','pass');client.rating('a','will');
  requests[2].reject(new Error('Network lost'));await ticks();
  assert(rating('a')==='will','Newer pending choice lost');
  let rejected=false;try{await client.flush();}catch(error){rejected=error.preferencePending;}
  assert(rejected,'Uncertain write was treated as confirmed');
  const retry=elements.notice.children.find(node=>node.dataset?.preferenceRetry);
  assert(retry,'Retry control missing');retry.events.click();
  assert(JSON.stringify(requests[3].body)===JSON.stringify(requests[2].body),'Retry must reuse the same write sequence and payload');
  ack(3,{ok:true,gameStats:[{id:'a',interestCounts:{want:2,will:3}}]});await ticks();
  assert(rating('a')==='will'&&state.data.games[0].interestCounts.will===4,'Retry replaced the newer projected choice');
  ack(4,{ok:true,gameStats:[{id:'a',interestCounts:{want:2,will:4}}]});await client.flush();
  assert(!elements.notice.textContent&&rating('a')==='will','Recovery did not clear the failure');
  const previousWriter=requests[4].body.write.clientId;
  client.acceptData(state.data);client.rating('b','pass');
  assert(requests[5].body.write.sequence===1&&requests[5].body.write.clientId!==previousWriter,'A restarted queue reused old sequence identity');
  ack(5,{ok:true});await client.flush();
  let prevented=false;events.beforeunload({preventDefault(){prevented=true;}});assert(!prevented,'Completed saves should not warn on exit');
  client.rating('a','want');
  requests[6].resolve({ok:true});await ticks();
  let missingReceipt=false;try{await client.flush();}catch(error){missingReceipt=error.preferencePending;}
  assert(missingReceipt,'An old/malformed success without the write receipt was treated as confirmed');
  events.beforeunload({preventDefault(){prevented=true;}});assert(prevented,'Unconfirmed saves should remain protected on exit');
  return {checks:15,requests:requests.length};
}
