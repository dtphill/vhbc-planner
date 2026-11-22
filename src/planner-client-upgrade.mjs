/** Checked adapters retain the existing account and meeting UI. */
function once(source, before, after) {
  const at=source.indexOf(before);
  if(at<0||source.indexOf(before,at+before.length)>=0)throw new Error('Planner asset changed: review catalogue adapter');
  return source.slice(0,at)+after+source.slice(at+before.length);
}
export function upgradePlannerClient(source) {
  let js="import {createPreferenceClient} from '/media/preference-client.js?v=1.7.0';\n"+source;
  js=once(js,"async function perform(work, success, after, progress = 'Saving…') {","async function perform(work, success, after, progress = 'Saving…', refresh = true) {");
  js=once(js,"    const result = await work();","    await preferenceClient.flush();\n    const result = await work();");
  js=once(js,"try { await load(); } catch (error)","try { if (refresh || result?.refreshRequired) await load(); window.dispatchEvent(new CustomEvent('vhbc:data-updated', {detail:state.data})); } catch (error)");
  js=once(js,"  } catch (error) {\n    showError(error);\n    announce('');","  } catch (error) {\n    if (!error.preferencePending) showError(error);\n    announce('');");
  js=once(js,"  state.data = await api('/api/bootstrap');","  await preferenceClient.flush();\n  state.data = await api('/api/bootstrap');\n  preferenceClient.acceptData(state.data);");
  const oldSchedule="state.meetingSchedule = isAdmin() ? await api('/api/admin/meetings') : null;";
  if(js.includes(oldSchedule))js=once(js,oldSchedule,"state.meetingSchedule = isAdmin() ? (state.view === 'organise' ? await api('/api/admin/meetings') : state.meetingSchedule) : null;");
  js=once(js,"function navigate(view) {\n  clearError();","async function navigate(view) {\n  clearError();\n  const navigationVersion=(state.navigationVersion||0)+1; state.navigationVersion=navigationVersion;\n  if (view === 'organise' && isAdmin()) { try { await preferenceClient.flush(); state.meetingSchedule = await api('/api/admin/meetings'); } catch (error) { if(!error.preferencePending)showError(error); return; } }\n  if(state.navigationVersion!==navigationVersion)return;");
  js=once(js,"  let response;","  if (['/api/rating','/api/priority'].includes(path)) request.signal=AbortSignal.timeout(15000);\n  let response;");
  // A missing or malformed response cannot establish whether a write succeeded.
  js=once(js,"catch { throw new Error('The connection failed. Your change has not been confirmed. Please try again.'); }","catch { const error=new Error('The connection failed. Your change has not been confirmed. Please try again.'); error.uncertain=true; throw error; }");
  js=once(js,"catch { throw new Error('The server returned an unexpected response. Please try again.'); }","catch { const error=new Error('The server returned an unexpected response. Please try again.'); error.uncertain=true; throw error; }");
  js=once(js,"    throw new Error(message || (response.status === 401 ? 'Please sign in again.' : 'This change could not be saved. Please try again.'));","    const error=new Error(message || (response.status === 401 ? 'Please sign in again.' : 'This change could not be saved. Please try again.')); error.status=response.status; error.uncertain=response.status>=500 || response.status===408; throw error;");
  const start=js.indexOf('async function saveRating('),end=js.indexOf('function updateGameDraft(',start);
  if(start<0||end<0)throw new Error('Preference adapter anchor missing');
  js=js.slice(0,start)+"function saveRating(gameId, value) { preferenceClient.rating(gameId,value); }\nfunction savePriority(gameId) { preferenceClient.priority(gameId); }\nfunction undoPreference() { preferenceClient.undo(); }\n"+js.slice(end);
  js=once(js,'try { await load(); render(); }',`const preferenceClient=createPreferenceClient({state,root,main,undoButton,games,prefs,rating,same,gameName,capturePreferenceUndo,post,announce,showError,clearError,planHTML});
window.addEventListener('vhbc:refresh', async event => {
  if(state.busy)return;
  const view=event.detail?.view;
  if(['games','meeting','organise'].includes(view))state.view=view;
  state.undo=null; state.priorMeeting=null; state.priorConfirmed=false; state.completionConfirmed=false;
  await perform(async()=>{}, event.detail?.message || 'Updated.', null, 'Refreshing…');
});
try { await load(); render(); }`);
  return js;
}
export function upgradeCommunityClient(source) {
  let js=once(source,"main.querySelectorAll('.mq-game')","main.querySelectorAll('.mq-game:not(.review-card)')");
  const start=js.indexOf('function reloadAt(view,message){'), end=js.indexOf('\nfunction decorate()',start);
  if(start<0||end<0)throw new Error('Community refresh adapter anchor missing');
  js=js.slice(0,start)+"function reloadAt(view,message){ document.getElementById('ct-teach-dialog')?.close(); admin=null; window.dispatchEvent(new CustomEvent('vhbc:refresh',{detail:{view,message}})); }\n"+js.slice(end);
  const duplicate=js.indexOf('// Usually the base app supplies the first bootstrap.');
  if(duplicate<0)throw new Error('Bootstrap adapter anchor missing');
  js=js.slice(0,duplicate)+"// The base app supplies the initial bootstrap through the interceptor above.\n";
  return js;
}
