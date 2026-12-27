import {createMeetingTieBreak} from './tie-break.mjs';
import {allocationBonuses, rotationPoints, ROTATION_POLICY} from './rotation-policy.mjs';
import {memberSizePreferences, matchesSize, sizePartitions, TABLE_SIZE_POLICY} from './table-size-policy.mjs';

/** Exact, deterministic table allocation for up to twelve automatic attendees.
 * Maximise seats, then total preference points. Break ties by priority bonus,
 * meeting-size matches, rotation, recent accommodation and the meeting draw.
 * Size preferences are soft and never legalise Pass, unrated games, an unsupported
 * teaching count, a missing teacher/copy or overlapping players/reservations.
 * A priority is a Want with a one-point boost plus any earned waiting credit.
 * History policy remains in rotation-policy.mjs; no data is mutated here.
 */
const MAX_AUTOMATIC_MEMBERS = 12;
const accepted = rating => rating === 'want' || rating === 'will';
const idKey = id => (typeof id === 'string' && id.length > 0)
  || (typeof id === 'number' && Number.isFinite(id)) ? String(id) : null;
const compareKeys = (a, b) => a < b ? -1 : a > b ? 1 : 0;
const copyKey = (gameKey, memberKey) => JSON.stringify([gameKey, memberKey]);
const exactCounts = value => Array.isArray(value)
  ? [...new Set(value.filter(count => Number.isInteger(count) && count > 0))].sort((a, b) => a - b) : [];

function uniqueRecords(records, label, warnings) {
  const byId = new Map();
  for (const record of Array.isArray(records) ? records : []) {
    const key = idKey(record?.id);
    if (key === null) { warnings.push(`A ${label} with an invalid ID was ignored.`); continue; }
    if (!byId.has(key)) byId.set(key, []);
    byId.get(key).push(record);
  }
  return [...byId.entries()].sort(([a], [b]) => compareKeys(a, b)).flatMap(([key, values]) => {
    if (values.length > 1) { warnings.push(`Duplicate ${label} ID ${key}; those records were ignored until corrected.`); return []; }
    return [{...values[0], key}];
  });
}
function allowsCount(member, gameKey, count) {
  return !member.restrictions.has(gameKey) || member.restrictions.get(gameKey).has(count);
}
function tableReason(game, tableMembers) {
  const priority = tableMembers.filter(member => member.priorityKey === game.key);
  const want = tableMembers.filter(member => member.priorityKey !== game.key && member.ratings[game.key] === 'want');
  const will = tableMembers.filter(member => member.ratings[game.key] === 'will');
  const parts = [];
  if (priority.length) parts.push(`${priority.length} current priority ${priority.length === 1 ? 'pick' : 'picks'}`);
  if (want.length) parts.push(`${want.length} other wanted ${want.length === 1 ? 'choice' : 'choices'}`);
  if (will.length) parts.push(`${will.length} willing ${will.length === 1 ? 'assignment' : 'assignments'}`);
  const boosted = tableMembers.filter(member => member.ratings[game.key] === 'want'
    && (member.accommodation > 0 || (member.priorityKey === game.key && member.waiting > 0)));
  const resting = tableMembers.filter(member => member.priorityKey === game.key && member.priorityRest > 0);
  const fresh = tableMembers.filter(member => rotationPoints(member, game.key) === 25).length;
  const sizeRequested = tableMembers.filter(m => m.tableSizePreferences.length).length;
  const sizeMet = tableMembers.reduce((n, m) => n + matchesSize(m, tableMembers.length), 0);
  return `${parts.join('; ')}. ${fresh} players have not played this in their retained history.${resting.length
    ? ` Recently fulfilled priority boosts are resting for ${resting.map(member => member.name).join(', ')}.` : ''}${boosted.length
    ? ` Recent accommodation or unmet-priority history favours ${boosted.map(member => member.name).join(', ')}.` : ''}${sizeRequested
    ? ` ${sizeMet} of ${sizeRequested} meeting table-size preferences matched.` : ''}`;
}
function betterScores(priority, rotation, accommodation, desire, other, sizeMatches = 0) {
  if (!other) return true;
  const points = desire + priority, otherPoints = other.desire + other.priority;
  if (points !== otherPoints) return points > otherPoints;
  if (priority !== other.priority) return priority > other.priority;
  if (sizeMatches !== (other.sizeMatches || 0)) return sizeMatches > (other.sizeMatches || 0);
  if (rotation !== other.rotation) return rotation > other.rotation;
  return accommodation > other.accommodation;
}

