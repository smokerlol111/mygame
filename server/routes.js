const express = require("express");
const fs = require('node:fs');
const path = require("path");
const QRCode = require("qrcode");
const { createPublicBaseUrl } = require("./public-url");
const { pendingFinalRoomCodes } = require('./modes/board/final-visibility');

function registerHttpRoutes(app, { rootDir, gamesIndex, games, hostKeyOk, rooms, storage, playerObsEnabled=false, hostConfigured=true }) {
  const publicBaseUrl = createPublicBaseUrl(rootDir);
  function authenticatedHostRoom(req) {
    const code=req.get('X-Quiz-Room'),token=req.get('X-Quiz-Host-Token');
    const room=typeof code==='string'?rooms.get(code.toUpperCase()):null;
    return room?.hostToken && typeof token==='string' && token===room.hostToken ? room : null;
  }
  function configuredHostKey(req) {
    const key=req.get('X-Quiz-Host-Key') || req.query.key;
    return !!hostConfigured && typeof key==='string' && !!key && hostKeyOk(key);
  }
  function sendUI(req,res,file,playerUI=false) {
    if(!playerObsEnabled||(!playerUI&&req.query.mode!=='player'))return res.sendFile(path.join(rootDir,'public',file));
    res.set('Referrer-Policy','no-referrer');
    const html=fs.readFileSync(path.join(rootDir,'public',file),'utf8').replace('<!-- PLAYER_OBS_ASSETS -->','<link rel="stylesheet" href="/player-obs.css"><script src="/player-obs.js"></script>');
    res.type('html').send(html);
  }
  // Only the explicitly opened publisher tab delegates camera capture to VDO.Ninja.
  // The rest of the quiz keeps its existing browser policies.
  app.use((req, res, next) => {
    if (req.path === '/camera' || req.path === '/camera-publish.html') {
      res.set('Referrer-Policy', 'no-referrer');
      res.set('Permissions-Policy', 'camera=(self "https://vdo.ninja"), microphone=()');
      res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; frame-src https://vdo.ninja; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'self'");
    }
    next();
  });

  // Always serve the current deployed UI. This prevents Safari/iPhone from
  // keeping an older play/host/screen page after a new Render deployment.
  app.use((req, res, next) => {
    if (!req.path.startsWith("/socket.io/")) {
      res.set("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.set("Pragma", "no-cache");
      res.set("Expires", "0");
      res.set("Surrogate-Control", "no-store");
    }
    next();
  });

  // Revalidate media by ETag/mtime: changed questions stay fresh, unchanged media
  // use 304 responses instead of another full transfer to every OBS instance.
  app.use('/media',express.static(path.join(rootDir,'public','media'),{etag:true,lastModified:true,maxAge:0,setHeaders(res){
    res.set('Cache-Control','public, max-age=0, must-revalidate');res.removeHeader('Pragma');res.removeHeader('Expires');res.removeHeader('Surrogate-Control');
  }}));
  app.use(
    express.static(path.join(rootDir, "public"), {
      etag: false,
      lastModified: false,
      maxAge: 0,
    }),
  );
  app.get("/", (_, res) => res.sendFile(path.join(rootDir, "public", "index.html")));
  app.get("/host", (_, res) => res.sendFile(path.join(rootDir, "public", "host.html")));
  app.get("/play", (req, res) => sendUI(req,res,'play.html',true));
  app.get('/camera', (_, res) => {
    res.sendFile(path.join(rootDir, 'public/camera-publish.html'));
  });
  app.get('/classic/:role(host|play|screen)', (req, res) => res.sendFile(path.join(rootDir, 'public/classic', req.params.role + '.html')));
  app.get('/classic/screen/:code', (_, res) => res.sendFile(path.join(rootDir, 'public/classic/screen.html')));
  app.get("/audience", (_, res) => res.sendFile(path.join(rootDir, "public", "audience.html")));
  app.get("/audience/:code", (_, res) => res.sendFile(path.join(rootDir, "public", "audience.html")));
  app.get("/public-config.js", (req, res) => {
    const base = JSON.stringify(publicBaseUrl(req)).replace(/</g, "\\u003c");
    res.type("application/javascript").send(`window.PUBLIC_GAME_URL = ${base};`);
  });
  app.get("/audience-qr/:code", async (req, res) => {
    try {
      const c = String(req.params.code || "").toUpperCase();
      const base = publicBaseUrl(req);
      const svg = await QRCode.toString(`${base}/audience/${encodeURIComponent(c)}`, {
        type: "svg",
        margin: 1,
        width: 360,
        errorCorrectionLevel: "M",
      });
      res.type("image/svg+xml").send(svg);
    } catch (e) {
      res.status(500).send("QR error");
    }
  });

  app.get("/games", (_, res) => res.json(gamesIndex.filter(g => g.enabled !== false).map(({ file, ...g }) => g)));
  app.get("/games/:id.json", (req, res) => {
    const meta = gamesIndex.find(g => g.id === req.params.id && g.enabled !== false);
    if (!meta && !games.get(req.params.id)?.generatedBoard) return res.status(404).json({ error: "Гру не знайдено." });
    // Special-cell positions are HOST-only secrets; never publish them in game JSON.
    const game = games.get(req.params.id);
    if (!game) return res.status(404).json({ error: "Гру не знайдено." });
    const { specialSetup, specialPools, ...publicGame } = game;
    const roomHost=authenticatedHostRoom(req)?.gameId===req.params.id;
    if (roomHost || configuredHostKey(req)) return res.json(publicGame);
    // Without the key: only what the OBS board needs (category names, values). No questions or answers.
    res.json({ id: game.id, rounds: (game.rounds || []).map(r => ({ categories: (r.categories || []).map(c => ({ name: c.name, questions: (c.questions || []).map(q => ({ value: q.value })) })) })) });
  });
  app.get("/screen", (req, res) => sendUI(req,res,'screen.html'));
  app.get("/screen/:code", (req, res) => rooms.get(req.params.code.toUpperCase())?.gameType === 'classic'
    ? res.redirect('/classic/screen/' + encodeURIComponent(req.params.code.toUpperCase()))
    : sendUI(req,res,'screen.html'));
  app.get("/health", (_, res) => res.json({ ok: true, version: "3.1.0-dev", rooms: rooms.size }));
  app.get('/api/capabilities', (_, res) => res.json({ ok:true, classicRandomPool:true, randomBoard:true,playerObs:playerObsEnabled }));
  app.get("/seasons", (_, res) => res.sendFile(path.join(rootDir, "public", "seasons.html")));
  app.get("/api/seasons", async (req, res) => {
    try {
      const options=configuredHostKey(req)||authenticatedHostRoom(req)?{}:{ excludeRoomCodes:()=>pendingFinalRoomCodes(rooms) };
      res.json(await storage.publicData(options));
    } catch (e) {
      console.error(e);
      res.status(500).json({ error: "Не вдалося завантажити сезони." });
    }
  });
}

module.exports = { registerHttpRoutes };
