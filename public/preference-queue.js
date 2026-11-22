/**
 * Ordered preference writes with an immediate projection of pending choices.
 * An unconfirmed response pauses writes until an explicit idempotent retry.
 * No member preferences are persisted in browser storage.
 */
export function copyPreferences(value) {
  return {ratings: {...(value?.ratings || {})}, priorityGameId: value?.priorityGameId || null};
}
export function applyPreference(value, operation) {
  const next = copyPreferences(value);
  if (operation.type === 'rating') {
    if (operation.rating === null) delete next.ratings[operation.gameId];
    else next.ratings[operation.gameId] = operation.rating;
    if (operation.rating !== 'want' && String(next.priorityGameId) === String(operation.gameId)) next.priorityGameId = null;
  } else if (operation.type === 'priority') {
    next.priorityGameId = operation.gameId || null;
    if (operation.gameId) next.ratings[operation.gameId] = 'want';
  } else throw new Error('Unknown preference operation.');
  return next;
}
export function createPreferenceQueue({initial, send, onChange = () => {}, onAccepted = () => {}}) {
  let confirmed = copyPreferences(initial), pending = [], errors = new Map();
  let running = false, paused = false, sequence = 0, waiters = [];
  const touched = operation => operation.affectedIds || (operation.gameId ? [operation.gameId] : []);
  function snapshot() {
    const value = pending.reduce((p, item) => applyPreference(p, item), copyPreferences(confirmed));
    const statuses = Object.fromEntries([...errors].map(([id, error]) => [id, {status:'error', message:error.message}]));
    for (const item of pending) for (const id of touched(item)) statuses[id] = paused
      ? {status:'error', message:'Save not confirmed. Retry to finish saving.'}
      : {status:'saving', message:'Saving…'};
    return {value, confirmed:copyPreferences(confirmed), statuses, pending:pending.length, paused};
  }
  function emit() { onChange(snapshot()); }
  function settle() {
    if (!pending.length || paused) {
      const listeners = waiters; waiters = [];
      for (const resolve of listeners) resolve(!paused);
    }
  }
  async function drain() {
    if (running || paused) return;
    running = true;
    try {
      while (pending.length && !paused) {
        const item = pending[0];
        let result;
        try { result = await send(item); }
        catch (error) {
          if (error?.uncertain !== false) {
            paused = true;
            for (const id of touched(item)) errors.set(String(id), {message:'Save not confirmed. Retry to finish saving.'});
          } else {
            pending.shift();
            for (const id of touched(item)) errors.set(String(id), {message:error?.message || 'Could not save. Choose again.'});
          }
          emit();
          continue;
        }
        const before = copyPreferences(confirmed);
        confirmed = applyPreference(confirmed, item);
        pending.shift();
        for (const id of touched(item)) errors.delete(String(id));
        onAccepted(result || {}, item, before, copyPreferences(confirmed));
        emit();
      }
    } finally {
      running = false;
      settle();
    }
  }
  return {
    snapshot,
    enqueue(operations) {
      const batch = Array.isArray(operations) ? operations : [operations];
      for (const operation of batch) {
        if (!['rating','priority'].includes(operation.type)) throw new Error('Unknown preference operation.');
        if (operation.type === 'rating' && !['want','will','pass',null].includes(operation.rating)) throw new Error('Invalid preference.');
        const current = pending.reduce((p, item) => applyPreference(p, item), copyPreferences(confirmed));
        const affectedIds = [...new Set([operation.gameId, operation.type === 'priority' ? current.priorityGameId : null].filter(Boolean).map(String))];
        const item = {...operation, affectedIds, sequence:++sequence};
        for (const id of affectedIds) errors.delete(id);
        pending.push(item);
      }
      emit();
      void drain();
    },
    retry() {
      if (!paused) return;
      paused = false;
      emit();
      void drain();
    },
    wait() {
      if (paused) return Promise.resolve(false);
      if (!pending.length && !running) return Promise.resolve(true);
      return new Promise(resolve => waiters.push(resolve));
    },
  };
}