export function allocateTables(input = {}) {
  const draw = createMeetingTieBreak(input.tieBreakSeed);
  const warnings = [];
  const members = uniqueRecords(input.members, 'member', warnings).map(record => ({
    ...record,
    name: typeof record.name === 'string' && record.name ? record.name : record.key,
    ratings: record.ratings && typeof record.ratings === 'object' ? record.ratings : {},
    rawRestrictions: record.restrictions, restrictions: new Map(),
    history: Array.isArray(record.history) ? record.history : [], priorityKey: idKey(record.priorityGameId),
    tableSizePreferences: memberSizePreferences(record, input.tieBreakSeed),
  }));
  const memberByKey = new Map(members.map(member => [member.key, member]));
  const games = uniqueRecords(input.games, 'game', warnings).map(record => ({
    ...record, title: typeof record.title === 'string' && record.title ? record.title : record.key,
    offers: new Map(), rawOffers: Array.isArray(record.offers) ? record.offers : [],
  }));
  const gameByKey = new Map(games.map(game => [game.key, game]));
  for (const member of members) {
    if (member.rawRestrictions && typeof member.rawRestrictions === 'object') {
      for (const [gameKey, counts] of Object.entries(member.rawRestrictions)) {
        member.restrictions.set(gameKey, new Set(exactCounts(counts)));
        if (!Array.isArray(counts)) warnings.push(`${member.name} has an invalid player-count restriction for ${gameByKey.get(gameKey)?.title ?? gameKey}; that game is excluded for them.`);
      }
    }
    if (member.priorityKey !== null && (!gameByKey.has(member.priorityKey) || member.ratings[member.priorityKey] !== 'want')) {
      warnings.push(`${member.name}'s current priority was ignored because it is not an available catalogue entry rated Want.`);
      member.priorityKey = null;
    }
    Object.assign(member, allocationBonuses(member, member.priorityKey));
  }
  for (const game of games) {
    const offersByMember = new Map();
    for (const offer of game.rawOffers) {
      const key = idKey(offer?.userId);
      if (key === null || !memberByKey.has(key)) continue;
      if (!offersByMember.has(key)) offersByMember.set(key, []);
      offersByMember.get(key).push(offer);
    }
    for (const [key, offers] of [...offersByMember].sort(([a], [b]) => compareKeys(a, b))) {
      if (offers.length > 1) { warnings.push(`Duplicate offers from ${memberByKey.get(key).name} for ${game.title}; those offers were ignored until corrected.`); continue; }
      const offer = offers[0];
      if (offer.available === false) continue;
      game.offers.set(key, {userKey:key, own:offer.own === true, teach:offer.teach === true, counts:new Set(exactCounts(offer.counts))});
    }
  }
  const proposedFixed = (Array.isArray(input.fixedTables) ? input.fixedTables : []).map((table, index) => {
    const source = table && typeof table === 'object' ? table : {};
    const gameKey = idKey(source.gameId), teacherKey = idKey(source.teacherId), ownerKey = idKey(source.copyOwnerId);
    const rawMembers = Array.isArray(source.memberIds) ? source.memberIds.map(idKey) : [];
    const memberKeys = [...new Set(rawMembers.filter(key => key !== null))].sort(compareKeys);
    const claims = new Set(memberKeys.filter(key => memberByKey.has(key)));
    if (memberByKey.has(teacherKey)) claims.add(teacherKey);
    return {key:idKey(source.id) ?? JSON.stringify([gameKey, memberKeys, teacherKey, ownerKey, index]),
      gameKey, teacherKey, ownerKey, memberKeys, claims, rawMembers,
      resource:gameKey !== null && ownerKey !== null ? copyKey(gameKey, ownerKey) : null, errors:[]};
  }).sort((a, b) => compareKeys(a.key, b.key));
  const memberClaims = new Map(), copyClaims = new Map();
  for (const table of proposedFixed) {
    const game = gameByKey.get(table.gameKey);
    if (!game) table.errors.push('the game is missing');
    if (!table.rawMembers.length || table.rawMembers.some(key => key === null) || table.rawMembers.length !== table.memberKeys.length) table.errors.push('its player list is empty, invalid or duplicated');
    if (table.memberKeys.some(key => !memberByKey.has(key))) table.errors.push('a named player is not attending');
    if (!table.memberKeys.includes(table.teacherKey)) table.errors.push('the teacher must be one of its players');
    const teachingOffer = game?.offers.get(table.teacherKey);
    if (!teachingOffer?.teach || !teachingOffer.counts.has(table.memberKeys.length)) table.errors.push('the assigned teacher has not offered this exact player count');
    if (!game?.offers.get(table.ownerKey)?.own) table.errors.push('its copy is not confirmed available from an attendee');
    for (const key of table.memberKeys) {
      const member = memberByKey.get(key);
      if (!member || !game) continue;
      if (!accepted(member.ratings[game.key])) table.errors.push(`${member.name} has not accepted this game`);
      if (!allowsCount(member, game.key, table.memberKeys.length)) table.errors.push(`${member.name} has not accepted this player count`);
    }
    for (const key of table.claims) { if (!memberClaims.has(key)) memberClaims.set(key, []); memberClaims.get(key).push(table); }
    if (table.resource !== null) { if (!copyClaims.has(table.resource)) copyClaims.set(table.resource, []); copyClaims.get(table.resource).push(table); }
  }
  for (const [key, tables] of memberClaims) if (tables.length > 1) for (const table of tables) table.errors.push(`${memberByKey.get(key).name} is also named in another pre-arranged table`);
  for (const tables of copyClaims.values()) if (tables.length > 1) for (const table of tables) table.errors.push('the same copy is reserved by another pre-arranged table');
  const heldMembers = new Set(), heldCopies = new Set(), fixedTables = [], feasiblePriorityKeys = new Set();
  let fixedDesire = 0, fixedRotation = 0, fixedSizeMatches = 0;
  for (const table of proposedFixed) {
    for (const key of table.claims) heldMembers.add(key);
    if (table.resource !== null) heldCopies.add(table.resource);
    if (table.errors.length) { warnings.push(`Pre-arranged table ${table.key} needs correction: ${[...new Set(table.errors)].join('; ')}. Its named players and copy are held out of automatic allocation.`); continue; }
    const game = gameByKey.get(table.gameKey), tableMembers = table.memberKeys.map(key => memberByKey.get(key));
    for (const member of tableMembers) {
      fixedDesire += member.ratings[game.key] === 'want' ? 2 : 1;
      fixedRotation += rotationPoints(member, game.key);
      fixedSizeMatches += matchesSize(member, tableMembers.length);
      if (member.priorityKey === game.key) feasiblePriorityKeys.add(member.key);
    }
    fixedTables.push({gameId:game.id, memberIds:tableMembers.map(member => member.id), teacherId:memberByKey.get(table.teacherKey).id,
      copyOwnerId:memberByKey.get(table.ownerKey).id, fixed:true,
      reason:'Pre-arranged table; willingness, exact player counts, teacher and copy have been checked.'});
  }
  const automaticMembers = members.filter(member => !heldMembers.has(member.key));
  if (draw) automaticMembers.sort((a, b) => draw.compare('member', a.key, b.key));
  const fixedSeated = fixedTables.reduce((count, table) => count + table.memberIds.length, 0);
  const finish = (automaticTables, automaticScore) => {
    const tables = [...fixedTables, ...automaticTables].map(table => ({...table, sizePreferences:table.memberIds.map(id => { const m=memberByKey.get(idKey(id)); return {memberId:id,preferences:m.tableSizePreferences,players:table.memberIds.length,matched:m.tableSizePreferences.length ? !!matchesSize(m,table.memberIds.length) : null}; })})), seated = new Set(tables.flatMap(table => table.memberIds.map(idKey)));
    return {tables, rotationPolicy:ROTATION_POLICY, tableSizePolicy:TABLE_SIZE_POLICY,
      ...(draw ? {tieBreak:{...draw.details}} : {}), unassignedMemberIds:members.filter(member => !seated.has(member.key)).map(member => member.id),
      warnings:[...new Set(warnings)].sort(compareKeys),
      score:{seated:fixedSeated + automaticScore.seated, preferencePoints:fixedDesire + automaticScore.desire + automaticScore.priority,
        priorityAndFairness:automaticScore.priority + automaticScore.accommodation,
        priority:automaticScore.priority, tableSizeMatches:fixedSizeMatches + (automaticScore.sizeMatches || 0),
        accommodation:automaticScore.accommodation, rotation:fixedRotation + automaticScore.rotation, desire:fixedDesire + automaticScore.desire},
      sizePreferences:members.map(m => {const table=tables.find(t=>t.memberIds.some(id=>idKey(id)===m.key));return {memberId:m.id,preferences:m.tableSizePreferences,players:table?.memberIds.length??null,matched:m.tableSizePreferences.length ? !!table && !!matchesSize(m,table.memberIds.length) : null};}),
      feasiblePriorityMemberIds:members.filter(member => feasiblePriorityKeys.has(member.key)).map(member => member.id)};
  };
  const empty = {seated:0, priority:0, rotation:0, accommodation:0, desire:0, sizeMatches:0};
  if (automaticMembers.length > MAX_AUTOMATIC_MEMBERS) { warnings.push(`Automatic allocation supports at most ${MAX_AUTOMATIC_MEMBERS} people after pre-arranged tables; ${automaticMembers.length} remain. No automatic tables were guessed.`); return finish([], empty); }
  if (!automaticMembers.length) return finish([], empty);
  const count = automaticMembers.length, size = 1 << count, fullMask = size - 1;
  const populations = new Uint8Array(size), firstIndices = new Uint8Array(size);
  for (let mask = 1; mask < size; mask++) {const bit=mask & -mask; populations[mask]=populations[mask ^ bit]+1; firstIndices[mask]=31-Math.clz32(bit);}
  const orderedGames = draw ? games.slice().sort((a,b)=>draw.compare('game',a.key,b.key)) : games;
  let dp = new Array(size);
  dp[0] = {priority:0, rotation:0, accommodation:0, desire:0, sizeMatches:0, previous:null, optionMask:0, gameOptions:null};
  for (const game of orderedGames) {
    const owners=[...game.offers.values()].filter(offer=>offer.own && !heldCopies.has(copyKey(game.key,offer.userKey))).map(offer=>offer.userKey).sort(draw?(a,b)=>draw.compare('copy:'+game.key,a,b):compareKeys);
    if (!owners.length) continue;
    const teachersAtCount=new Int32Array(count+1), eligibleAtCount=new Int32Array(count+1);
    // Quarter points are exact in binary. Integer arrays would discard waiting credit.
    const memberPriority=new Float32Array(count),memberDesire=new Uint8Array(count),memberRotation=new Int16Array(count),memberAccommodation=new Int16Array(count);
    let eligibleMask=0;
    for(let index=0;index<count;index++){
      const member=automaticMembers[index];if(!accepted(member.ratings[game.key]))continue;
      const bit=1<<index,offer=game.offers.get(member.key);
      memberDesire[index]=member.ratings[game.key]==='want'?2:1;
      memberAccommodation[index]=member.ratings[game.key]==='want'?member.accommodation:0;
      if(member.priorityKey===game.key)memberPriority[index]=member.priorityBase+member.waiting;
      memberRotation[index]=rotationPoints(member,game.key);
      for(let players=1;players<=count;players++){if(!allowsCount(member,game.key,players))continue;eligibleAtCount[players]|=bit;if(offer?.teach&&offer.counts.has(players))teachersAtCount[players]|=bit;}
    }
    const teacherForTable=new Uint8Array(size);
    for(let mask=1;mask<size;mask++){
      const players=populations[mask];if((mask&eligibleAtCount[players])!==mask)continue;
      const teachers=mask&teachersAtCount[players];if(!teachers)continue;
      teacherForTable[mask]=firstIndices[teachers]+1;eligibleMask|=mask;
      for(let bits=mask;bits;bits&=bits-1){const member=automaticMembers[firstIndices[bits]];if(member.priorityKey===game.key)feasiblePriorityKeys.add(member.key);}
    }
    if(!eligibleMask)continue;
    const tableCount=new Uint8Array(size).fill(255);tableCount[0]=0;
    const firstTable=new Uint16Array(size),priorityForMask=new Float32Array(size),desireForMask=new Uint8Array(size),rotationForMask=new Int16Array(size),accommodationForMask=new Int16Array(size);
    for(let mask=1;mask<size;mask++){
      const bit=mask&-mask,index=firstIndices[mask];
      priorityForMask[mask]=priorityForMask[mask^bit]+memberPriority[index];desireForMask[mask]=desireForMask[mask^bit]+memberDesire[index];
      rotationForMask[mask]=rotationForMask[mask^bit]+memberRotation[index];accommodationForMask[mask]=accommodationForMask[mask^bit]+memberAccommodation[index];
      if((mask&eligibleMask)!==mask)continue;
      if(teacherForTable[mask]){tableCount[mask]=1;firstTable[mask]=mask;}
      else if(owners.length>1)for(let subset=(mask-1)&mask;subset;subset=(subset-1)&mask){
        if(!(subset&bit)||!teacherForTable[subset])continue;
        const candidateCount=tableCount[mask^subset]+1;if(candidateCount>owners.length||candidateCount>tableCount[mask])continue;
        if(candidateCount<tableCount[mask]||!firstTable[mask]||subset<firstTable[mask]){tableCount[mask]=candidateCount;firstTable[mask]=subset;}
      }
    }
    const sizeOptions=sizePartitions(automaticMembers,teacherForTable,populations,owners.length);
    const gameOptions={game,owners,teacherForTable,firstTable,sizeOptions},next=dp.slice();
    for(let covered=0;covered<size;covered++){
      const previous=dp[covered];if(!previous)continue;const available=eligibleMask&(fullMask^covered);
      for(let subset=available;subset;subset=(subset-1)&available){
        if((sizeOptions?sizeOptions.copies[subset]:tableCount[subset])>owners.length)continue;
        const combined=covered|subset,priority=previous.priority+priorityForMask[subset],desire=previous.desire+desireForMask[subset];
        const rotation=previous.rotation+rotationForMask[subset],accommodation=previous.accommodation+accommodationForMask[subset];
        const sizeMatches=previous.sizeMatches+(sizeOptions?.matches[subset]||0);
        if(!betterScores(priority,rotation,accommodation,desire,next[combined],sizeMatches))continue;
        next[combined]={priority,rotation,accommodation,desire,sizeMatches,previous,optionMask:subset,gameOptions};
      }
    }
    dp=next;
  }
  let bestMask=0,best=dp[0];
  for(let mask=1;mask<size;mask++){
    const candidate=dp[mask];if(!candidate)continue;
    if(populations[mask]>populations[bestMask]||(populations[mask]===populations[bestMask]&&betterScores(candidate.priority,candidate.rotation,candidate.accommodation,candidate.desire,best,candidate.sizeMatches))){bestMask=mask;best=candidate;}
  }
  const automaticTables=[];
  for(let node=best;node?.gameOptions;node=node.previous){
    const {game,owners,teacherForTable,firstTable,sizeOptions}=node.gameOptions;
    let remaining=node.optionMask,copyIndex=0,copyCount=sizeOptions?.copies[node.optionMask];
    while(remaining){
      const mask=sizeOptions?sizeOptions.firstByCount[copyCount][remaining]:firstTable[remaining];
      const tableMembers=automaticMembers.filter((_,index)=>mask&(1<<index)).sort((a,b)=>compareKeys(a.key,b.key));
      automaticTables.push({gameId:game.id,memberIds:tableMembers.map(member=>member.id),teacherId:automaticMembers[teacherForTable[mask]-1].id,copyOwnerId:memberByKey.get(owners[copyIndex]).id,fixed:false,reason:tableReason(game,tableMembers)});
      copyIndex++;copyCount--;remaining^=mask;
    }
  }
  automaticTables.sort((a,b)=>compareKeys(idKey(a.gameId),idKey(b.gameId))||compareKeys(JSON.stringify(a.memberIds.map(idKey)),JSON.stringify(b.memberIds.map(idKey))));
  return finish(automaticTables,{seated:populations[bestMask],priority:best.priority,rotation:best.rotation,accommodation:best.accommodation,desire:best.desire,sizeMatches:best.sizeMatches});
}
export default allocateTables;
