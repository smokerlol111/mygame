// Real Socket.IO handlers with isolated storage; IPC only arranges board fixtures.
const assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { startFixture } = require('./lib/player-obs-fixture');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const cases = [
  ['text', 'kinohardkor', 0, 0, 0],
  ['imageReveal', 'kinohardkor', 0, 2, 4],
  ['emoji', 'season2-kinohardkor-2', 0, 1, 0],
  ['audio', 'back-to-2000s-test', 0, 1, 0],
  ['audioImage', 'halloween-special-2026', 0, 4, 4],
  ['video', 'back-to-2000s-test', 0, 1, 2],
  ['videoStop', 'back-to-2000s-test', 0, 4, 3],
  ['audioReveal', 'back-to-2000s-test', 0, 1, 4],
  ['numericClosest', 'general-knowledge', 0, 1, 3],
  ['triplet', 'season2-kinohardkor-2', 0, 3, 2],
];

async function main() {
  const server = await startFixture(), sockets = [];
  const connect = async () => {
    const socket = io(server.url, { transports: ['websocket'], reconnection: false });
    sockets.push(socket);
    socket.on('state', state => { socket.state = state; });
    await new Promise((resolve, reject) => {
      socket.once('connect', resolve); socket.once('connect_error', reject);
    });
    return socket;
  };
  const send = (socket, event, payload) => socket.timeout(4000).emitWithAck(event, payload);
  const ok = async (socket, event, payload) => {
    const result = await send(socket, event, payload);
    assert.equal(result.ok, true, event + ': ' + result.error);
    return result;
  };
  const wait = async condition => {
    const deadline = Date.now() + 4000;
    while (!condition()) {
      assert.ok(Date.now() < deadline, 'state delivery timed out');
      await sleep(10);
    }
  };
  try {
    for (const [kind, gameId, round, ci, qi] of cases) {
      const host = await connect();
      const { code } = await ok(host, 'createRoom', {
        hostKey: 'player-obs-test-host', hostToken: 'manual-buzz-host', gameId,
      });
      const player = await connect(), earlyPlayer = await connect();
      await ok(player, 'joinPlayer', { code, name: 'Ready player' });
      await ok(earlyPlayer, 'joinPlayer', { code, name: 'Early player' });
      const screen = await connect();
      await ok(screen, 'joinScreen', { code });
      await server.ask({ action: 'fixture', code, fields: { phase: 'board', round, specialCells: {} } });
      await ok(host, 'chooseTile', { code, ci, qi });
      const phase = kind === 'audioReveal' ? 'buzz'
        : kind === 'numericClosest' ? 'numeric_ready'
        : kind === 'triplet' ? 'triplet_question' : 'question';
      const views = [host, player, earlyPlayer, screen];
      await wait(() => views.every(view => view.state?.phase === phase));
      if (['numericClosest', 'triplet'].includes(kind)) {
        assert.equal(host.state.buzzOpensAt, null, kind + ': written/exclusive mechanic is retained');
      } else if (kind === 'audioReveal') {
        assert.ok(host.state.buzzOpensAt > 0, 'Audio Reveal opens automatically');
        const before = host.state.current.value;
        await ok(host, 'revealAudioStep', { code });
        await wait(() => views.every(view => view.state.current.revealStage === 1));
        assert.ok(host.state.current.value < before, 'next fragment retains decreasing value');
        assert.equal(host.state.phase, 'buzz', 'next audio fragment keeps BUZZ open');
        await ok(player, 'buzz', { code, pressedAtServerTime: Date.now() });
        await wait(() => views.every(view => view.state.phase === 'answering'));
      } else {
        assert.equal(host.state.buzzOpensAt, null, kind + ': no automatic opening scheduled');
        const early = await send(earlyPlayer, 'buzz', { code, pressedAtServerTime: Date.now() });
        assert.equal(early.falseStart, true, kind + ': early press cannot win');
        if (['audio', 'audioImage', 'video', 'videoStop'].includes(kind)) {
          const event = kind.startsWith('video') ? 'hostVideoControl' : 'hostAudioControl';
          for (const [action, time] of [['play', 0], ['seek', 1], ['pause', 1]]) {
            await ok(host, event, { code, action, time });
          }
          assert.equal(host.state.phase, 'question', kind + ': playback controls do not open BUZZ');
        }
        const unready = await send(host, 'openBuzz', { code });
        assert.equal(unready.ok, false, kind + ': existing synchronization requirement is retained');
        for (const socket of [player, earlyPlayer]) {
          await ok(socket, 'reportNetworkStats', { code, rttMs: 20, jitterMs: 1, samples: 5 });
        }
        const opened = await ok(host, 'openBuzz', { code });
        assert.ok(opened.opensAt > Date.now(), kind + ': synchronized lead-in is retained');
        await wait(() => views.every(view => view.state.phase === 'buzz'));
        await sleep(Math.max(0, opened.opensAt - Date.now()) + 30);
        await ok(player, 'buzz', { code, pressedAtServerTime: Date.now() });
        await wait(() => views.every(view => view.state.phase === 'answering'));
        assert.equal(host.state.buzzer, player.state.players.find(p => p.name === 'Ready player').id);
      }
      await ok(host, 'closeRoom', { code });
      for (const socket of views) socket.disconnect();
      console.log('PASS manual BUZZ: ' + kind);
    }
  } finally {
    for (const socket of sockets) socket.disconnect();
    server.stop();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
