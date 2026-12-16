/* OBS-only DOM updates: keep unchanged media attached and render passive audio. */
window.ObsMedia = (() => {
  const attributes = new WeakMap(), contexts = new WeakMap(), boundAudio = new WeakSet(), renders = new WeakMap();
  const mediaNodes = node => node.nodeType === 1
    ? [...(node.matches('audio,video') ? [node] : []), ...node.querySelectorAll('audio,video')] : [];
  function dispose(node) {
    for (const media of mediaNodes(node)) {
      if (!media.paused) media.pause();
      media.removeAttribute('src'); media.load();
    }
  }
  function remember(node, context) {
    if (node.nodeType !== 1) return;
    attributes.set(node, new Map([...node.attributes].map(a => [a.name, a.value])));
    if (node.matches('audio,video')) contexts.set(node, context);
    for (const child of node.children) remember(child, context);
  }
  function copyAttributes(target, source) {
    const previous = attributes.get(target) || new Map(), next = new Map([...source.attributes].map(a => [a.name, a.value]));
    for (const [key] of previous) if (!next.has(key)) target.removeAttribute(key);
    // Fitting and media guards own additional styles/classes/data attributes.
    // Leave them untouched when the template's value has not changed.
    for (const [key, value] of next) if (previous.get(key) !== value && target.getAttribute(key) !== value) {
      if (key === 'class') {
        const owned = new Set((previous.get(key) || '').split(/\s+/));
        const runtime = [...target.classList].filter(name => !owned.has(name));
        target.setAttribute(key, [...new Set([...value.split(/\s+/).filter(Boolean), ...runtime])].join(' '));
      } else target.setAttribute(key, value);
    }
    attributes.set(target, next);
  }
  function compatible(target, source, context) {
    if (!target || target.nodeType !== source.nodeType || target.nodeName !== source.nodeName) return false;
    if (source.nodeType !== 1) return true;
    if (source.matches('img,audio,video') && target.getAttribute('src') !== source.getAttribute('src')) return false;
    if (source.matches('audio,video') && contexts.get(target) !== context) return false;
    return (target.getAttribute('class') || '').split(/\s/)[0] === (source.getAttribute('class') || '').split(/\s/)[0];
  }
  function patchChildren(target, source, context) {
    const old = [...target.childNodes], fresh = [...source.childNodes];
    for (let i = 0; i < Math.max(old.length, fresh.length); i++) {
      const existing = old[i], wanted = fresh[i];
      if (!wanted) { dispose(existing); existing.remove(); continue; }
      if (!compatible(existing, wanted, context)) {
        const replacement = wanted.cloneNode(true); remember(replacement, context);
        if (existing) { dispose(existing); existing.replaceWith(replacement); } else target.append(replacement);
      } else if (wanted.nodeType === 3) {
        if (existing.nodeValue !== wanted.nodeValue) existing.nodeValue = wanted.nodeValue;
      } else if (wanted.nodeType === 1) {
        copyAttributes(existing, wanted); patchChildren(existing, wanted, context);
      }
    }
  }
  const container = (node, selector) => node.querySelector(':scope > ' + selector) || node;
  function render(root, html, context = '') {
    root.classList.remove('obsPaused'); root.querySelector(':scope > .obsPauseOverlay')?.remove();
    const previous = renders.get(root);
    if (previous?.html === html && previous.context === context) { refreshAudio(root); return; }
    const template = document.createElement('template'); template.innerHTML = html;
    const desired = [...template.content.children].find(node => node.classList.contains('obsGameLayout'));
    if (desired || [...template.content.children].some(node => node.matches('.grid'))) {
      const wrapper = root.querySelector(':scope > .obsFitContent');
      if (wrapper) { wrapper.replaceWith(...wrapper.childNodes); root.classList.remove('obsFitViewport'); }
    }
    const layout = root.querySelector(':scope > .obsGameLayout');
    if (layout && desired) {
      copyAttributes(layout, desired);
      for (const cls of ['obsSegmentQuestion', 'obsSegmentMedia', 'obsSegmentAnswer', 'obsSegmentPlayers']) {
        const existing = layout.querySelector('.' + cls), wanted = desired.querySelector('.' + cls);
        if (!existing || !wanted) continue;
        copyAttributes(existing, wanted);
        patchChildren(container(existing, cls === 'obsSegmentMedia' ? '.obsMediaContent' : '.obsFitContent'), wanted, context);
      }
    } else patchChildren(container(root, '.obsFitContent'), template.content, context);
    renders.set(root, { html, context }); refreshAudio(root);
  }
  function pause(root, html) {
    root.classList.add('obsPaused');
    if (!root.querySelector(':scope > .obsPauseOverlay')) {
      const overlay = document.createElement('div'); overlay.className = 'obsPauseOverlay'; overlay.innerHTML = html; root.append(overlay);
    }
    // A technical pause changes the view; playback remains controlled by HOST.
    // Keep the underlying question/media in place for resume without reloading.
  }
  const text = (node, value) => { if (node && node.textContent !== value) node.textContent = value; };
  const time = value => Number.isFinite(value) && value >= 0
    ? Math.floor(value / 60) + ':' + String(Math.floor(value % 60)).padStart(2, '0') : '--:--';
  function updateAudio(audio) {
    const track = audio.closest('.media-question')?.querySelector('.obsAudioTrack'); if (!track) return;
    const clip = Number(audio.dataset.clipSeconds || 0);
    const duration = clip > 0 ? Math.min(clip, Number.isFinite(audio.duration) ? audio.duration : clip) : audio.duration;
    const elapsed = Math.max(0, audio.currentTime || 0);
    const progress = Number.isFinite(duration) && duration > 0 ? Math.min(100, elapsed / duration * 100) : 0;
    text(track.querySelector('.obsAudioTime'), time(elapsed) + ' / ' + time(duration));
    text(track.querySelector('.obsAudioStatus'), audio.error ? 'Помилка аудіо' : audio.ended ? 'Завершено' : !audio.paused ? audio.muted || audio.volume === 0 ? 'Без звуку' : 'Звучить' : audio.readyState ? 'Пауза' : 'Завантаження…');
    const bar = track.querySelector('[role="progressbar"]');
    bar.setAttribute('aria-valuenow', String(Math.round(progress)));
    bar.setAttribute('aria-valuetext', time(elapsed) + ' із ' + time(duration));
    const fill = track.querySelector('.obsAudioFill'), width = progress.toFixed(2) + '%';
    if (fill.style.width !== width) fill.style.width = width;
  }
  function refreshAudio(root) {
    for (const audio of root.querySelectorAll('audio.quizAudio')) {
      if (!boundAudio.has(audio)) {
        boundAudio.add(audio);
        for (const event of ['loadedmetadata', 'durationchange', 'timeupdate', 'play', 'pause', 'ended', 'emptied', 'error', 'volumechange']) audio.addEventListener(event, () => updateAudio(audio));
        if (audio.networkState === HTMLMediaElement.NETWORK_EMPTY) audio.load();
      }
      updateAudio(audio);
    }
  }
  return { render, pause, refreshAudio };
})();
