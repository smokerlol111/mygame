// Camera metadata/control only. Media travels directly between VDO.Ninja peers.
const crypto = require('node:crypto');
const ORIGIN = 'https://vdo.ninja';
const HOST_CAMERA_ID = 'host';
const random = bytes => crypto.randomBytes(bytes).toString('hex');
function equalSecret(actual, expected) {
  if (typeof actual !== 'string' || typeof expected !== 'string' || actual.length !== expected.length) return false;
  const a = Buffer.from(actual), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function streamURL(entry, publish) {
  const url = new URL('/', ORIGIN);
  url.searchParams.set(publish ? 'push' : 'view', entry.streamId);
  if (publish) {
    url.searchParams.set('audiodevice', '0');
    url.searchParams.set('quality', '720p');
    url.searchParams.set('maxframerate', '30');
  } else {
    for (const key of ['cleanoutput', 'noaudio', 'transparent', 'cover']) url.searchParams.set(key, '');
    url.searchParams.set('scale', '100');
  }
  // VDO.Ninja accepts fragment passwords; they are not sent in HTTP/referrer logs.
  url.hash = new URLSearchParams({ password: entry.password }).toString();
  return url.href;
}

function createCameraService({ io, getRoom, isHost, emitState, enabled = false, authorizePersonal = () => false }) {
  const sessions = new Map(), subscribers = new Map();
  const newEntry = playerId => ({ playerId, streamId: random(20), password: random(24), ticket: random(24),
    configured: false, enabled: false, visible: true, revision: 0, updatedAt: Date.now(), receivers: new Map(), publisher: null });
  const entries = s => [...s.entries.values(), ...(s.hostCamera ? [s.hostCamera] : [])];
  const findEntry = (s, id) => id === HOST_CAMERA_ID ? s?.hostCamera : s?.entries.get(id);
  function session(room) {
    if (!sessions.has(room.code)) sessions.set(room.code, { room, enabled: true, obsToken: random(32), entries: new Map() });
    return sessions.get(room.code);
  }
  function entryFor(s, player) {
    if (!s.entries.has(player.id)) s.entries.set(player.id, newEntry(player.id));
    return s.entries.get(player.id);
  }
  const hostEntry = s => s.hostCamera || (s.hostCamera = newEntry(HOST_CAMERA_ID));
  const playerFor = (socket, room) => room?.players.find(p => p.id === socket.data.playerId && p.socketId === socket.id);
  function allowed(socket, room, sub) {
    if (!room || room.gameType === 'classic' || !sub || sub.code !== room.code) return false;
    if(socket.data.playerObsReadOnly)return sub.role==='playerObs'&&authorizePersonal(socket,room,sub.token);
    if(sub.role==='playerObs')return false;
    if (sub.role === 'host') return socket.data.roomCode === room.code && isHost(socket, room);
    if (sub.role === 'player') {
      const player = playerFor(socket, room);
      return !!player && socket.data.roomCode === room.code && player.id === sub.playerId;
    }
    if (sub.role === 'obs') return socket.data.roomCode === room.code && equalSecret(sub.token, sessions.get(room.code)?.obsToken);
    return false;
  }
  function status(s, entry) {
    if (!s.enabled) return 'disabled';
    if (!entry.configured) return 'unconfigured';
    if (!entry.enabled) return 'off';
    if (!entry.visible) return 'hidden';
    const values = [...entry.receivers.values()];
    for (const value of ['active', 'connecting', 'lost', 'error', 'waiting']) if (values.includes(value)) return value;
    return 'unknown';
  }
  function snapshot(s, sub) {
    const own = sub.role === 'player';
    const data = { code: s.room.code, available: true, enabled: s.enabled, role: sub.role, cameras: [] };
    for (const p of s.room.players) {
      if (own && sub.playerId !== p.id) continue;
      const e = entryFor(s, p);
      data.cameras.push({ playerId: p.id, name: p.name, cameraSlot: p.cameraSlot, connected: !!p.connected,
        configured: e.configured, enabled: e.enabled, visible: e.visible, status: status(s, e), revision: e.revision,
        updatedAt: e.updatedAt, ...(!own && s.enabled && e.enabled ? { viewURL: streamURL(e, false) } : {}) });
    }
    if (!own && s.hostCamera) {
      const e = s.hostCamera;
      data.hostCamera = { playerId: HOST_CAMERA_ID, name: 'Ведучий', configured: e.configured,
        enabled: e.enabled, visible: e.visible, status: status(s, e), revision: e.revision, updatedAt: e.updatedAt,
        ...(s.enabled && e.enabled ? { viewURL: streamURL(e, false) } : {}) };
    }
    if (sub.role === 'host') data.obsPath = `/screen/${encodeURIComponent(s.room.code)}#camera=${s.obsToken}`;
    return data;
  }
  function notify(s) {
    for (const [id, sub] of subscribers) {
      if (sub.code !== s.room.code) continue;
      const socket = io.sockets.sockets.get(id);
      if (socket && allowed(socket, getRoom(sub.code), sub)) socket.emit('cameraState', snapshot(s, sub));
      else {
        if(socket)detachViewer(socket);else subscribers.delete(id);
      }
    }
  }
  function stopPublisher(e, reason) {
    if (e.publisher) {
      const publisher = io.sockets.sockets.get(e.publisher);
      if (publisher?.data.cameraPublisher?.playerId === e.playerId) delete publisher.data.cameraPublisher;
      io.to(e.publisher).emit('cameraPublisherStop', { reason });
    }
    e.publisher = null;
  }
  function changed(room) {
    if (!enabled || !sessions.has(room.code)) return;
    const s = sessions.get(room.code);
    for (const [id, e] of s.entries) if (!room.players.some(p => p.id === id)) {
      stopPublisher(e, 'Гравець вийшов із кімнати.'); s.entries.delete(id);
    }
    notify(s);
  }
  function close(room) {
    const s = sessions.get(room.code);
    if (!s) return;
    for (const e of entries(s)) stopPublisher(e, 'Кімнату завершено.');
    for (const [id, sub] of subscribers) if (sub.code === room.code) {
      io.to(id).emit('cameraState', { code: room.code, available: enabled, enabled: false, cameras: [] });
      subscribers.delete(id);
    }
    sessions.delete(room.code);
  }
  function register(socket) {
    let budget = { at: Date.now(), count: 0 };
    const fail = (cb, message = 'Немає доступу до керування камерами.') => cb({ ok: false, error: message });
    function on(event, handler) {
      socket.on(event, (payload = {}, callback = () => {}) => {
        const cb = typeof callback === 'function' ? callback : () => {};
        if (!enabled) return cb({ ok: true, available: false });
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fail(cb);
        if (Date.now() - budget.at > 10000) budget = { at: Date.now(), count: 0 };
        if (++budget.count > 100) return fail(cb, 'Забагато команд камери. Спробуйте за кілька секунд.');
        handler(payload, cb);
      });
    }
    socket.on('cameraCapabilities', (_, cb = () => {}) => { if (typeof cb === 'function') cb({ ok: true, available: enabled }); });
    on('cameraSubscribe', (p, cb) => {
      const room = getRoom(p.code);
      if (!room || room.gameType === 'classic') return fail(cb);
      const sub = { code: room.code, role: p.role, token: p.token, playerId: socket.data.playerId };
      // Only authenticated HOST can create the camera session; PLAYER may create its own binding.
      if (p.role === 'host' && socket.data.roomCode === room.code && isHost(socket, room)) session(room);
      if (p.role === 'player' && socket.data.roomCode === room.code && playerFor(socket, room)) session(room);
      if(p.role==='playerObs'&&allowed(socket,room,sub))session(room);
      if (!allowed(socket, room, sub)) return fail(cb);
      const previous = subscribers.get(socket.id);
      const previousSession = previous && previous.code !== sub.code && sessions.get(previous.code);
      if (previousSession) entries(previousSession).forEach(e => e.receivers.delete(socket.id));
      subscribers.set(socket.id, sub);
      cb({ ok: true, ...snapshot(session(room), sub) });
    });
    function member(p, cb, hostOnly = false) {
      const room = getRoom(p.code), sub = subscribers.get(socket.id);
      if (!allowed(socket, room, sub) || (hostOnly && sub.role !== 'host')) { fail(cb); return null; }
      return { room, sub, s: session(room) };
    }
    const invite = (s, e) => `/camera#${new URLSearchParams({ room: s.room.code, ticket: e.ticket })}`;
    on('cameraPrepare', (p, cb) => {
      const m = member(p, cb); if (!m) return;
      if (!m.s.enabled || !['host', 'player'].includes(m.sub.role)) return fail(cb);
      const ownHost = p.target === 'host';
      if (ownHost && m.sub.role !== 'host') return fail(cb);
      const player = !ownHost && m.room.players.find(x => x.id === (m.sub.role === 'host' ? p.playerId : m.sub.playerId));
      if (!ownHost && !player) return fail(cb);
      const e = ownHost ? hostEntry(m.s) : entryFor(m.s, player);
      if (p.reconnect === true) { stopPublisher(e, 'Камеру перепідключено.'); e.receivers.clear(); }
      e.configured = true; e.updatedAt = Date.now();
      cb({ ok: true, invitePath: invite(m.s, e) }); notify(m.s);
    });
    on('cameraPublisherConnect', (p, cb) => {
      const room = getRoom(p.code), s = sessions.get(room?.code);
      const e = s && entries(s).find(x => equalSecret(p.ticket, x.ticket));
      if (!s?.enabled || !e || (e.playerId !== HOST_CAMERA_ID && !room.players.some(x => x.id === e.playerId))) return fail(cb);
      const prior = socket.data.cameraPublisher;
      if (prior && (prior.code !== room.code || prior.playerId !== e.playerId)) return fail(cb, 'Одна вкладка може передавати лише одну камеру.');
      if (e.publisher && e.publisher !== socket.id && io.sockets.sockets.has(e.publisher))
        return fail(cb, 'Камера вже відкрита в іншій вкладці. Закрийте її або перепідключіть камеру у HOST чи PLAYER.');
      socket.data.cameraPublisher = { code: room.code, playerId: e.playerId, ticket: e.ticket };
      e.publisher = socket.id; e.enabled = true; e.updatedAt = Date.now();
      cb({ ok: true, pushURL: streamURL(e, true), name: e.playerId === HOST_CAMERA_ID ? 'Ведучий' : room.players.find(x => x.id === e.playerId).name }); notify(s);
    });
    on('cameraStop', (p, cb) => {
      const room = getRoom(p.code), s = sessions.get(room?.code), pub = socket.data.cameraPublisher;
      const player = playerFor(socket, room);
      const ownHost = p.target === 'host' && room && isHost(socket, room) && socket.data.roomCode === room.code;
      if (p.target === 'host' && !ownHost) return fail(cb);
      const e = findEntry(s, ownHost ? HOST_CAMERA_ID : player?.id || (pub && pub.code === room?.code ? pub.playerId : null));
      if (!e || (!ownHost && !player && (e.publisher !== socket.id || !equalSecret(pub?.ticket, e.ticket)))) return fail(cb);
      stopPublisher(e, 'Камеру вимкнено.'); e.enabled = false; e.receivers.clear(); e.updatedAt = Date.now();
      cb({ ok: true }); notify(s);
    });
    on('cameraControl', (p, cb) => {
      const m = member(p, cb, true); if (!m) return;
      const { room, s } = m;
      if (p.action === 'room') {
        if (typeof p.enabled !== 'boolean') return fail(cb);
        s.enabled = p.enabled;
        if (!s.enabled) for (const e of entries(s)) { stopPublisher(e, 'Камери кімнати вимкнено.'); e.enabled = false; e.receivers.clear(); }
      } else {
        const ownHost = p.target === 'host';
        const player = !ownHost && room.players.find(x => x.id === p.playerId);
        if (!ownHost && !player) return fail(cb);
        let e = ownHost ? hostEntry(s) : entryFor(s, player);
        if (p.action === 'visible' && typeof p.visible === 'boolean') e.visible = p.visible;
        else if (p.action === 'reconnect') { e.revision++; e.receivers.clear(); }
        else if (p.action === 'reset') {
          stopPublisher(e, 'Прив’язку камери перевипущено ведучим.');
          if (ownHost) { s.hostCamera = null; e = hostEntry(s); }
          else { s.entries.delete(player.id); e = entryFor(s, player); }
        } else if (!ownHost && p.action === 'slot' && Number.isInteger(p.slot) && p.slot >= 0 && p.slot < 4) {
          const other = room.players.find(x => x.cameraSlot === p.slot);
          if (other) other.cameraSlot = player.cameraSlot;
          player.cameraSlot = p.slot;
          emitState(room); // Only deliberate slot changes affect game metadata/labels.
        } else return fail(cb);
        e.updatedAt = Date.now();
      }
      cb({ ok: true }); notify(s);
    });
    on('cameraReceiverStatus', (p, cb) => {
      const m = member(p, cb); if (!m) return;
      if (!['host', 'obs', 'playerObs'].includes(m.sub.role)) return fail(cb);
      const e = findEntry(m.s, p.playerId);
      if (!m.s.enabled || !e?.enabled || e.revision !== p.revision || !['waiting','connecting','active','lost','error','unknown','detached'].includes(p.status)) return fail(cb);
      if (p.status === 'detached') { if (e.receivers.delete(socket.id)) notify(m.s); return cb({ ok: true }); }
      if (e.receivers.get(socket.id) !== p.status) {
        e.receivers.set(socket.id, p.status); e.updatedAt = Date.now(); notify(m.s);
      }
      cb({ ok: true });
    });
    on('cameraUnsubscribe', (_, cb) => {
      const s=detachViewer(socket);if(s)notify(s);
      cb({ ok: true });
    });
    socket.on('disconnect', () => {
      const sub = subscribers.get(socket.id); subscribers.delete(socket.id);
      for (const s of sessions.values()) {
        let changedStatus = sub?.code === s.room.code;
        for (const e of entries(s)) {
          if (e.receivers.delete(socket.id)) changedStatus = true;
          if (e.publisher === socket.id) { e.publisher = null; changedStatus = true; }
        }
        if (changedStatus) notify(s);
      }
    });
  }
  function detachViewer(socket){
    const sub=subscribers.get(socket.id);if(!sub)return null;subscribers.delete(socket.id);
    const s=sessions.get(sub.code);if(s)entries(s).forEach(e=>e.receivers.delete(socket.id));
    socket.emit('cameraState',{code:sub.code,available:enabled,enabled:false,cameras:[]});return s;
  }
  return { register, changed, close, detachViewer };
}
module.exports = { createCameraService, streamURL };
