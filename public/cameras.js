/* Optional VDO.Ninja control. No media, credentials or UI when the feature is off. */
window.QuizCameras = (() => {
  const ORIGIN = 'https://vdo.ninja';
  const labels = { unconfigured:'Камеру не налаштовано', off:'Камеру вимкнено', waiting:'Очікування відеопотоку',
    connecting:'Підключення', active:'Відео активне', lost:'Відеопотік втрачено', hidden:'Камеру приховано',
    error:'Помилка камери', unknown:'Стан відео невідомий', disabled:'Камери кімнати вимкнено' };
  let controller = null;
  const element = (tag, text, className) => {
    const node = document.createElement(tag); if (text) node.textContent = text; if (className) node.className = className; return node;
  };
  function coverView(raw) {
    try {
      const u = new URL(raw);
      if (u.origin !== ORIGIN || u.pathname !== '/' || !u.searchParams.has('view') || u.searchParams.has('push') || !u.searchParams.has('noaudio')) return null;
      // Also covers invitations issued before this UI update, without a room restart.
      u.searchParams.set('cover', '');
      u.searchParams.set('scale', '100');
      return u.href;
    } catch { return null; }
  }
  function attach({ socket, role, getState, getCode, personalToken = '' }) {
    if (controller) return controller;
    if (window.QuizPreview) return;
    let available = false, privateState = null, gameState = null, subscribed = '', rejected = '', pending = false;
    let panel = null, preview = false, slots = null, hostSlot = null, lastControl = 0;
    let viewerEnabled = !personalToken;
    let capture = null, captureVersion = 0, capturePending = false, captureActive = false;
    let wakeLock = null, wakePending = false, wakeVersion = 0, keepAwake = true;
    const frames = new Map(), rows = new Map();
    const obsToken = personalToken || (role === 'obs' ? new URLSearchParams(location.hash.slice(1)).get('camera') || '' : '');
    const code = () => getCode?.() || gameState?.code || '';
    const ownTarget = () => role === 'host' ? { target:'host' } : {};
    const cameraById = id => id === 'host' ? privateState?.hostCamera : privateState?.cameras.find(c => c.playerId === id);
    function command(event, payload, callback = () => {}) {
      socket.timeout(5000).emit(event, { code: code(), ...payload }, (error, result) => {
        if (error || !result?.ok) { notice(result?.error || 'Камера недоступна. Основна гра працює.'); return callback(null); }
        callback(result);
      });
    }
    function notice(text) { if (panel) panel.querySelector('.cameraNotice').textContent = text; }
    function wakeNotice(text) { if (capture) capture.wakeStatus.textContent = text; }
    function releaseWake() {
      wakeVersion++;
      const lock = wakeLock; wakeLock = null;
      if (lock) Promise.resolve(lock.release()).catch(() => {});
    }
    async function requestWake() {
      if (!captureActive || !keepAwake || document.visibilityState !== 'visible' || wakeLock || wakePending) return;
      if (!window.isSecureContext || !navigator.wakeLock?.request) { wakeNotice('Утримання екрана недоступне. Не блокуйте телефон.'); return; }
      const version = wakeVersion; wakePending = true;
      try {
        const lock = await navigator.wakeLock.request('screen');
        if (version !== wakeVersion || !captureActive || !keepAwake || document.visibilityState !== 'visible') { await lock.release(); return; }
        wakeLock = lock; wakeNotice('Екран залишається ввімкненим.');
        lock.addEventListener('release', () => {
          if (wakeLock === lock) { wakeLock = null; wakeNotice('Утримання екрана припинено браузером. Не блокуйте телефон.'); }
        }, { once: true });
      } catch { wakeNotice('Браузер не дозволив утримання екрана. Не блокуйте телефон.'); }
      finally {
        wakePending = false;
        // A visibility change or a new capture may have invalidated an in-flight request.
        if (version !== wakeVersion && captureActive && keepAwake && document.visibilityState === 'visible') requestWake();
      }
    }
    function captureSize(expanded) {
      if (!capture) return;
      capture.dock.classList.toggle('is-expanded', expanded);
      capture.toggle.textContent = expanded ? 'Повернутися до гри' : 'Налаштувати камеру';
      capture.frame.contentWindow?.postMessage({ type:'quiz-camera-command', action:'compact', value:!expanded }, location.origin);
      window.PlayerLayout?.schedule?.();
    }
    function closeCapture() {
      captureVersion++; capturePending = false; captureActive = false; releaseWake();
      if (capture) {
        capture.frame.contentWindow?.postMessage({ type:'quiz-camera-command', action:'stop' }, location.origin);
        capture.dock.remove(); capture = null;
        window.PlayerLayout?.schedule?.();
      }
    }
    function openCapture(reconnect) {
      if (capture && !reconnect) { captureSize(true); return; }
      if (capturePending) return;
      if (reconnect) closeCapture();
      const version = ++captureVersion, currentCode = code(); capturePending = true;
      command('cameraPrepare', { ...ownTarget(), reconnect }, result => {
        if (version !== captureVersion || currentCode !== code()) return;
        capturePending = false;
        if (!result) return;
        const url = new URL(result.invitePath, location.origin);
        if (url.origin !== location.origin || url.pathname !== '/camera') return;
        url.searchParams.set('embedded', '1');
        const dock = element('section', '', 'cameraCaptureDock'), tools = element('div', '', 'cameraCaptureTools');
        dock.id = 'quizCameraCapture'; dock.setAttribute('aria-label', 'Власна камера');
        const toggle = button('Повернутися до гри', () => captureSize(!dock.classList.contains('is-expanded')));
        const message = element('p', 'Підключіть камеру нижче. Потім поверніться до гри.'), wakeStatus = element('p', '', 'cameraWakeStatus');
        const label = element('label'), check = element('input'); check.type = 'checkbox'; check.checked = keepAwake;
        check.onchange = () => { keepAwake = check.checked; if (keepAwake) requestWake(); else { releaseWake(); wakeNotice('Утримання екрана вимкнено.'); } };
        label.append(check, document.createTextNode(' Не гасити екран під час камери'));
        tools.append(message, toggle, button('Вимкнути камеру', () => { closeCapture(); command('cameraStop', ownTarget()); }), label, wakeStatus);
        const frame = element('iframe', '', 'cameraCaptureFrame'); frame.title = 'Налаштування власної камери'; frame.referrerPolicy = 'no-referrer';
        frame.allow = "camera 'self' https://vdo.ninja; autoplay 'self' https://vdo.ninja; fullscreen";
        frame.src = url.href; dock.append(tools, frame);
        capture = { dock, frame, toggle, message, wakeStatus };
        frame.addEventListener('load', () => { if (capture?.frame === frame) captureSize(dock.classList.contains('is-expanded')); });
        if (role === 'host') {
          dock.classList.add('cameraHostCaptureDock');
          document.querySelector('.wrap').insertBefore(dock, document.getElementById('app'));
        } else document.querySelector('.playerPageHeader').append(dock);
        if (panel) panel.open = false;
        captureSize(true);
      });
    }
    function report(e, status, force = false) {
      if (e.status === status && !force) return;
      e.status = status;
      e.frame.style.visibility = status === 'active' && e.camera.visible ? 'visible' : 'hidden';
      if (!socket.connected || subscribed !== code()) { e.needsReport = true; return; }
      e.needsReport = false;
      command('cameraReceiverStatus', { playerId: e.camera.playerId, revision: e.camera.revision, status });
    }
    function removeFrame(id) {
      const e = frames.get(id); if (!e) return;
      const current = cameraById(id);
      if (socket.connected && subscribed === code() && privateState?.enabled && current?.enabled && current.revision === e.revision)
        command('cameraReceiverStatus', {playerId:id,revision:e.revision,status:'detached'});
      clearTimeout(e.timer); e.frame.remove(); frames.delete(id);
    }
    function clearFrames() { for (const id of [...frames.keys()]) removeFrame(id); }
    function receiver(camera, container) {
      const viewURL = coverView(camera.viewURL);
      if (!privateState?.enabled || !camera.enabled || !viewURL || !container) { removeFrame(camera.playerId); return; }
      let e = frames.get(camera.playerId);
      if (e && (e.url !== viewURL || e.revision !== camera.revision)) { removeFrame(camera.playerId); e = null; }
      if (!e) {
        const frame = element('iframe', '', 'vdoCameraFrame');
        frame.title = `Камера ${camera.name}`;
        frame.allow = 'autoplay; fullscreen';
        frame.referrerPolicy = 'no-referrer';
        frame.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-presentation');
        frame.src = viewURL;
        e = { frame, url: viewURL, revision: camera.revision, camera, status: null, timer: null };
        frames.set(camera.playerId, e);
        frame.addEventListener('error', () => report(e, 'error'));
        container.append(frame); // Never move an existing iframe between DOM parents.
        report(e, 'connecting');
        e.timer = setTimeout(() => { if (e.status === 'connecting') report(e, 'unknown'); }, 20000);
      }
      e.camera = camera;
      if(e.needsReport) report(e,e.status,true);
      e.frame.title = `Камера ${camera.name}`;
      e.frame.style.visibility = e.status === 'active' && camera.visible ? 'visible' : 'hidden';
    }
    function onMessage(event) {
      if (['player','host'].includes(role) && capture && event.origin === location.origin && event.source === capture.frame.contentWindow && event.data?.type === 'quiz-camera-publisher' && event.data.code === code()) {
        captureActive = event.data.active === true;
        if (typeof event.data.message === 'string') capture.message.textContent = event.data.message;
        if (captureActive) requestWake(); else releaseWake();
        if (event.data.phase === 'connected') captureSize(false);
        return;
      }
      if (event.origin !== ORIGIN || !event.data || typeof event.data !== 'object') return;
      const e = [...frames.values()].find(entry => entry.frame.contentWindow === event.source);
      if (!e) return;
      const data = event.data;
      const streamId = new URL(e.url).searchParams.get('view');
      if (data.streamID && data.streamID !== streamId) return;
      // Official IFrame API peer events; an iframe load alone never means active video.
      if (data.action === 'view-connection' && typeof data.value === 'boolean') report(e, data.value ? 'active' : 'lost');
    }
    function copy(text) {
      navigator.clipboard?.writeText(text).then(() => notice('Посилання скопійовано.')).catch(() => showLink(text));
      if (!navigator.clipboard) showLink(text);
    }
    function showLink(url) {
      let input = panel.querySelector('.cameraCopyLink');
      if (!input) { input = element('input'); input.className = 'cameraCopyLink'; input.readOnly = true; panel.append(input); }
      input.value = url; input.focus(); input.select(); notice('Скопіюйте це приватне посилання.');
    }
    const publicLink = relative => window.GameUI?.publicUrl ? GameUI.publicUrl(relative) : new URL(relative, location.origin).href;
    function hostOBSPath() {
      return role === 'host' && available && privateState?.code === code() ? privateState.obsPath || '' : '';
    }
    function button(text, handler) { const b = element('button', text, 'btn secondary'); b.type = 'button'; b.onclick = handler; return b; }
    function mount() {
      if (panel || role === 'obs') return;
      panel = element('details', '', role === 'player' ? 'cameraPanel cameraPlayerPanel' : 'cameraPanel cameraHostPanel');
      panel.id = 'quizCameraControls';
      panel.append(element('summary', role === 'player' ? 'Камера' : 'Керування камерами'));
      const body = element('div', '', 'cameraPanelBody'); panel.append(body);
      body.append(element('p', '', 'cameraNotice'));
      if (role === 'player') {
        body.append(element('p', '', 'cameraOwnStatus'));
        const open = reconnect => {
          const own = privateState?.cameras[0]; if (!own) return;
          const popup = window.open('about:blank', `quiz-camera-${own.playerId}`);
          if (!popup) return notice('Дозвольте відкриття вкладки камери в браузері.');
          command('cameraPrepare', { reconnect }, result => { if (result) popup.location.href = publicLink(result.invitePath); else popup.close(); });
        };
        body.append(button('Підключити камеру', () => openCapture(false)), button('Перепідключити камеру', () => openCapture(true)),
          button('Вимкнути камеру', () => { closeCapture(); command('cameraStop', {}); }), button('Камера в окремій вкладці', () => open(false)));
        body.append(element('p', 'Камеру буде видно в OBS ведучого та гравців, які стрімлять. Камера необов’язкова. На телефоні залишайте PLAYER відкритим. Закриття вкладки із захопленням вимикає камеру. Голос — у Discord.', 'muted'));
        const header = document.querySelector('.playerPageHeader');
        header.insertBefore(panel, document.getElementById('playerObsControls') || header.querySelector('.playerSessionControls'));
      } else {
        body.append(button('Увімкнути / вимкнути камери кімнати', () => command('cameraControl', { action:'room', enabled:!privateState.enabled })),
          button('Копіювати приватне OBS-посилання', () => copy(publicLink(privateState.obsPath))));
        const own = element('section', '', 'cameraHostOwn');
        own.append(element('strong', 'Камера ведучого'), element('p', '', 'cameraHostOwnStatus'));
        own.append(button('Підключити камеру ведучого', () => openCapture(false)),
          button('Перепідключити камеру ведучого', () => openCapture(true)),
          button('Вимкнути камеру ведучого', () => { closeCapture(); command('cameraStop', {target:'host'}); }),
          button('Приховати / показати ведучого', () => command('cameraControl', {target:'host',action:'visible',visible:privateState.hostCamera?.visible === false})),
          button('Копіювати запрошення ведучого', () => command('cameraPrepare', {target:'host'}, r => { if(r)copy(publicLink(r.invitePath)); })),
          button('Перевипустити запрошення ведучого', () => {
            if (confirm('Відключити камеру ведучого й відкликати попереднє приватне запрошення?')) command('cameraControl', {target:'host',action:'reset'});
          }));
        own.append(element('p', 'Камера ведучого з’явиться у вашому OBS і персональних OBS гравців. Голос — у Discord.', 'muted'));
        body.append(own);
        const label = element('label', '', 'cameraPreviewToggle'), checkbox = element('input'); checkbox.type = 'checkbox';
        label.append(checkbox, document.createTextNode(' Попередній перегляд (додаткові відеоз’єднання)'));
        checkbox.onchange = () => { preview = checkbox.checked; updateUI(); }; body.append(label);
        body.append(element('div', '', 'cameraHostRows'));
        document.querySelector('.wrap').insertBefore(panel, document.getElementById('app'));
      }
    }
    function updateUI() {
      if (!privateState || !available) return;
      if (role === 'obs') {
        renderOBS(gameState || getState());
        return;
      }
      mount();
      if (role === 'host') {
        const link = document.getElementById('hostObsLink'), path = hostOBSPath();
        if (link && path) link.textContent = publicLink(path);
        const own = privateState.hostCamera;
        if (capture && (!privateState.enabled || !own?.configured)) closeCapture();
        panel.querySelector('.cameraHostOwnStatus').textContent = labels[own?.status] || labels.unconfigured;
        for (const b of panel.querySelectorAll('.cameraHostOwn button')) b.disabled = !privateState.enabled;
      }
      if (role === 'player') {
        const c = privateState.cameras[0];
        if (capture && (!privateState.enabled || !c?.configured)) closeCapture();
        panel.querySelector('.cameraOwnStatus').textContent = labels[c?.status] || labels.unknown;
        for (const b of panel.querySelectorAll('button')) b.disabled = !privateState.enabled;
        return;
      }
      const liveIds = new Set(privateState.cameras.map(c=>c.playerId));
      for (const [id, row] of rows) if (!liveIds.has(id)) { removeFrame(id); row.remove(); rows.delete(id); }
      for (const c of privateState.cameras) {
        let row = rows.get(c.playerId);
        if (!row) {
          row = element('section', '', 'cameraHostRow'); row.dataset.playerId = c.playerId;
          row.append(element('strong'), element('p', '', 'cameraRowStatus'));
          row.append(button('Копіювати запрошення', () => command('cameraPrepare', {playerId:c.playerId}, r=>{if(r)copy(publicLink(r.invitePath))})));
          row.append(button('Приховати / показати', () => {
            const current = privateState.cameras.find(x=>x.playerId===c.playerId);
            command('cameraControl', {action:'visible',playerId:c.playerId,visible:!current.visible});
          }));
          row.append(button('Перепідключити приймач', () => {
            if (Date.now()-lastControl<1000) return; lastControl=Date.now();
            command('cameraControl', {action:'reconnect',playerId:c.playerId});
          }));
          const select = element('select'); select.setAttribute('aria-label','Місце камери');
          for(let i=0;i<4;i++){const option=element('option',`Слот ${i+1}`);option.value=String(i);select.append(option);}
          select.onchange=()=>command('cameraControl',{action:'slot',playerId:c.playerId,slot:Number(select.value)});row.append(select);
          row.append(button('Перевипустити прив’язку', () => {
            if (confirm('Відключити поточну камеру й перевипустити її приватне запрошення?')) command('cameraControl',{action:'reset',playerId:c.playerId});
          }));
          row.append(element('div','','cameraPreview'));rows.set(c.playerId,row);panel.querySelector('.cameraHostRows').append(row);
        }
        row.querySelector('strong').textContent=`${c.name} · слот ${c.cameraSlot+1}`;
        row.querySelector('.cameraRowStatus').textContent=`Гра: ${c.connected?'онлайн':'офлайн'} · ${labels[c.status]||labels.unknown}`;
        row.querySelector('select').value=String(c.cameraSlot);
        const container=row.querySelector('.cameraPreview');container.hidden=!preview;
        if(preview) receiver(c,container);else removeFrame(c.playerId);
      }
    }
    function clearHostSlot() {
      removeFrame('host'); hostSlot?.remove(); hostSlot = null;
      document.body.classList.remove('hasVdoHostCamera');
    }
    function renderHostOBS() {
      const c = privateState.hostCamera;
      if (!c?.configured) { clearHostSlot(); return; }
      if (!hostSlot) {
        hostSlot = element('article', '', 'obs-host-camera'); hostSlot.id = 'obsHostCamera';
        hostSlot.setAttribute('aria-label', 'Камера ведучого');
        const window = element('div', '', 'camera-window');
        window.append(element('span', 'КАМЕРА ВЕДУЧОГО', 'camera-placeholder'));
        const caption = element('div', '', 'camera-caption');
        caption.append(element('b', 'ВЕДУЧИЙ'), element('span', '', 'host-camera-status'));
        hostSlot.append(window, caption); document.body.append(hostSlot);
        document.body.classList.add('hasVdoHostCamera');
      }
      hostSlot.querySelector('.host-camera-status').textContent = c.status === 'active' ? '' : labels[c.status] || labels.unknown;
      receiver(c, hostSlot.querySelector('.camera-window'));
    }
    // Permanent camera parents survive scores, phases and theme changes.
    function renderOBS(state) {
      if(role!=='obs'||!viewerEnabled||!available||!privateState||!state)return false;
      gameState=state;
      const theme=state.uiTheme==='halloween';
      if(!slots) {
        document.getElementById('obsPlayerCameras')?.remove();document.getElementById('halloweenCameras')?.remove();
        slots=element('section');slots.dataset.vdoStable='true';slots.setAttribute('aria-label','Камери гравців');document.body.append(slots);
      }
      slots.id=theme?'halloweenCameras':'obsPlayerCameras';
      const liveIds=new Set((state.players||[]).map(p=>p.id));
      for(const card of [...slots.children])if(card.dataset.playerId&&!liveIds.has(card.dataset.playerId)){
        removeFrame(card.dataset.playerId);card.remove();
      }
      for(const p of state.players||[]) {
        let card=[...slots.children].find(n=>n.dataset.playerId===p.id);
        if(!card){
          card=element('article');card.dataset.playerId=p.id;
          const window=element('div','','camera-window');window.append(element('span','','camera-placeholder'),element('span','','camera-status'));
          const caption=element('div','','camera-caption');caption.append(element('b'),element('span'));card.append(window,caption);slots.append(card);
        }
        const slot=p.cameraSlot;card.dataset.cameraSlot=String(slot);card.style.order=String(slot);card.style.gridColumn=String(slot+1);card.style.gridRow='1';
        const active=!(state.paused||state.phase==='paused')&&p.id===GameUI.answererId(state);
        card.className=`${theme?'halloween-camera':'obs-player-camera'} ${active?'is-answering':''} ${state.voice?.speakingPlayerIds?.includes(p.id)?'is-speaking':''} ${GameUI.wrongAnswerClass(p,state)}`;
        card.querySelector('.camera-caption b').textContent=p.name;card.querySelector('.camera-caption > span').textContent=GameUI.finalScoreText(p,state);
        card.querySelector('.camera-placeholder').textContent=`КАМЕРА ${slot+1}`;
        card.querySelector('.camera-status').textContent=active?'ВІДПОВІДАЄ':!p.connected?'ГРА: ОФЛАЙН':'';
        const c=privateState.cameras.find(x=>x.playerId===p.id);
        if(c)receiver(c,card.querySelector('.camera-window'));else removeFrame(p.id);
      }
      for(const card of [...slots.children])if(card.dataset.emptySlot)card.remove();
      for(let slot=0;slot<4;slot++)if(!(state.players||[]).some(p=>p.cameraSlot===slot)){
        const card=element('article','',`${theme?'halloween-camera':'obs-player-camera'} is-empty`);card.dataset.emptySlot=String(slot);card.dataset.cameraSlot=String(slot);card.style.gridColumn=String(slot+1);card.style.gridRow='1';
        const window=element('div','','camera-window');window.append(element('span','ВІЛЬНЕ МІСЦЕ','camera-placeholder'));
        const caption=element('div','','camera-caption');caption.append(element('b',`Гравець ${slot+1}`),element('span','—'));card.append(window,caption);slots.append(card);
      }
      renderHostOBS();
      return true;
    }
    function accept(data) {
      if(!viewerEnabled||!data?.available||data.code!==code())return;
      privateState=data;subscribed=data.code;updateUI();
      if(role==='obs'&&gameState)QuizTheme.renderOBS(gameState,document.getElementById('app'));
    }
    function sync(state) {
      if(!state&&!getState()){clear();gameState=null;return;}
      if(state)gameState=state;
      const current=code();
      if(subscribed&&subscribed!==current)clear();
      if(!viewerEnabled||!available||!current||!state||pending||subscribed===current||rejected===current)return;
      if(role==='obs'&&!obsToken)return;
      pending=true;
      command('cameraSubscribe',{role:personalToken?'playerObs':role,token:obsToken},result=>{
        pending=false;if(!viewerEnabled)return;if(result?.available)accept(result);else rejected=current;
      });
    }
    function clear() {
      closeCapture();
      if(subscribed&&socket.connected)socket.emit('cameraUnsubscribe',{},()=>{});
      clearFrames();clearHostSlot();privateState=null;subscribed='';pending=false;panel?.remove();panel=null;rows.clear();slots?.remove();slots=null;
    }
    function onConnect(){subscribed='';rejected='';pending=false;for(const e of frames.values())e.needsReport=true;socket.timeout(5000).emit('cameraCapabilities',{},(error,result)=>{available=!error&&!!result?.available;if(available)sync(getState());else clear();});}
    const onState=s=>{if(s?.code===code()){gameState=s;sync(s);}};
    const onClosed=p=>{if(p.code===code())clear();};
    const onDisconnect=()=>{pending=false;subscribed='';notice('Немає зв’язку із сервером. Камери не перезавантажуються.');};
    socket.on('connect',onConnect);socket.on('disconnect',onDisconnect);socket.on('state',onState);socket.on('cameraState',accept);socket.on('roomClosed',onClosed);
    window.addEventListener('message',onMessage);
    const onVisibility=()=>{if(document.visibilityState==='visible')requestWake();else releaseWake();};
    document.addEventListener('visibilitychange',onVisibility);
    const pagehide=()=>{clear();window.removeEventListener('message',onMessage);document.removeEventListener('visibilitychange',onVisibility);for(const [event,fn]of[['connect',onConnect],['disconnect',onDisconnect],['state',onState],['cameraState',accept],['roomClosed',onClosed]])socket.off(event,fn);};
    window.addEventListener('pagehide',pagehide,{once:true});
    if(socket.connected)onConnect();
    function setViewerEnabled(value){if(viewerEnabled===value)return;viewerEnabled=value;rejected='';if(!value)clear();else sync(getState());}
    controller={sync,renderOBS,setViewerEnabled,hostOBSPath};return controller;
  }
  return { attach, sync: state=>controller?.sync(state), renderOBS: state=>controller?.renderOBS(state)||false, setViewerEnabled:value=>controller?.setViewerEnabled(value), hostOBSPath:()=>controller?.hostOBSPath()||'' };
})();
