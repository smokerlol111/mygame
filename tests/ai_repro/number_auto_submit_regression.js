// Real PLAYER pages and Socket.IO against an isolated in-process server.
// Shorten only fixture countdowns; production defaults remain 30 seconds + 2 seconds for delivery.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { io } = require('socket.io-client');
const { JSDOM, VirtualConsole } = require('jsdom');
const { REPO_ROOT, REPLAY_CATALOG } = require('./lib/server');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const errors = [];
process.on('uncaughtException', error => errors.push(error.stack));
process.on('unhandledRejection', error => errors.push(String(error)));

async function waitFor(check, label) {
  const deadline = Date.now() + 6000;
  while (!check()) {
    assert.deepEqual(errors, [], label);
    assert.ok(Date.now() < deadline, `Timed out: ${label}`);
    await sleep(15);
  }
  assert.deepEqual(errors, [], label);
}

async function main() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'smokerlol-number-auto-'));
  process.env.DATA_DIR = dataDir;
  for (const key of ['DATABASE_URL', 'PGSSL', 'DISCORD_BOT_TOKEN', 'DISCORD_GUILD_ID', 'DISCORD_VOICE_CHANNEL_ID']) delete process.env[key];
  const { createApplication } = require('../../server/app');
  const { createBoardTimers } = require('../../server/modes/board/timers');
  const { createBoardState } = require('../../server/modes/board/state');
  const { loadGameCatalog } = require('../../server/game-catalog');
  const { getRoomGame } = loadGameCatalog(REPO_ROOT, REPLAY_CATALOG);
  const publicState = createBoardState({ getRoomGame });
  const runtime = createApplication({ rootDir: REPO_ROOT, env: { ...process.env, HOST_KEY: '', GAMES_INDEX_FILE: REPLAY_CATALOG } });
  const emitState = room => {
    // Numeric fixture exercises the local-clock fallback without the zero broadcast;
    // first-turn fixture exercises the normal authoritative zero broadcast.
    if (room.phase === 'numeric_question' && room.numericEndsAt && Date.now() >= room.numericEndsAt) return;
    runtime.io.to(room.code).emit('state', publicState(room));
  };
  const timers = createBoardTimers({ rooms: runtime.rooms, emitState });
  const pages = [];
  let host, room;
  const emit = (event, payload = {}) => host.timeout(4000).emitWithAck(event, { code: room?.code, ...payload });
  const ok = async (event, payload) => {
    const result = await emit(event, payload);
    assert.equal(result.ok, true, `${event}: ${JSON.stringify(result)}`);
    return result;
  };
  try {
    await new Promise(resolve => runtime.server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${runtime.server.address().port}`;
    host = io(url, { transports: ['websocket'], reconnection: false });
    await waitFor(() => host.connected, 'HOST connection');
    const created = await ok('createRoom', { gameId: 'general-knowledge', hostToken: 'number-auto-regression' });
    room = runtime.rooms.get(created.code);
    for (const name of ['Automatic', 'Manual', 'Blank', 'Invalid']) {
      const virtualConsole = new VirtualConsole();
      virtualConsole.on('jsdomError', error => errors.push(error.detail?.message || error.message));
      const dom = await JSDOM.fromURL(`${url}/play?room=${room.code}`, {
        runScripts: 'dangerously', resources: 'usable', pretendToBeVisual: true, virtualConsole,
        beforeParse(win) {
          for (const method of ['pause', 'load']) win.HTMLMediaElement.prototype[method] = function () {};
          win.HTMLMediaElement.prototype.play = () => Promise.resolve();
          win.alert = message => errors.push(`Unexpected alert: ${message}`);
        },
      });
      pages.push(dom);
      await waitFor(() => dom.window.document.getElementById('join'), 'join form');
      dom.window.document.getElementById('name').value = name;
      dom.window.document.getElementById('join').click();
      await waitFor(() => room.players.some(p => p.name === name), 'joined ' + name);
      await waitFor(() => dom.window.eval('joined && state?.phase === "lobby"'), 'joined page ' + name);
      dom.window.eval(`window.answerEvents=[];const emitOriginal=socket.emit.bind(socket);socket.emit=(event,...args)=>{if(event==='submitFirstTurnAnswer'||event==='submitNumericAnswer')answerEvents.push(event);return emitOriginal(event,...args)};`);
    }
    const doc = i => pages[i].window.document;
    const pid = i => pages[i].window.localStorage.getItem('sgPlayerId');
    for (const firstTurn of [true, false]) {
      const inputId = firstTurn ? 'firstTurnAnswer' : 'numericAnswer';
      const event = firstTurn ? 'submitFirstTurnAnswer' : 'submitNumericAnswer';
      const buttonId = firstTurn ? 'sendFirstTurn' : 'sendNumeric';
      const answers = () => firstTurn ? room.firstTurnAnswers : room.numericAnswers;
      if (firstTurn) {
        await ok('startGame');
        await ok('startFirstTurnTimer');
      } else {
        for (const player of room.players) await ok('revealNextFirstTurnResult');
        await ok('beginRoundOne');
        room.current = { type: 'normal', questionType: 'numericClosest', ci: 0, qi: 0 };
        room.numericChallenge = { question: 'Fixture number', answer: -1.5, value: 1000 };
        room.phase = 'numeric_ready';
        await ok('startNumericTimer');
      }
      await waitFor(() => pages.every(p => p.window.document.getElementById(inputId)), 'all answer inputs').catch(error => {
        console.error(pages.map(p => ({ phase: p.window.eval('state?.phase'), quiz: p.window.eval('state?.firstTurnQuiz'), text: p.window.document.getElementById('app').textContent })));
        throw error;
      });
      doc(0).getElementById(inputId).value = firstTurn ? '123' : '-1,5';
      doc(1).getElementById(inputId).value = '0';
      doc(2).getElementById(inputId).value = '';
      doc(3).getElementById(inputId).value = firstTurn ? '1000000001' : '-';
      doc(1).getElementById(buttonId).click();
      await waitFor(() => answers()[pid(1)] === 0, 'manual zero accepted');
      await sleep(35);
      assert.equal(doc(0).getElementById(inputId).value, firstTurn ? '123' : '-1,5', 'another answer does not erase typing');
      assert.equal(JSON.stringify(publicState(room)).includes(firstTurn ? '"123"' : '-1,5'), false, 'unfinished answers stay private');

      // Pause must neither submit nor lose the typed draft.
      await ok('togglePause');
      await waitFor(() => pages[0].window.eval('state.phase') === 'paused', 'paused page');
      await sleep(250);
      assert.equal(answers()[pid(0)], undefined);
      if (firstTurn) room.pauseFirstTurnRemaining = 150;
      else room.pauseNumericRemaining = 150;
      await ok('togglePause');
      await waitFor(() => doc(0).getElementById(inputId), 'resumed input');
      assert.equal(doc(0).getElementById(inputId).value, firstTurn ? '123' : '-1,5');
      const start = firstTurn ? timers.startFirstTurnCountdown : timers.startNumericCountdown;
      start(room, 150);
      emitState(room);
      await waitFor(() => Object.hasOwn(answers(), pid(0)), 'automatic answer received after zero');
      assert.equal(answers()[pid(0)], firstTurn ? 123 : -1.5);
      assert.equal(answers()[pid(1)], 0, 'manual answer is not replaced');
      assert.equal(answers()[pid(2)], undefined, 'blank is not treated as zero');
      assert.equal(answers()[pid(3)], undefined, 'invalid/incomplete number is not submitted');
      assert.equal(pages[0].window.eval(`answerEvents.filter(e=>e===${JSON.stringify(event)}).length`), 1);
      assert.equal(pages[1].window.eval(`answerEvents.filter(e=>e===${JSON.stringify(event)}).length`), 1);
      const finish = firstTurn ? 'revealFirstTurnResults' : 'finishNumericQuestion';
      assert.equal((await emit(finish)).ok, false, 'HOST cannot close the delivery window early while answers are missing');
      // A packet received in the window is allowed; duplicate submissions remain rejected.
      const duplicate = await pages[0].window.eval(`socket.timeout(3000).emitWithAck(${JSON.stringify(event)},${JSON.stringify({code: room.code, answer: '999'})})`);
      assert.equal(duplicate.ok, false);
      emitState(room); emitState(room);
      await sleep(40);
      assert.equal(pages[0].window.eval(`answerEvents.filter(e=>e===${JSON.stringify(event)}).length`), 2, 'only the deliberate duplicate adds an event');
      await waitFor(() => firstTurn ? room.firstTurnTimerStatus === 'expired' : room.numericEndsAt === null, 'delivery window closed');
      const late = await pages[2].window.eval(`socket.timeout(3000).emitWithAck(${JSON.stringify(event)},${JSON.stringify({code: room.code, answer: '123'})})`);
      assert.equal(late.ok, false, 'late answer is rejected');
      await ok(finish);
      const results = firstTurn ? room.firstTurnResults : room.numericResults;
      assert.equal(results.find(r => r.id === pid(0)).answer, firstTurn ? 123 : -1.5);
      assert.ok(results.find(r => r.id === pid(2)).noAnswer);
      assert.ok(results.find(r => r.id === pid(3)).noAnswer);
      if (!firstTurn) assert.equal(room.players.find(p => p.id === pid(0)).score, 1000, 'closest automatic answer scores normally');
      console.log(`PASS: ${firstTurn ? 'first-turn' : 'numeric'} autosubmit, manual zero, blank/invalid input, pause/draft, privacy, duplicates, deadline and results`);
    }
    await ok('closeRoom');
    assert.deepEqual(errors, []);
  } finally {
    for (const dom of pages) { dom.window.eval('socket.disconnect()'); dom.window.close(); }
    host?.disconnect();
    for (const r of runtime.rooms.values()) {
      clearTimeout(r.firstTurnTimer); clearTimeout(r.numericTimer);
    }
    runtime.stopPresenceMonitor();
    await new Promise(resolve => runtime.io.close(resolve));
    // Only remove the uniquely-created fixture directory beneath the system temp directory.
    if (path.dirname(dataDir) === os.tmpdir() && path.basename(dataDir).startsWith('smokerlol-number-auto-')) fs.rmSync(dataDir, {recursive: true, force: true});
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
