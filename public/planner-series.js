// Private simulation state is held only in this page's memory.
const root=document.getElementById('private-planner-root');
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const monthLabel=new Intl.DateTimeFormat('en-AU',{month:'short',year:'numeric',timeZone:'UTC'});
function replayNote(settings,person) {
  if(settings.clearFulfilled===false)return '';
  if(person.resumeMonth)return ' · back in '+monthLabel.format(new Date(person.resumeMonth+'-01T00:00:00Z'));
  return settings.replayMonths===0?' · opted back in':' · off list';
}
function renderSeries(data) {
  const results=document.getElementById('pps-results');
  const rows=data.rounds||[];
  results.innerHTML='<h2>Simulated progression</h2><p class="mq-muted">'+data.completedMeetings+' of '+data.requestedMeetings+' dummy meetings completed. No real results recorded.</p>'+
    (data.stoppedReason?'<p class="pps-warning" role="alert">'+esc(data.stoppedReason)+'</p>':'')+
    (rows.length?'<div class="pps-scroll" tabindex="0" role="region" aria-label="Member progression across dummy meetings"><table class="pps-matrix"><caption>Assignments and waiting bonuses. W = Want; WP = Will play; P = priority fulfilled. Waiting shows before → after the dummy play.</caption><thead><tr><th scope="col">Member</th>'+rows.map(r=>'<th scope="col">Meeting '+r.round+'<small>'+esc(r.meeting.date)+'</small></th>').join('')+'<th scope="col">Priority plays</th></tr></thead><tbody>'+data.totals.map(m=>'<tr><th scope="row">'+esc(m.name)+'<small>'+esc(m.initialPriority||'No priority pick')+'</small></th>'+rows.map(r=>{const p=r.people.find(p=>p.id===m.id);return '<td class="'+(p.priorityMet?'pps-met':'')+'"><span class="pps-outcome">'+(p.priorityMet?'P':p.preference==='want'?'W':p.preference==='will'?'WP':'—')+'</span> '+esc(p.gameTitle||'Unseated')+'<small>Waiting +'+p.before.waiting+' → +'+p.after.waiting+(p.after.priorityRest?' · boost rests '+p.after.priorityRest+' more plays':'')+(p.priorityCleared?' · pick cleared':'')+(p.prearranged?' · reserved':'')+(r.advanced?replayNote(data.settings,p):' · not carried forward')+'</small></td>';}).join('')+'<td>'+m.priorityMet+(m.firstPriorityRound?'<small>First: meeting '+m.firstPriorityRound+'</small>':'')+'</td></tr>').join('')+'</tbody></table></div>':'')+
    rows.map(r=>'<details class="pps-round"'+(r.round===1?' open':'')+'><summary>Dummy meeting '+r.round+' · '+esc(r.meeting.label)+' — '+r.summary.seated+'/'+r.summary.attendees+' seated, '+r.summary.priorityMet+' priorities</summary><p class="mq-muted">'+(r.advanced?'This result was added to simulation-only history.':'This result was not added to simulation history.')+' '+r.score.preferencePoints+' points ('+r.score.desire+' from ratings + '+r.score.priority+' from priorities and waiting). Size matches '+r.score.tableSizeMatches+' · Rotation '+r.score.rotation+' · Accommodation '+r.score.accommodation+'.</p><div class="pps-tables">'+r.tables.map(t=>'<article><h3>'+esc(t.title)+(t.fixed?' <small>Pre-arranged</small>':'')+'</h3><p>'+t.players.map(p=>esc(p.name)+' ('+(p.priorityMet?'priority':p.preference==='want'?'Want':'Will play')+')').join(', ')+'</p><p class="mq-muted">Teacher: '+esc(t.teacherName)+' · Copy: '+esc(t.copyOwnerName)+'</p></article>').join('')+'</div>'+(r.unassigned.length?'<p>Unseated: '+r.unassigned.map(p=>esc(p.name)).join(', ')+'</p>':'')+(r.warnings.length?'<p class="pps-warning">'+r.warnings.map(esc).join('<br>')+'</p>':'')+'<details><summary>Bonus changes and priority eligibility</summary><div class="pps-scroll"><table class="pps-bonuses"><thead><tr><th>Member</th><th>Priority possible?</th><th>Waiting</th><th>Accommodation</th><th>Priority boost</th><th>Rest remaining</th></tr></thead><tbody>'+r.people.map(p=>'<tr><th scope="row">'+esc(p.name)+'</th><td>'+(!p.priorityTitle?'No pick':p.priorityFeasible?'Yes':'No')+'</td><td>+'+p.before.waiting+' → +'+p.after.waiting+'</td><td>+'+p.before.accommodation+' → +'+p.after.accommodation+'</td><td>'+(p.before.priorityBase+p.before.waiting)+' → '+(p.after.priorityBase+p.after.waiting)+'</td><td>'+p.before.priorityRest+' → '+p.after.priorityRest+'</td></tr>').join('')+'</tbody></table></div><p class="mq-muted">An eligible priority adds 1 to a Want, plus 0.25 per qualifying miss up to 1 extra point. If the player keeps or reselects the same priority, its bonus rests for four other plays. Equal totals favour the larger priority bonus, then size matches, rotation and accommodation. A possible priority table may conflict with other tables. Pre-arranged plays earn no fairness bonuses but still count as having played that game. Later dummy dates supply new tie-breaks; they are not added to the real calendar.</p></details></details>').join('');
}
if(root&&root.querySelector('#ppt-run')) {
  const panel=document.createElement('section');panel.id='pps-panel';panel.className='pps-panel';
  panel.innerHTML=`<h2>Simulate several meetings</h2>
    <p>See how each result affects the next month’s tables, priority picks and waiting bonuses.</p>
    <form id="pps-form">
      <div class="pps-controls">
        <label>Dummy meetings<select name="meetings" id="pps-count">
          ${Array.from({length:11},(_,i)=>i+2).map(n=>'<option value="'+n+'"'+(n===6?' selected':'')+'>'+n+'</option>').join('')}
        </select></label>
        <label>After each play<select name="replay" id="pps-replay">
          <option value="off">Leave the game off each player’s list</option>
          <option value="0">All opt back in immediately</option>
          ${Array.from({length:12},(_,i)=>i+1).map(n=>'<option value="'+n+'">All opt back in after '+n+' month'+(n===1?'':'s')+'</option>').join('')}
          <option value="legacy">Compare old rules (keep picks and ratings)</option>
        </select></label>
      </div>
      <p class="mq-muted pps-assumptions">Each game comes off the lists of the people who played it. Opting back in restores their Want or Will play rating. A one-month pause after January skips February and brings the game back in March. Fulfilled priority picks clear unless you choose the old rules.</p>
      <p class="mq-muted pps-assumptions">Each run starts with the next meeting’s attendees, saved pauses, offers and history. Reservations apply only to the first meeting. Later dates use the fourth Sunday of each month. The planner seats as many players as possible, then adds up points across all tables. An eligible priority scores 3 before waiting credit, Want scores 2 and Will play scores 1.</p>
      <div class="pps-actions"><button type="submit" class="mq-primary" id="pps-run">Run dummy meetings</button><button type="button" id="pps-clear" class="mq-small-action">Clear simulation</button></div>
      <p id="pps-status" role="status" aria-live="polite" class="mq-muted">Private and read-only. Every run starts again from real history.</p>
    </form><div id="pps-results"></div>`;
  root.append(panel);
  const form=panel.querySelector('form'),status=panel.querySelector('#pps-status'),run=panel.querySelector('#pps-run');let controller=null,generation=0;
  panel.querySelector('#pps-clear').addEventListener('click',()=>{generation++;controller?.abort();controller=null;run.disabled=false;panel.querySelector('#pps-results').replaceChildren();status.setAttribute('role','status');status.textContent='Simulation cleared. Real history is unchanged.';});
  form.addEventListener('submit',async event=>{
    event.preventDefault();if(controller)return;
    const mine=++generation,fd=new FormData(form);controller=new AbortController();run.disabled=true;
    panel.querySelector('#pps-results').replaceChildren();status.setAttribute('role','status');status.textContent='Simulating consecutive meetings using a private copy of the history…';
    try{
      const replay=fd.get('replay');
      const options=replay==='legacy'?{clearFulfilled:false}:{replayMonths:replay==='off'?null:Number(replay)};
      const response=await fetch('/api/admin/planner-series',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json',Accept:'application/json'},body:JSON.stringify({meetings:Number(fd.get('meetings')),...options}),signal:controller.signal});
      let data;try{data=await response.json();}catch{throw new Error('The simulation did not finish. No real meeting data was changed. Try fewer dummy meetings.');}
      if(!response.ok)throw new Error(data.error||'The simulation could not run.');
      if(generation!==mine)return;renderSeries(data);status.textContent=data.completedMeetings+' dummy meetings simulated. Nothing published or recorded.';
    }catch(error){if(generation!==mine)return;status.setAttribute('role','alert');status.textContent=error.message||'The simulation could not run. No real data was changed.';}
    finally{if(generation===mine){controller=null;run.disabled=false;}}
  });
}
