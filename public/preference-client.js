import {createPreferenceQueue} from '/media/preference-queue.js?v=1.7.0';

export function createPreferenceClient(h) {
  const {state, root, main, undoButton, games, prefs, rating, same, gameName, capturePreferenceUndo, post, announce, showError, clearError, planHTML} = h;
  let queue = null, counts = new Map(), touched = new Set(), ownError = false, writerId = null;
  const setText = (element, value) => { if (element && element.textContent !== value) element.textContent = value; };
  const difference = (from, to, type) => Number(to === type) - Number(from === type);
  function updateCounts(before, after, result = {}) {
    const received = new Map((result.gameStats || []).map(g => [String(g.id), g.interestCounts]));
    for (const game of games()) {
      const id = String(game.id), saved = received.get(id);
      if (saved) counts.set(id, {want:Number(saved.want)||0, will:Number(saved.will)||0});
      else {
        const value = counts.get(id);
        if (value) counts.set(id, {want:Math.max(0,value.want+difference(before.ratings[id],after.ratings[id],'want')), will:Math.max(0,value.will+difference(before.ratings[id],after.ratings[id],'will'))});
      }
    }
  }
  function paint(snapshot) {
    if (!state.data?.user) return;
    state.data.preferences = snapshot.value;
    const statuses = snapshot.statuses;
    if (state.review) {
      state.review.saveStates ||= {};
      for (const id of touched) state.review.saveStates[id] = statuses[id] || {status:'saved'};
    }
    for (const game of games()) {
      const id = String(game.id), saved = counts.get(id);
      if (saved) game.interestCounts = {
        want:Math.max(0,saved.want+difference(snapshot.confirmed.ratings[id],snapshot.value.ratings[id],'want')),
        will:Math.max(0,saved.will+difference(snapshot.confirmed.ratings[id],snapshot.value.ratings[id],'will')),
      };
    }
    for (const button of main.querySelectorAll('[data-rate][data-game]')) {
      button.setAttribute('aria-pressed', String(rating(button.dataset.game) === button.dataset.rate));
    }
    for (const button of main.querySelectorAll('[data-priority]')) {
      const selected = same(prefs().priorityGameId,button.dataset.priority);
      button.setAttribute('aria-pressed',String(selected));
      setText(button,selected ? 'My current priority pick' : 'Make my current priority pick');
    }
    for (const card of main.querySelectorAll('.mq-game')) {
      if (card.dataset.replayStatus) continue;
      const id = card.dataset.reviewGame || card.id.replace(/^game-/,''), status = statuses[id];
      const label = status?.message || (touched.has(id) ? 'Saved' : '');
      if (card.classList.contains('review-card')) {
        card.dataset.reviewState = status?.status || (rating(id) ? 'saved' : 'unrated');
        card.setAttribute('aria-busy',String(status?.status === 'saving'));
        setText(card.querySelector('[data-review-save-status]'),label || (rating(id) ? 'Saved' : 'Not rated'));
      } else {
        setText(card.querySelector('.mq-badge'), same(prefs().priorityGameId,id) ? 'My current priority pick' : ({want:'Want to play',will:'Will play',pass:'Passed'}[rating(id)] || 'Unrated'));
        let note = card.querySelector('.preference-save-status');
        if (label && !note) {
          note = document.createElement('span'); note.className = 'preference-save-status'; note.setAttribute('role','status');
          card.querySelector('.mq-choice')?.after(note);
        }
        if (note) { note.dataset.saveState = status?.status || 'saved'; setText(note,label); }
      }
    }
    const batch = (state.review?.ids || []).filter(id => games().some(g => same(g.id,id)));
    const remaining = batch.filter(id => !rating(id)).length;
    setText(document.getElementById('review-remaining'),remaining ? remaining + ' left to rate' : 'All choices made');
    const batchStates = batch.map(id => statuses[id]).filter(Boolean);
    const errors = Object.values(statuses).filter(value => value.status === 'error');
    const saving = batchStates.filter(value => value.status === 'saving').length;
    setText(document.getElementById('review-save-summary'),
      batchStates.some(value => value.status === 'error') ? 'Some choices need attention.' : saving ? 'Saving ' + saving + (saving === 1 ? ' choice…' : ' choices…') : batch.some(id=>touched.has(String(id))) ? 'Choices saved automatically.' : '');
    const preferencesSection = main.querySelector('.mq-overview > section:nth-child(2)');
    if (preferencesSection) {
      const values = Object.values(prefs().ratings);
      setText(preferencesSection.querySelector('p'),values.filter(v=>v==='want').length + ' Want · ' + values.filter(v=>v==='will').length + ' Will play');
      const wish = preferencesSection.querySelector('.mq-wish');
      if (wish) {
        const label = wish.querySelector('span'), title = prefs().priorityGameId ? gameName(prefs().priorityGameId) : 'None selected';
        if (wish.lastChild?.nodeType === 3) wish.lastChild.textContent = title;
        else if (label) wish.append(document.createTextNode(title));
      }
      const clear = preferencesSection.querySelector('[data-action="clear-priority"]');
      if (clear) clear.hidden = !prefs().priorityGameId;
    }
    undoButton.hidden = !state.undo;
    if (snapshot.paused) {
      showError(new Error('Some preference saves are not confirmed. Your choices are still here. Retry to finish saving.'));
      ownError = true;
      const notice = document.getElementById('notice'), button = document.createElement('button');
      button.type = 'button'; button.className = 'mq-small-action'; button.textContent = 'Retry saves'; button.dataset.preferenceRetry = 'true';
      button.addEventListener('click',() => queue?.retry());
      notice?.append(document.createTextNode(' '),button);
      announce('Saving paused.');
    } else if (errors.length) {
      showError(new Error(errors[0].message + ' Other choices continue saving.')); ownError = true;
      announce(snapshot.pending ? 'Saving remaining choices…' : 'Some choices could not be saved.');
    } else {
      if (ownError) { clearError(); ownError = false; }
      announce(snapshot.pending ? 'Saving preferences…' : touched.size ? 'Preferences saved.' : '');
    }
    window.dispatchEvent(new CustomEvent('vhbc:data-updated',{detail:state.data}));
  }
  function accepted(result, operation, before, after) {
    updateCounts(before,after,result);
    if (state.data?.meeting && state.data.meeting.status !== 'completed') {
      state.data.plan = null; state.data.meeting.status = 'open';
      state.completionConfirmed = false;
      const section = document.getElementById('meeting-plan');
      if (section && state.view === 'meeting') section.innerHTML = planHTML(false);
    }
  }
  function enqueue(operations) {
    if (!queue) return;
    clearError(); ownError = false;
    for (const operation of operations) {
      if (operation.gameId) touched.add(String(operation.gameId));
      if (operation.type === 'priority' && prefs().priorityGameId) touched.add(String(prefs().priorityGameId));
    }
    queue.enqueue(operations);
  }
  window.addEventListener('beforeunload',event => {
    if (!queue?.snapshot().pending) return;
    event.preventDefault(); event.returnValue = '';
  });
  return {
    acceptData(data) {
      writerId = data?.user ? crypto.randomUUID() : null;
      counts = new Map((data?.games || []).filter(g=>g.interestCounts).map(g=>[String(g.id),{...g.interestCounts}]));
      touched = new Set(); ownError = false;
      queue = data?.user ? createPreferenceQueue({
        initial:data.preferences,
        send:async operation => {
          const write={clientId:writerId,sequence:operation.sequence};
          const result=operation.type==='rating'
            ? await post('/api/rating',{gameId:operation.gameId,rating:operation.rating,write})
            : await post('/api/priority',{gameId:operation.gameId,write});
          if(result?.ok!==true || result.write?.clientId!==write.clientId || result.write?.sequence!==write.sequence || !['applied','replayed'].includes(result.write?.status)) {
            const error=new Error('The preference save was not confirmed. Retry to finish saving.');
            error.uncertain=true; throw error;
          }
          return result;
        },
        onAccepted:accepted,onChange:paint,
      }) : null;
    },
    async flush() {
      const ok = !queue || await queue.wait();
      if (!ok) { paint(queue.snapshot()); const error = new Error('Finish saving your preferences first. Use Retry saves above.'); error.preferencePending = true; throw error; }
    },
    rating(gameId,value) {
      if (!queue || (rating(gameId) === value && !queue.snapshot().statuses[gameId])) return;
      state.undo = capturePreferenceUndo(gameId);
      enqueue([{type:'rating',gameId,rating:value}]);
    },
    priority(gameId) {
      const changedGame = gameId || prefs().priorityGameId;
      if (!queue || !changedGame) return;
      state.undo = capturePreferenceUndo(changedGame);
      enqueue([{type:'priority',gameId}]);
    },
    undo() {
      const undo = state.undo; if (!queue || !undo) return;
      state.undo = null;
      enqueue([{type:'rating',gameId:undo.gameId,rating:undo.previousRating},{type:'priority',gameId:undo.previousPriority}]);
    },
  };
}
