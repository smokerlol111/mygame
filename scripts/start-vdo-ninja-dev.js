// Local-only manual test harness. Does not load .env, connect to a DB, or start Discord.
// Private bootstrap URLs and test data live in .local-vdo-ninja/ (gitignored).
const fs=require('node:fs');
const path=require('node:path');
const net=require('node:net');
const crypto=require('node:crypto');
const {io}=require('socket.io-client');
const root=path.resolve(__dirname,'..'),playerObsMode=process.argv.includes('--player-obs'),directory=path.join(root,playerObsMode?'.local-player-obs':'.local-vdo-ninja');
const random=()=>crypto.randomBytes(24).toString('hex');
const publicArg=process.argv.indexOf('--public-url');
let remoteBaseURL='';
if(publicArg!==-1){
  const url=new URL(process.argv[publicArg+1]);
  if(url.protocol!=='https:'||url.username||url.password||url.pathname!=='/'||url.search||url.hash)throw new Error('--public-url must be an HTTPS origin without credentials or path.');
  remoteBaseURL=url.origin;
}
async function preferredPort(){
  return new Promise((resolve,reject)=>{
    const probe=net.createServer();
    probe.once('error',e=>e.code==='EADDRINUSE'?resolve(0):reject(e));
    probe.listen(3000,'127.0.0.1',()=>probe.close(()=>resolve(3000)));
  });
}
async function main(preferred){
  fs.mkdirSync(directory,{recursive:true});
  const sessionFile=path.join(directory,'session.json');
  if(fs.existsSync(sessionFile)){
    const prior=JSON.parse(fs.readFileSync(sessionFile,'utf8'));
    try{if((await fetch(prior.baseURL+'/health',{signal:AbortSignal.timeout(1000)})).ok)throw new Error('A local VDO test server is already running; use .local-vdo-ninja/session.json.');}
    catch(e){if(e.message.startsWith('A local VDO'))throw e;}
  }
  process.env.DATA_DIR=path.join(directory,'data');
  // public-url.js reads process.env, so isolate it before creating the app too.
  // Never inherit the normal launcher's .funnel-url (which targets port 3100).
  process.env.PUBLIC_URL=remoteBaseURL;
  process.env.FUNNEL_URL_FILE=path.join(directory,'no-funnel');
  process.env.PLAYER_OBS_ENABLED=playerObsMode?'true':'false';
  for(const key of ['DATABASE_URL','PGSSL','DISCORD_BOT_TOKEN','DISCORD_GUILD_ID','DISCORD_VOICE_CHANNEL_ID'])delete process.env[key];
  const hostKey=random(),hostToken=random();
  const {createApplication}=require('../server/app');
  await require('../storage').init();
  const runtime=createApplication({rootDir:root,env:{...process.env,VDO_NINJA_ENABLED:'true',HOST_KEY:hostKey}});
  await new Promise((resolve,reject)=>{runtime.server.once('error',reject);runtime.server.listen(preferred, '127.0.0.1',resolve);});
  const baseURL='http://127.0.0.1:'+runtime.server.address().port,sockets=[];
  const connect=async()=>{const s=io(baseURL,{transports:['websocket'],reconnection:false});sockets.push(s);await new Promise((r,j)=>{s.once('connect',r);s.once('connect_error',j)});return s;};
  const ok=async(s,event,p)=>{const r=await s.timeout(5000).emitWithAck(event,p);if(!r.ok)throw new Error(event+' failed');return r;};
  const host=await connect(),created=await ok(host,'createRoom',{hostKey,hostToken});
  const camera=await ok(host,'cameraSubscribe',{code:created.code,role:'host'});
  function bootstrap(values,target){
    const route='/camera-test/'+random(),nonce=random();
    runtime.app.get(route,(_,res)=>{
      res.set('Cache-Control','no-store');res.set('Referrer-Policy','no-referrer');
      res.set('Content-Security-Policy',`default-src 'none'; script-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'`);
      res.type('html').send(`<meta charset="utf-8"><title>Local camera test</title><script nonce="${nonce}">for(const [key,value]of Object.entries(${JSON.stringify(values)}))localStorage.setItem(key,value);location.replace(${JSON.stringify(target)});</script>`);
    });
    return baseURL+route;
  }
  const links={host:bootstrap({sgHostKey:hostKey,sgHostToken:hostToken,sgRoomCode:created.code},'/host'),players:[]};
  if(playerObsMode)links.playerObs=[];
  for(let i=0;i<4;i++){
    const s=await connect(),p=await ok(s,'joinPlayer',{code:created.code,name:`Test ${i+1}`});
    links.players.push({name:p.name,slot:i+1,url:bootstrap({sgPlayerId:p.playerId,sgPlayerKey:p.playerKey,sgCode:created.code,sgPlayerName:p.name},'/play?room='+created.code)});
    if(playerObsMode){const personal=await ok(s,'playerObsStreaming',{code:created.code,streaming:true});links.playerObs.push({name:p.name,url:baseURL+personal.path});}
  }
  links.obs=baseURL+camera.obsPath;links.audience=baseURL+'/audience/'+created.code;
  if(playerObsMode)links.hostObs=links.obs;
  const remote=url=>remoteBaseURL+url.slice(baseURL.length);
  const remoteLinks=remoteBaseURL?{host:remote(links.host),players:links.players.map(p=>({...p,url:remote(p.url)})),obs:remote(links.obs),audience:remote(links.audience)}:undefined;
  if(playerObsMode&&remoteLinks){remoteLinks.hostObs=remote(links.hostObs);remoteLinks.playerObs=links.playerObs.map(p=>({...p,url:remote(p.url)}));}
  fs.writeFileSync(sessionFile,JSON.stringify({createdAt:new Date().toISOString(),pid:process.pid,baseURL,remoteBaseURL:remoteBaseURL||undefined,roomCode:created.code,links,remoteLinks,notes:['PRIVATE test links: do not commit or publish.','Use separate browser profiles for HOST and each PLAYER; HOST/bootstrap sets local session data.','Real VDO.Ninja capture only starts after user action in the separate camera tab.','Stop this harness by terminating only its pid. Data belongs to this isolated directory.']},null,2)+'\n');
  console.log(`Local ${playerObsMode?'PLAYER OBS':'VDO.Ninja'} test server ready on ${baseURL}; private links saved in ${path.relative(root,sessionFile)}`);
  async function stop(){for(const room of runtime.rooms.values()){await ok(host,'closeRoom',{code:room.code}).catch(()=>{});}sockets.forEach(s=>s.disconnect());runtime.stopPresenceMonitor();runtime.io.close(()=>process.exit(0));}
  process.once('SIGINT',stop);process.once('SIGTERM',stop);
}
preferredPort().then(main).catch(error=>{console.error(error.message);process.exitCode=1});
