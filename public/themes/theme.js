/* Presentation only: theme selection and OBS camera frames never change game state. */
window.QuizTheme = (() => {
  const cameraContent = new WeakMap();
  const questionFits = new WeakMap();
  const fitPanels = new Set();
  let fittedApp = null, fitFrame = 0, forceFit = false, fitResizeObserver = null;
  function fitContent(panel) {
    let content = panel.querySelector(':scope > .obsFitContent');
    if (!content) {
      content = document.createElement('div');
      content.className = 'obsFitContent';
      content.append(...panel.childNodes);
      panel.append(content);
      panel.classList.add('obsFitViewport');
    }
    return content;
  }
  function observeFitPanel(panel) {
    fitResizeObserver?.observe(panel);
    fitPanels.add(panel);
  }
  function standardQuestionLayout(layout) {
    const question = layout.querySelector('.obsSegmentQuestion');
    const media = layout.querySelector('.obsSegmentMedia');
    if (!question || !media) return;
    let group = layout.querySelector('.obsQuestionContent');
    if (!group) {
      group = document.createElement('div');
      group.className = 'obsQuestionContent';
      question.before(group);
      group.append(question, media);
    }
    let probe = group.querySelector('.obsLayoutMeasure');
    if (!probe) {
      probe = document.createElement('div');
      probe.className = 'obsLayoutMeasure';
      probe.setAttribute('aria-hidden', 'true');
      group.append(probe);
    }
    const length = name => {
      probe.style.height = `var(${name})`;
      return probe.getBoundingClientRect().height;
    };
    const available = group.clientHeight;
    const gap = parseFloat(getComputedStyle(group).rowGap) || 0;
    const textMax = length('--obs-text-max-height');
    const textEmpty = length('--obs-text-empty-height');
    const mediaMax = length('--obs-media-max-height');
    const mediaEmpty = length('--obs-media-empty-height');
    // A text-only question gets a larger type size while keeping a compact card.
    // Set this before measuring, including when media disappears on the next question.
    const hasMedia = !!media.querySelector('img,video,audio,.emojiQuestion');
    layout.classList.toggle('obsTextOnly', !hasMedia);
    const content = fitContent(question);
    const style = getComputedStyle(question);
    const horizontal = (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0);
    const vertical = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0)
      + (parseFloat(style.borderTopWidth) || 0) + (parseFloat(style.borderBottomWidth) || 0);
    content.style.width = `${Math.max(0, question.clientWidth - horizontal)}px`;
    const text = question.querySelector('.question');
    const hasText = !!(text ? text.textContent.trim() : content.textContent.trim());
    // Measure at full font size first. fitOBSPanel shrinks only after the cap is reached.
    const textHeight = Math.max(0, Math.min(hasText ? content.scrollHeight + vertical : textEmpty,
      textMax, available - gap - Math.min(mediaEmpty, Math.max(0, available - gap))));
    question.style.height = `${textHeight}px`;

    let mediaContent = media.querySelector(':scope > .obsMediaContent');
    if (!mediaContent) {
      mediaContent = document.createElement('div');
      mediaContent.className = 'obsMediaContent';
      mediaContent.append(...media.childNodes);
      media.append(mediaContent);
    }
    mediaContent.style.width = `${media.clientWidth}px`;
    // Native video dimensions may arrive after the initial layout. Fit the
    // actual frame directly, rather than measuring a clipped flex descendant.
    const video = mediaContent.querySelector('video');
    const videoFrame = video?.closest('.media-question') || video?.parentElement;
    const frameStyle = videoFrame ? getComputedStyle(videoFrame) : null;
    const insets = axis => frameStyle ? (axis === 'width'
      ? ['paddingLeft','paddingRight','borderLeftWidth','borderRightWidth']
      : ['paddingTop','paddingBottom','borderTopWidth','borderBottomWidth'])
      .reduce((sum,key)=>sum+(parseFloat(frameStyle[key])||0),0) : 0;
    const ratio = video?.videoWidth && video.videoHeight ? video.videoWidth / video.videoHeight : 16 / 9;
    const naturalHeight = video ? Math.max(0,media.clientWidth-insets('width')) / ratio + insets('height') : mediaContent.scrollHeight;
    const mediaHeight = Math.max(0, Math.min(hasMedia ? naturalHeight : mediaEmpty,
      mediaMax, available - gap - textHeight));
    media.style.height = `${mediaHeight}px`;
    // Scale the original media block uniformly: portrait and landscape keep their proportions.
    const fitsMedia = scale => {
      mediaContent.style.width = `${media.clientWidth / scale}px`;
      return mediaContent.scrollHeight * scale <= mediaHeight + .5 && mediaContent.scrollWidth * scale <= media.clientWidth + .5;
    };
    let scale = 1;
    if (video) {
      const frameHeight = Math.max(0, mediaHeight - insets('height') - 1);
      const frameWidth = Math.min(Math.max(0,media.clientWidth-insets('width')), frameHeight * ratio);
      video.style.setProperty('--obs-video-fit-width', `${frameWidth}px`);
      video.style.setProperty('--obs-video-fit-height', `${frameHeight}px`);
    } else if (naturalHeight && !fitsMedia(1)) {
      let low=0, high=1;
      for(let i=0;i<14;i++){const mid=(low+high)/2;if(fitsMedia(mid))low=mid;else high=mid;}
      scale=Math.max(low,1/16384);fitsMedia(scale);
    }
    mediaContent.style.transform = `scale(${scale})`;
    mediaContent.style.left = '0px';
    mediaContent.style.top = `${Math.max(0, (mediaHeight - mediaContent.scrollHeight * scale) / 2)}px`;
    observeFitPanel(group);
    observeFitPanel(media);
  }
  function removeStandardQuestionLayout(app) {
    app?.querySelector('.obsGameLayout')?.classList.remove('obsTextOnly');
    for (const group of app?.querySelectorAll('.obsQuestionContent') || []) {
      group.querySelector('.obsLayoutMeasure')?.remove();
      for (const panel of group.children) panel.style.removeProperty('height');
      const media = group.querySelector('.obsMediaContent');
      if (media) media.replaceWith(...media.childNodes);
      group.replaceWith(...group.childNodes);
    }
  }
  function fitOBSPanel(panel, force = false) {
    const style = getComputedStyle(panel);
    const left = parseFloat(style.paddingLeft) || 0, top = parseFloat(style.paddingTop) || 0;
    const width = panel.clientWidth - left - (parseFloat(style.paddingRight) || 0);
    const height = panel.clientHeight - top - (parseFloat(style.paddingBottom) || 0);
    if (width <= 0 || height <= 0) return;
    const content = fitContent(panel);
    const key = JSON.stringify([width, height, content.innerHTML]);
    if (!force && questionFits.get(content) === key) return;
    // Reflow at a wider logical width as we reduce the whole content block.
    // This fits headings, timers, status rows and long words as well as question text.
    const fits = scale => {
      content.style.width = `${width / scale}px`;
      return content.scrollHeight * scale <= height - 1 && content.scrollWidth * scale <= width + 0.5;
    };
    let scale = 1;
    if (!fits(1)) {
      let low = 0, high = 1;
      for (let i = 0; i < 14; i++) {
        const mid = (low + high) / 2;
        if (fits(mid)) low = mid;
        else high = mid;
      }
      scale = Math.max(low, 1 / 16384);
      fits(scale);
    }
    content.style.transform = `scale(${scale})`;
    content.style.left = `${left}px`;
    content.style.top = `${top + Math.max(0, (height - content.scrollHeight * scale) / 2)}px`;
    questionFits.set(content, key);
  }
  function fitOBS(app, force = false) {
    if (!app) return;
    if (app.classList.contains('obsPaused')) return;
    const layout = app.querySelector('.obsGameLayout');
    // Timer/numeric screens use a fitted wrapper; board/layout screens own their geometry.
    const rootContent = app.querySelector(':scope > .obsFitContent');
    if (rootContent && (layout || rootContent.querySelector(':scope > .grid'))) {
      rootContent.replaceWith(...rootContent.childNodes);
      app.classList.remove('obsFitViewport');
    }
    for (const panel of fitPanels) if (!app.contains(panel)) {
      fitResizeObserver?.unobserve(panel);
      fitPanels.delete(panel);
    }
    if (layout) {
      if (document.body.dataset.uiTheme !== 'halloween') standardQuestionLayout(layout);
      for (const panel of layout.querySelectorAll('.obsSegmentQuestion,.obsSegmentAnswer:not(.is-empty)')) {
        observeFitPanel(panel);
        fitOBSPanel(panel, force || document.body.dataset.uiTheme !== 'halloween');
      }
    } else if (!app.querySelector('.grid')) fitOBSPanel(app, force);
  }
  function observeOBSFit(app) {
    if (fittedApp === app) return;
    fittedApp = app;
    const schedule = (force = false) => {
      forceFit ||= force;
      if (fitFrame) return;
      fitFrame = requestAnimationFrame(() => {
        fitFrame = 0;
        const force = forceFit;
        forceFit = false;
        fitOBS(app, force);
      });
    };
    if (typeof ResizeObserver !== 'undefined') {
      fitResizeObserver = new ResizeObserver(() => schedule());
      fitResizeObserver.observe(app);
    }
    // Timer/status text can change without a full render. Ignore fitting's own style writes.
    new MutationObserver(() => schedule()).observe(app, {subtree:true, childList:true, characterData:true});
    const parameters = new MutationObserver(() => schedule(true));
    parameters.observe(document.body, {attributes:true, attributeFilter:['style']});
    parameters.observe(document.documentElement, {attributes:true, attributeFilter:['style']});
    app.addEventListener('load', () => schedule(true), true);
    app.addEventListener('loadedmetadata', () => schedule(true), true);
    app.addEventListener('resize', event => { if(event.target instanceof HTMLVideoElement) schedule(true); }, true);
    window.addEventListener('resize', () => schedule(true));
    document.fonts?.ready.then(() => schedule(true));
    document.fonts?.addEventListener('loadingdone', () => schedule(true));
  }
  function setText(element, value) {
    if (element.textContent !== value) element.textContent = value;
  }
  function setAttribute(element, name, value) {
    if (element.getAttribute(name) !== value) element.setAttribute(name, value);
  }
  function apply(state) {
    const theme = state?.uiTheme === "halloween" ? "halloween" : "";
    if (theme) {
      if (document.body.dataset.uiTheme !== theme) document.body.dataset.uiTheme = theme;
      if (document.body.dataset.uiPhase !== (state.phase || "")) document.body.dataset.uiPhase = state.phase || "";
    } else {
      delete document.body.dataset.uiTheme;
      delete document.body.dataset.uiPhase;
      document.getElementById("halloweenIdentity")?.remove();
    }
    const view = document.body.dataset.uiView;
    const toggle = view === "host" ? document.getElementById("toggleTheme") : null;
    if (toggle) {
      setText(toggle, theme ? "🌙 Стандартна тема" : "🎃 Halloween");
      setAttribute(toggle, "aria-pressed", String(!!theme));
      setAttribute(toggle, "aria-label", theme ? "Увімкнути стандартну тему для кімнати" : "Увімкнути Halloween для кімнати");
    }
    if (theme && view === "host") {
      let identity = document.getElementById("halloweenIdentity");
      if (!identity) {
        identity = document.createElement("div");
        identity.id = "halloweenIdentity";
        identity.className = "halloween-identity";
        identity.innerHTML = `<img src="/themes/halloween/assets/pumpkin-candles.png" alt="" /><div class="halloween-identity-title"><span>SMOKERLOL QUIZ · ПУЛЬТ ВЕДУЧОГО</span><strong>HALLOWEEN</strong></div><span class="halloween-stage"></span>`;
        const target = document.querySelector(".wrap > .top > div");
        target?.prepend(identity);
      }
      const stage = state.phase === "paused" ? "ПАУЗА"
        : state.phase === "lobby" ? "ЛОБІ"
        : state.phase?.startsWith("final_") ? "ФІНАЛ"
        : `РАУНД ${Number(state.round || 0) + 1}`;
      // Update just the label: even round changes keep the same decorative image.
      if (identity.dataset.stage !== stage) {
        setText(identity.querySelector('.halloween-stage'), stage);
        identity.dataset.stage = stage;
      }
    }
    return theme;
  }

  function renderStandardCameras(state) {
    let cameras = document.getElementById('obsPlayerCameras');
    if (!cameras) {
      cameras = document.createElement('section');
      cameras.id = 'obsPlayerCameras';
      cameras.setAttribute('aria-label', 'Камери гравців');
      // Keep each window mounted across scores, turns, disconnects and phases.
      cameras.innerHTML = Array.from({length:4}, (_, slot) => `<article class="obs-player-camera" data-camera-slot="${slot}"><div class="camera-window"><span class="camera-placeholder"></span><span class="camera-status"></span></div><div class="camera-caption"><b></b><span></span></div></article>`).join('');
      document.body.append(cameras);
    }
    const answerer = state?.paused || state?.phase === 'paused' ? null : GameUI.answererId(state);
    const speaking = new Set(state?.voice?.speakingPlayerIds || []);
    for (const card of cameras.children) {
      const slot = Number(card.dataset.cameraSlot);
      const player = state?.players?.find(p => p.cameraSlot === slot);
      const active = !!player && player.id === answerer;
      const wrong = player ? GameUI.wrongAnswerClass(player, state) : '';
      setAttribute(card, 'class', `obs-player-camera ${active ? 'is-answering' : ''} ${player && speaking.has(player.id) ? 'is-speaking' : ''} ${wrong} ${player ? '' : 'is-empty'}`);
      if (player) setAttribute(card, 'data-player-id', player.id);
      else card.removeAttribute('data-player-id');
      setText(card.querySelector('.camera-placeholder'), player ? `КАМЕРА ${slot + 1}` : 'ВІЛЬНЕ МІСЦЕ');
      setText(card.querySelector('.camera-status'), active ? 'ВІДПОВІДАЄ' : player && !player.connected ? 'НЕ В МЕРЕЖІ' : '');
      setText(card.querySelector('.camera-caption b'), player ? player.name : `Гравець ${slot + 1}`);
      setText(card.querySelector('.camera-caption > span'), player ? GameUI.finalScoreText(player,state) : '—');
    }
  }
  function renderOBS(state, app) {
    const theme = apply(state);
    const persistentCameras = window.QuizCameras?.renderOBS(state) || false;
    if (!theme) {
      document.getElementById("halloweenHeader")?.remove();
      document.getElementById("halloweenCameras")?.remove();
      document.getElementById("halloweenBroadcast")?.remove();
      if (!persistentCameras) renderStandardCameras(state);
      window.PlayerOBS?.render(state);
      observeOBSFit(app);
      fitOBS(app);
      return;
    }
    document.getElementById('obsPlayerCameras')?.remove();
    removeStandardQuestionLayout(app);
    const esc = GameUI.esc;
    let header = document.getElementById("halloweenHeader");
    if (!header) {
      header = document.createElement("header");
      header.id = "halloweenHeader";
      header.innerHTML = `<div class="halloween-brand"><img class="halloween-emblem" src="/themes/halloween/assets/pumpkin-candles.png" alt="" /><div><div class="halloween-wordmark"><b>SMOKERLOL QUIZ</b><strong>HALLOWEEN</strong></div><small></small></div></div><div class="halloween-room"> <span></span></div>`;
      document.body.append(header);
    }
    const cur = state.current;
    const category = cur ? state.board?.[cur.ci]?.name || "" : "";
    const subtitle = category
      ? `${category}${cur.value ? ` · ${cur.value} БАЛІВ` : ""}`
      : "HALLOWEEN";
    setText(header.querySelector('small'), subtitle === "HALLOWEEN" ? "НІЧ СТРАШНО ЦІКАВИХ ПИТАНЬ" : subtitle);
    const roomLabel = header.querySelector('.halloween-room');
    const roundLabel = state.paused || state.phase === "paused" ? "ПАУЗА" : `РАУНД ${Number(state.round || 0) + 1}`;
    if (roomLabel.firstChild.nodeValue !== roundLabel) roomLabel.firstChild.nodeValue = roundLabel;
    setText(roomLabel.querySelector('span'), String(state.code || ""));

    // OBS sources sit over these fixed windows. Mount once so state updates cannot
    // replace their contents or move the host camera, chat or donation widget.
    if (!document.getElementById("halloweenBroadcast")) {
      const broadcast = document.createElement("aside");
      broadcast.id = "halloweenBroadcast";
      broadcast.setAttribute("aria-label", "Камера ведучого, чат і донати");
      broadcast.innerHTML = `
        <section class="halloween-broadcast-slot halloween-host-camera" data-obs-slot="host-camera">
          <h2>КАМЕРА ВЕДУЧОГО</h2>
          <div class="broadcast-window"><span>ТВОЯ КАМЕРА</span></div>
        </section>
        <section class="halloween-broadcast-slot" data-obs-slot="chat">
          <h2>ЧАТ</h2>
          <div class="broadcast-window"><span>ЧАТ ТРАНСЛЯЦІЇ</span></div>
        </section>
        <section class="halloween-broadcast-slot" data-obs-slot="donations">
          <h2>ДОНАТИ</h2>
          <div class="broadcast-window"><span>ДОНАТИ ТА ПІДТРИМКА</span></div>
        </section>`;
      document.body.append(broadcast);
    }

    if (!persistentCameras) {
    let cameras = document.getElementById("halloweenCameras");
    if (!cameras) {
      cameras = document.createElement("section");
      cameras.id = "halloweenCameras";
      cameras.setAttribute("aria-label", "Камери гравців");
      document.body.append(cameras);
    }
    // Slots are assigned by the server on join, independently of turn/score order.
    const players = state.players || [];
    const answerer = state.paused || state.phase === "paused" ? null : GameUI.answererId(state);
    const speaking = new Set(state.voice?.speakingPlayerIds || []);
    const cameraHTML = Array.from({ length: 4 }, (_, slot) => {
      const p = players.find(player => player.cameraSlot === slot);
      const active = !!p && p.id === answerer;
      const wrong = p ? GameUI.wrongAnswerClass(p, state) : "";
      return `<article class="halloween-camera ${active ? "is-answering" : ""} ${p && speaking.has(p.id) ? "is-speaking" : ""} ${wrong} ${p ? "" : "is-empty"}" data-camera-slot="${slot}"${p ? ` data-player-id="${esc(p.id)}"` : ""}>
        <div class="camera-window"><span class="camera-placeholder">${p ? `КАМЕРА ${slot + 1}` : "ВІЛЬНЕ МІСЦЕ"}</span><span class="camera-status">${active ? "ВІДПОВІДАЄ" : p && !p.connected ? "НЕ В МЕРЕЖІ" : ""}</span></div>
        <div class="camera-caption"><b>${p ? esc(p.name) : `Гравець ${slot + 1}`}</b><span>${p ? esc(GameUI.finalScoreText(p,state)) : "—"}</span></div>
      </article>`;
    }).join("");
    if (cameraContent.get(cameras) !== cameraHTML) {
      cameras.innerHTML = cameraHTML;
      cameraContent.set(cameras, cameraHTML);
    }
    }

    const layout = app.querySelector(".obsGameLayout");
    if (layout) {
      const media = layout.querySelector(".obsSegmentMedia");
      const hasMedia = !!media?.querySelector("img, video, audio, .emojiQuestion");
      if (layout.classList.contains("halloween-has-media") !== hasMedia) layout.classList.toggle("halloween-has-media", hasMedia);
      const hasVisual = !!media?.querySelector("img, video");
      if (layout.classList.contains("halloween-has-visual") !== hasVisual) layout.classList.toggle("halloween-has-visual", hasVisual);
    }
    observeOBSFit(app);
    fitOBS(app);
    window.PlayerOBS?.render(state);
  }
  function bind(socket, getState, afterChange = () => {}) {
    socket.on("uiThemeChanged", update => {
      const state = getState();
      if (!state || update?.code !== state.code || update.uiTheme !== null && update.uiTheme !== "halloween") return;
      if ((state.uiTheme === 'halloween' ? 'halloween' : null) === update.uiTheme) return;
      state.uiTheme = update.uiTheme;
      apply(state);
      if (document.body.dataset.uiView === "obs") renderOBS(state, document.getElementById("app"));
      afterChange();
    });
  }
  return { apply, renderOBS, bind };
})();
