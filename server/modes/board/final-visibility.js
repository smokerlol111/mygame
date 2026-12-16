const normalized = value => String(value || '').trim().toLocaleLowerCase('uk');
const count = (value, length) => Math.max(0, Math.min(length, Math.floor(Number(value) || 0)));
const rowsShown = (rows, revealed) => rows.map((row, index) => index >= rows.length - count(revealed, rows.length) ? { ...row } : {});
function finalPhase(state) {
  return (state.paused ? state.pausedPhase : state.phase) === 'final_result';
}
function publicFinalState(state) {
  if (!finalPhase(state)) {
    const phase=state.paused?state.pausedPhase:state.phase;
    return phase==='final_review' ? {...state,players:(state.players||[]).map(player=>({...player,finalAnswer:''}))} : state;
  }
  const finalRows = state.finalResults || [], seasonRows = state.seasonFinal?.leaderboard || [];
  const activeRows = state.seasonCeremonyActive ? seasonRows : finalRows;
  const revealed = state.seasonCeremonyActive ? state.seasonRevealCount : state.finalRevealCount;
  const visible = activeRows.slice(activeRows.length - count(revealed, activeRows.length));
  const players = (state.players || []).map(player => {
    const announced = visible.some(row => (row.id || row.playerId) === player.id || normalized(row.name) === normalized(player.name));
    return { ...player, score: announced ? player.score : null, finalAnswer: announced ? player.finalAnswer : '' };
  });
  return {
    ...state, players,
    finalResults: state.finalResults ? rowsShown(finalRows, state.finalRevealCount) : null,
    seasonFinal: state.seasonFinal ? { ...state.seasonFinal, leaderboard: rowsShown(seasonRows, state.seasonCeremonyActive ? state.seasonRevealCount : 0) } : null,
  };
}
function pendingFinalRooms(rooms) {
  const pending = [];
  for (const room of rooms.values()) {
    if (room.savingSeasonResult) { pending.push(room); continue; }
    if (!finalPhase(room)) continue;
    const finalRows = room.finalResults || [], seasonRows = room.seasonFinal?.leaderboard || [];
    const waiting = seasonRows.length ? count(room.seasonRevealCount, seasonRows.length) < seasonRows.length : count(room.finalRevealCount, finalRows.length) < finalRows.length;
    if (waiting)
      pending.push(room);
  }
  return pending;
}
const pendingFinalRoomCodes = rooms => pendingFinalRooms(rooms).map(room=>room.code);
module.exports = { publicFinalState, pendingFinalRoomCodes };
