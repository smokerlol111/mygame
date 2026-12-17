// Isolated protocol checks. No real camera, VDO request, season writes or live room.
const assert = require('node:assert/strict');
const { io } = require('socket.io-client');
const { startServer } = require('./lib/server');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  const server = await startServer({ HOST_KEY:'host-camera-test', VDO_NINJA_ENABLED:'true', PLAYER_OBS_ENABLED:'true' });
  const sockets = [];
  const connect = async () => {
    const socket = io(server.url, { transports:['websocket'], reconnection:false }); sockets.push(socket);
    await new Promise((resolve, reject) => { socket.once('connect', resolve); socket.once('connect_error', reject); }); return socket;
  };
  const emit = (s, event, data = {}) => s.timeout(4000).emitWithAck(event, data).catch(error => { throw new Error(event + ': ' + error.message); });
  const ok = async (s, event, data) => { const r = await emit(s, event, data); assert.equal(r.ok, true, event + ': ' + (r.error || '')); return r; };
  const ticket = invite => new URLSearchParams(invite.invitePath.split('#')[1]).get('ticket');
  const game = state => ({ phase:state.phase, round:state.round, paused:state.paused, current:state.current,
    buzzer:state.buzzer, turnPlayerId:state.turnPlayerId, players:state.players.map(p => ({id:p.id,score:p.score,cameraSlot:p.cameraSlot})) });
  try {
    const host = await connect(), created = await ok(host, 'createRoom', { hostKey:'host-camera-test', hostToken:'host-camera-private', gameId:'general-knowledge' });
    const code = created.code, people = [], observers = [], publishers = [];
    let state = created.state, publicUpdates = 0;
    host.on('state', value => { state = value; publicUpdates++; });
    for (let i = 0; i < 4; i++) {
      const socket = await connect(), joined = await ok(socket, 'joinPlayer', {code,name:'Player ' + i});
      people.push({...joined,socket});
      await ok(socket, 'cameraSubscribe', {code,role:'player'});
      const invite = await ok(socket, 'cameraPrepare', {code}), publisher = await connect(); publishers.push(publisher);
      await ok(publisher, 'cameraPublisherConnect', {code,ticket:ticket(invite)});
      const config = await ok(socket, 'playerObsStreaming', {code,streaming:true});
      const token = new URL(server.url + config.path).hash.slice('#playerObs='.length), obs = await connect();
      await ok(obs, 'joinScreen', {code,mode:'player',token});
      await ok(obs, 'cameraSubscribe', {code,role:'playerObs',token}); observers.push(obs);
    }
    const initial = await ok(host, 'cameraSubscribe', {code,role:'host'});
    const obs = await connect(); await ok(obs, 'joinScreen', {code});
    const obsToken = new URL(server.url + initial.obsPath).hash.slice('#camera='.length);
    await ok(obs, 'cameraSubscribe', {code,role:'obs',token:obsToken});
    const anonymous = await connect(); await ok(anonymous, 'joinScreen', {code});
    assert.equal((await emit(anonymous, 'cameraStop', {code:'MISSING'})).ok, false);
    await sleep(30);
    const baseline = game(state); publicUpdates = 0;
    for (const socket of [anonymous, ...people.map(p => p.socket), obs, ...observers]) {
      assert.equal((await emit(socket, 'cameraPrepare', {code,target:'host'})).ok, false);
      assert.equal((await emit(socket, 'cameraStop', {code,target:'host'})).ok, false);
      assert.equal((await emit(socket, 'cameraControl', {code,target:'host',action:'visible',visible:false})).ok, false);
    }
    const prepared = await ok(host, 'cameraPrepare', {code,target:'host'}), hostTicket = ticket(prepared);
    const publisher = await connect(), push = await ok(publisher, 'cameraPublisherConnect', {code,ticket:hostTicket});
    assert.equal(new URL(push.pushURL).searchParams.get('audiodevice'), '0');
    assert.ok(!push.pushURL.includes('host-camera-private'));
    assert.equal((await emit(await connect(), 'cameraPublisherConnect', {code,ticket:hostTicket})).ok, false, 'one host publisher');
    const configuration = await ok(host, 'cameraSubscribe', {code,role:'host'});
    assert.equal(configuration.cameras.length, 4); assert.equal(configuration.hostCamera.playerId, 'host');
    assert.ok(configuration.hostCamera.viewURL); assert.equal(state.players.length, 4);
    const secrets = [hostTicket, push.pushURL, configuration.hostCamera.viewURL, new URL(push.pushURL).searchParams.get('push')];
    for (const secret of secrets) assert.ok(!JSON.stringify(state).includes(secret), 'public game state has no host-camera credential');
    for (const p of people) {
      const own = await ok(p.socket, 'cameraSubscribe', {code,role:'player'});
      assert.equal(own.hostCamera, undefined); assert.equal(own.cameras.length, 1);
      for (const secret of secrets) assert.ok(!JSON.stringify(own).includes(secret));
    }
    for (let i = 0; i < observers.length; i++) {
      const config = await ok(people[i].socket, 'playerObsConfigure', {code});
      const token = new URL(server.url + config.path).hash.slice('#playerObs='.length);
      const received = await ok(observers[i], 'cameraSubscribe', {code,role:'playerObs',token});
      assert.equal(received.hostCamera.viewURL, configuration.hostCamera.viewURL, 'every personal OBS receives host VIEW');
      assert.equal(received.cameras.length, 4);
      assert.ok(!JSON.stringify(received).includes(hostTicket)); assert.ok(!JSON.stringify(received).includes(push.pushURL));
    }
    await ok(people[0].socket, 'playerObsSettings', {code,settings:{showCameras:false}});
    const personal = await ok(people[0].socket, 'playerObsConfigure', {code});
    const personalToken = new URL(server.url + personal.path).hash.slice('#playerObs='.length);
    assert.equal((await emit(observers[0], 'cameraSubscribe', {code,role:'playerObs',token:personalToken})).ok, false, 'personal camera preference also protects host VIEW');
    await ok(people[0].socket, 'playerObsSettings', {code,settings:{showCameras:true}});
    await ok(observers[0], 'cameraSubscribe', {code,role:'playerObs',token:personalToken});
    assert.equal((await emit(anonymous, 'cameraReceiverStatus', {code,playerId:'host',revision:0,status:'active'})).ok, false);
    await ok(obs, 'cameraReceiverStatus', {code,playerId:'host',revision:0,status:'active'});
    assert.equal((await ok(host, 'cameraSubscribe', {code,role:'host'})).hostCamera.status, 'active');
    await ok(host, 'cameraControl', {code,target:'host',action:'visible',visible:false});
    assert.equal((await ok(host, 'cameraSubscribe', {code,role:'host'})).hostCamera.status, 'hidden');
    await ok(host, 'cameraControl', {code,target:'host',action:'visible',visible:true});
    await ok(host, 'cameraControl', {code,target:'host',action:'reconnect'});
    assert.equal((await emit(obs, 'cameraReceiverStatus', {code,playerId:'host',revision:0,status:'active'})).ok, false, 'stale revision denied');
    assert.equal((await emit(host, 'cameraControl', {code,target:'host',action:'slot',slot:0})).ok, false, 'host has no player slot');
    await ok(host, 'cameraStop', {code,target:'host'});
    let snapshot = await ok(host, 'cameraSubscribe', {code,role:'host'});
    assert.equal(snapshot.hostCamera.enabled, false); assert.ok(snapshot.cameras.every(c => c.enabled));
    await ok(publisher, 'cameraPublisherConnect', {code,ticket:hostTicket});
    await ok(host, 'cameraControl', {code,target:'host',action:'reset'});
    assert.equal((await emit(publisher, 'cameraPublisherConnect', {code,ticket:hostTicket})).ok, false, 'reset revokes old host ticket');
    const replaced = await ok(host, 'cameraPrepare', {code,target:'host'});
    assert.notEqual(ticket(replaced), hostTicket);
    await ok(publisher, 'cameraPublisherConnect', {code,ticket:ticket(replaced)});
    publisher.disconnect();
    await sleep(30); assert.equal(people.every(p => p.socket.connected), true);
    const reconnectedPublisher = await connect();
    await ok(reconnectedPublisher, 'cameraPublisherConnect', {code,ticket:ticket(replaced)});
    // Camera commands and status updates must never publish or mutate game state.
    await sleep(40); assert.equal(publicUpdates, 0); assert.deepEqual(game(state), baseline);
    const refreshed = await ok(host, 'rejoinHost', {code,hostToken:'host-camera-private'});
    assert.deepEqual(game(refreshed.state), baseline);
    await ok(host, 'adjustScore', {code,playerId:people[0].playerId,amount:100});
    const scored = await ok(host, 'rejoinHost', {code,hostToken:'host-camera-private'});
    assert.equal(scored.state.players[0].score, baseline.players[0].score + 100, 'game commands still work');
    const outsider = await connect(), other = await ok(outsider, 'createRoom', {hostKey:'host-camera-test',gameId:'general-knowledge'});
    await ok(outsider, 'cameraSubscribe', {code:other.code,role:'host'});
    assert.equal((await emit(outsider, 'cameraPrepare', {code,target:'host'})).ok, false, 'room-scoped HOST authorization');
    assert.equal((await emit(await connect(), 'cameraPublisherConnect', {code:other.code,ticket:ticket(replaced)})).ok, false);
    // HOST may publish even before a single player joins.
    const empty = await ok(outsider, 'cameraPrepare', {code:other.code,target:'host'}), emptyPublisher = await connect();
    await ok(emptyPublisher, 'cameraPublisherConnect', {code:other.code,ticket:ticket(empty)});
    await ok(emptyPublisher, 'cameraStop', {code:other.code});
    await ok(host, 'cameraControl', {code,action:'room',enabled:false});
    snapshot = await ok(host, 'cameraSubscribe', {code,role:'host'});
    assert.equal(snapshot.hostCamera.enabled, false); assert.ok(snapshot.cameras.every(c => !c.enabled));
    assert.equal((await emit(reconnectedPublisher, 'cameraPublisherConnect', {code,ticket:ticket(replaced)})).ok, false);
    await ok(host, 'closeRoom', {code});
    await ok(outsider, 'closeRoom', {code:other.code});
    assert.equal((await emit(emptyPublisher, 'cameraPublisherConnect', {code:other.code,ticket:ticket(empty)})).ok, false);
    console.log('PASS HOST-CAM: private fifth stream, four personal OBS, consent/privacy, no player slot, authorization/room isolation, reset/stop/reconnect/cleanup, zero game-state publications, gameplay still works.');
  } finally { for (const s of sockets) s.disconnect(); server.stop(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
