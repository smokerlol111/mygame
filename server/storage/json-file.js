const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

function validate(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.seasons) || !Array.isArray(data.games))
    throw new Error('Неправильний формат сезонного сховища: потрібні масиви seasons і games.');
  const seasons=new Set(),games=new Set();
  for(const season of data.seasons){
    if(!season || typeof season.id!=='string' || !season.id || seasons.has(season.id))throw new Error('Неправильні або повторні ID сезонів.');
    seasons.add(season.id);
  }
  for(const game of data.games){
    if(!game || typeof game.id!=='string' || !game.id || games.has(game.id) || !seasons.has(game.seasonId) || !Array.isArray(game.results))throw new Error('Неправильний запис гри або відсутній її сезон.');
    games.add(game.id);
  }
  return data;
}
function createJSONStore(file) {
  const backup = file + '.bak';
  function parse(bytes) { return validate(JSON.parse(bytes.toString('utf8'))); }
  function read() {
    if (!fs.existsSync(file)) {
      if (fs.existsSync(backup)) throw new Error(`Основний файл сховища відсутній: ${file}. Резервну копію ${backup} збережено; відновіть файл перед запуском.`);
      return null;
    }
    try { return parse(fs.readFileSync(file)); }
    catch (error) {
      throw new Error(`Не вдалося прочитати сезонне сховище ${file}. Запуск зупинено, оригінал не змінено.${fs.existsSync(backup) ? ` Резервна копія: ${backup}.` : ''}`, { cause: error });
    }
  }
  function replace(target, bytes) {
    const temporary = path.join(path.dirname(target), `.${path.basename(target)}.${randomUUID()}.tmp`);
    let descriptor;
    try {
      descriptor = fs.openSync(temporary, 'wx', 0o600);
      fs.writeFileSync(descriptor, bytes);
      fs.fsyncSync(descriptor);
      fs.closeSync(descriptor); descriptor = undefined;
      fs.renameSync(temporary, target);
    } finally {
      if (descriptor !== undefined) fs.closeSync(descriptor);
      try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  function write(data) {
    validate(data);
    const next = Buffer.from(JSON.stringify(data, null, 2));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) {
      const previous = fs.readFileSync(file);
      parse(previous); // Never replace an externally corrupted original or its good backup.
      replace(backup, previous);
    } else {
      if (fs.existsSync(backup)) throw new Error('Основне сховище зникло; резервну копію не перезаписано.');
      replace(backup, next);
    }
    replace(file, next);
  }
  function ensureBackup() {
    if (!fs.existsSync(backup) && fs.existsSync(file)) {
      const bytes=fs.readFileSync(file);parse(bytes);replace(backup,bytes);
    }
  }
  return { read, write, backup, ensureBackup };
}
module.exports = { createJSONStore };
