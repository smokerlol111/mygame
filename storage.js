const fs = require("fs");
const path = require("path");
const { createJSONStore } = require('./server/storage/json-file');
const POINTS = [10, 7, 5, 3],
  usePostgres = !!process.env.DATABASE_URL;
let pool = null,
  fileData = { seasons: [], games: [] };
let committedFileData = structuredClone(fileData);
// The app runs one game server. Keep validation and mutation together when two
// tabs send requests at once (including saves racing with archive/Wild Card).
let mutationQueue = Promise.resolve();
function serializeMutation(fn) {
  return (...args) => {
    const result = mutationQueue.then(() => fn(...args));
    mutationQueue = result.catch(() => {});
    return result;
  };
}
const dataDir = process.env.DATA_DIR || path.join(__dirname, "data"),
  jsonPath = path.join(dataDir, "seasons.json");
const jsonStore = createJSONStore(jsonPath);
const nowIso = () => new Date().toISOString();
const slugId = (p = "id") => `${p}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
function saveFile() {
  try {
    jsonStore.write(fileData);
    committedFileData = structuredClone(fileData);
  } catch (error) {
    fileData = structuredClone(committedFileData);
    throw error;
  }
}
async function init() {
  if (usePostgres) {
    const { Pool } = require("pg");
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSL === "disable" ? false : { rejectUnauthorized: false },
    });
    await pool.query(
      `CREATE TABLE IF NOT EXISTS quiz_seasons(id TEXT PRIMARY KEY,name TEXT NOT NULL,status TEXT NOT NULL DEFAULT 'active',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),completed_at TIMESTAMPTZ)`,
    );
    await pool.query(
      `CREATE TABLE IF NOT EXISTS quiz_games(id TEXT PRIMARY KEY,season_id TEXT NOT NULL REFERENCES quiz_seasons(id) ON DELETE CASCADE,room_code TEXT NOT NULL UNIQUE,game_id TEXT NOT NULL,title TEXT NOT NULL,played_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),is_grand_final BOOLEAN NOT NULL DEFAULT FALSE,results JSONB NOT NULL)`,
    );
    await pool.query(`ALTER TABLE quiz_seasons ADD COLUMN IF NOT EXISTS wild_card_selection JSONB`);
    await pool.query(`ALTER TABLE quiz_seasons ADD COLUMN IF NOT EXISTS championship_rule TEXT`);
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS n FROM quiz_seasons`);
    if (!rows[0].n) await createSeason("Сезон 1");
  } else {
    fs.mkdirSync(dataDir, { recursive: true });
    fileData = jsonStore.read() || { seasons: [], games: [] };
    committedFileData = structuredClone(fileData);
    jsonStore.ensureBackup();
    if (!fileData.seasons.length) {
      fileData.seasons.push({
        id: slugId("season"),
        name: "Сезон 1",
        status: "active",
        createdAt: nowIso(),
        completedAt: null,
        championshipRule: "grand_final",
      });
      saveFile();
    }
  }
  console.log(`Season storage: ${usePostgres ? "PostgreSQL" : `JSON (${jsonPath})`}`);
}
async function createSeason(name) {
  const clean = String(name || "")
    .trim()
    .slice(0, 80);
  if (!clean) throw Error("Вкажіть назву сезону.");
  const seasons = await listSeasons();
  if (seasons.some(s => s.status === "active")) throw Error("Спочатку завершіть активний сезон.");
  const id = slugId("season");
  if (usePostgres)
    await pool.query(`INSERT INTO quiz_seasons(id,name,status,championship_rule) VALUES($1,$2,'active','grand_final')`, [id, clean]);
  else {
    fileData.seasons.push({ id, name: clean, status: "active", createdAt: nowIso(), completedAt: null, championshipRule: "grand_final" });
    saveFile();
  }
  return id;
}
async function listSeasons() {
  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT id,name,status,created_at AS "createdAt",completed_at AS "completedAt",wild_card_selection AS "wildCardSelection",championship_rule AS "championshipRule" FROM quiz_seasons ORDER BY created_at DESC`,
    );
    return rows;
  }
  return [...fileData.seasons].sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}
async function setSeasonStatus(id, status) {
  if (!["active", "completed"].includes(status)) throw Error("Невірний статус.");
  const seasons = await listSeasons();
  const season = seasons.find(s => s.id === id);
  if (!season) throw Error("Сезон не знайдено.");
  if (status === "completed") {
    const games = await gamesForSeason(id);
    if (!games.length) throw Error("Не можна завершити сезон без збережених ігор.");
    if (championshipRule(season) === "grand_final" && !games.some(g => g.isGrandFinal))
      throw Error("Спочатку збережіть окрему гру Grand Final, яка визначає чемпіона сезону.");
  }
  if (status === "active" && seasons.some(s => s.id !== id && s.status === "active"))
    throw Error("Уже є інший активний сезон. Спочатку завершіть його.");
  if (usePostgres) {
    await pool.query(
      `UPDATE quiz_seasons SET status=$2,completed_at=CASE WHEN $2='completed' THEN NOW() ELSE NULL END WHERE id=$1`,
      [id, status],
    );
  } else {
    const s = fileData.seasons.find(x => x.id === id);
    s.status = status;
    s.completedAt = status === "completed" ? nowIso() : null;
    saveFile();
  }
}
function normalizeResults(results, multiplier = 1) {
  const m = Math.max(0, Number(multiplier) || 0);
  return (results || [])
    .slice()
    .sort((a, b) => b.score - a.score || String(a.name).localeCompare(String(b.name), "uk"))
    .map((r, i) => ({
      playerId: r.id || r.playerId || "",
      name: String(r.name || "Гравець").slice(0, 40),
      score: Number(r.score) || 0,
      place: i + 1,
      seasonPoints: (POINTS[i] || 0) * m,
    }));
}
function seasonNumber(season) {
  const m = String(season?.name || "").match(/(?:сезон|season)\s*(\d+)/i);
  return m ? Number(m[1]) : 0;
}
function isQualifierSeason(season) {
  return seasonNumber(season) >= 2;
}
function championshipRule(season) {
  return season.championshipRule || (isQualifierSeason(season) ? "grand_final" : "points");
}
function assertGrandFinalWinner(results) {
  if (results.length > 1 && results[0].score === results[1].score)
    throw Error("У Grand Final нічия за перше місце. Визначте переможця переграванням і внесіть підсумкові бали.");
}
function qualifierSummary(games, selection) {
  const qualifiers = [],
    wildMap = new Map();
  const qualifiersGames = (games || [])
    .filter(g => !g.isGrandFinal)
    .slice()
    .sort((a, b) => new Date(a.playedAt) - new Date(b.playedAt))
    .slice(0, 3);
  for (const g of qualifiersGames) {
    const rs = (g.results || []).slice().sort((a, b) => a.place - b.place);
    const winner = rs.find(r => r.place === 1);
    if (winner)
      qualifiers.push({
        name: winner.name,
        playerId: winner.playerId || "",
        gameId: g.id,
        gameTitle: g.title,
        score: Number(winner.score) || 0,
      });
    for (const r of rs.filter(x => x.place > 1)) {
      const k = String(r.name).trim().toLocaleLowerCase("uk");
      const prev = wildMap.get(k);
      const candidate = {
        name: r.name,
        playerId: r.playerId || "",
        place: r.place,
        seasonPoints: Number(r.seasonPoints) || 0,
        score: Number(r.score) || 0,
        gameId: g.id,
      };
      if (!prev) wildMap.set(k, candidate);
    }
  }
  const qualifiedNames = new Set(qualifiers.map(x => String(x.name).trim().toLocaleLowerCase("uk")));
  const wildCardRanking = [...wildMap.values()]
    .filter(x => !qualifiedNames.has(String(x.name).trim().toLocaleLowerCase("uk")))
    .sort((a, b) => a.name.localeCompare(b.name, "uk"));
  const selected = selection?.mode === "audience"
    ? wildCardRanking.find(x => x.name === selection.name) || null
    : null;
  const wildCard = qualifiersGames.length >= 3 ? selected : null;
  return {
    qualifiers,
    wildCard,
    wildCardMode: "audience",
    wildCardLeader: null,
    wildCardRanking,
    qualifierGamesPlayed: qualifiersGames.length,
    qualifierGamesTotal: 3,
    grandFinalists: [
      ...qualifiers,
      ...(wildCard ? [{ ...wildCard, wildCard: true }] : []),
    ],
  };
}
async function setSeasonWildCard(seasonId, { mode, name = null } = {}) {
  if (mode !== "audience") throw Error("Четвертого фіналіста визначають лише голосуванням глядачів.");
  const season = await seasonDetails(seasonId);
  if (!season) throw Error("Сезон не знайдено.");
  if (season.status !== "active") throw Error("Змінювати Wild Card можна лише в активному сезоні.");
  if (season.seasonFormat !== "qualifiers") throw Error("У цьому сезоні немає відбору Wild Card.");
  if (season.games.some(g => g.isGrandFinal)) throw Error("Grand Final уже збережено. Wild Card змінити не можна.");
  let candidate = null;
  if (name !== null) {
    if (season.qualification.qualifierGamesPlayed < 3)
      throw Error("Обрати четвертого фіналіста можна після трьох відбіркових ігор.");
    candidate = season.qualification.wildCardRanking.find(x => x.name === name);
    if (!candidate) throw Error("Оберіть учасника відбору, який ще не переміг у жодній грі.");
  }
  const selection = { mode, name: candidate?.name || null, updatedAt: nowIso() };
  if (usePostgres) {
    await pool.query(`UPDATE quiz_seasons SET wild_card_selection=$2::jsonb WHERE id=$1`, [seasonId, JSON.stringify(selection)]);
  } else {
    fileData.seasons.find(s => s.id === seasonId).wildCardSelection = selection;
    saveFile();
  }
  return seasonDetails(seasonId);
}
async function saveGame({ seasonId, roomCode, gameId, title, results, isGrandFinal = false }) {
  if (!seasonId) throw Error("Оберіть сезон.");
  const season = await seasonDetails(seasonId);
  if (!season) throw Error("Сезон не знайдено.");
  if (season.status !== "active") throw Error("Зберігати результати можна лише в активний сезон.");
  if (season.games.some(g => g.isGrandFinal)) throw Error("Grand Final уже збережено. Сезон очікує завершення.");
  const decisiveFinal = season.championshipRule === "grand_final";
  if (season.seasonFormat === "qualifiers") {
    const played = season.qualification.qualifierGamesPlayed;
    if (!isGrandFinal && played >= 3) throw Error("Три відбіркові гри вже зіграно. Наступна гра має бути Grand Final.");
    if (isGrandFinal && played < 3) throw Error("Grand Final можна зберегти лише після трьох відбіркових ігор.");
  }
  const normalized = normalizeResults(results, isGrandFinal ? (decisiveFinal ? 0 : 2) : 1);
  if (!normalized.length) throw Error("Немає результатів.");
  if (isGrandFinal && decisiveFinal) assertGrandFinalWinner(normalized);
  const id = slugId("game");
  if (usePostgres) {
    try {
      await pool.query(
        `INSERT INTO quiz_games(id,season_id,room_code,game_id,title,is_grand_final,results) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)`,
        [id, seasonId, roomCode, gameId, title, !!isGrandFinal, JSON.stringify(normalized)],
      );
    } catch (e) {
      if (e.code === "23505") throw Error("Результат цієї гри вже збережено.");
      throw e;
    }
  } else {
    if (fileData.games.some(g => g.roomCode === roomCode)) throw Error("Результат цієї гри вже збережено.");
    if (!fileData.seasons.some(s => s.id === seasonId)) throw Error("Сезон не знайдено.");
    fileData.games.push({
      id,
      seasonId,
      roomCode,
      gameId,
      title,
      playedAt: nowIso(),
      isGrandFinal: !!isGrandFinal,
      results: normalized,
    });
    saveFile();
  }
  return id;
}
async function updateGameResults(gameId, results) {
  if (usePostgres) {
    const q = await pool.query(`SELECT season_id AS "seasonId",is_grand_final AS "isGrandFinal" FROM quiz_games WHERE id=$1`, [gameId]);
    if (!q.rowCount) throw Error("Гру не знайдено.");
    const season = await seasonDetails(q.rows[0].seasonId);
    const decisiveFinal = q.rows[0].isGrandFinal && season.championshipRule === "grand_final";
    const normalized = normalizeResults(results, q.rows[0].isGrandFinal ? (decisiveFinal ? 0 : 2) : 1);
    if (!normalized.length) throw Error("Немає результатів.");
    if (decisiveFinal) assertGrandFinalWinner(normalized);
    await pool.query(`UPDATE quiz_games SET results=$2::jsonb WHERE id=$1`, [gameId, JSON.stringify(normalized)]);
  } else {
    const g = fileData.games.find(x => x.id === gameId);
    if (!g) throw Error("Гру не знайдено.");
    const season = await seasonDetails(g.seasonId);
    const decisiveFinal = g.isGrandFinal && season.championshipRule === "grand_final";
    const normalized = normalizeResults(results, g.isGrandFinal ? (decisiveFinal ? 0 : 2) : 1);
    if (!normalized.length) throw Error("Немає результатів.");
    if (decisiveFinal) assertGrandFinalWinner(normalized);
    g.results = normalized;
    saveFile();
  }
}
async function deleteGame(gameId) {
  if (usePostgres) {
    const r = await pool.query(`DELETE FROM quiz_games WHERE id=$1`, [gameId]);
    if (!r.rowCount) throw Error("Збережену гру не знайдено.");
  } else {
    const before = fileData.games.length;
    fileData.games = fileData.games.filter(g => g.id !== gameId);
    if (fileData.games.length === before) throw Error("Збережену гру не знайдено.");
    saveFile();
  }
}
async function gamesForSeason(seasonId) {
  if (usePostgres) {
    const { rows } = await pool.query(
      `SELECT id,season_id AS "seasonId",room_code AS "roomCode",game_id AS "gameId",title,played_at AS "playedAt",is_grand_final AS "isGrandFinal",results FROM quiz_games WHERE season_id=$1 ORDER BY played_at DESC`,
      [seasonId],
    );
    return rows;
  }
  return fileData.games
    .filter(g => g.seasonId === seasonId)
    .sort((a, b) => String(b.playedAt).localeCompare(String(a.playedAt)));
}
function leaderboardFromGames(games) {
  const m = new Map();
  for (const g of games)
    for (const r of g.results || []) {
      const k = String(r.name).trim().toLocaleLowerCase("uk");
      let p = m.get(k);
      if (!p) {
        p = { name: r.name, games: 0, wins: 0, podiums: 0, seasonPoints: 0, totalGameScore: 0 };
        m.set(k, p);
      }
      p.games++;
      if (r.place === 1) p.wins++;
      if (r.place <= 3) p.podiums++;
      p.seasonPoints += Number(r.seasonPoints) || 0;
      p.totalGameScore += Number(r.score) || 0;
    }
  return [...m.values()].sort(
    (a, b) =>
      b.seasonPoints - a.seasonPoints
      || b.wins - a.wins
      || b.podiums - a.podiums
      || b.totalGameScore - a.totalGameScore
      || a.name.localeCompare(b.name, "uk"),
  );
}
async function seasonDetails(id, { excludeGameIds = [], excludeRoomCodes = [] } = {}) {
  const seasons = await listSeasons(),
    season = seasons.find(s => s.id === id);
  if (!season) return null;
  const storedGames = await gamesForSeason(id);
  const hiddenRooms = typeof excludeRoomCodes === 'function' ? excludeRoomCodes() : excludeRoomCodes;
  const games = storedGames.filter(game => !excludeGameIds.includes(game.id) && !hiddenRooms.includes(game.roomCode)),
    leaderboard = leaderboardFromGames(games),
    qualifierMode = isQualifierSeason(season),
    qualification = qualifierMode ? qualifierSummary(games, season.wildCardSelection) : null,
    rule = championshipRule(season);
  const grandFinal = games.find(g => g.isGrandFinal),
    grandFinalResults = grandFinal?.results?.slice().sort((a, b) => a.place - b.place) || [],
    grandWinner = grandFinalResults[0] || null;
  return {
    ...season,
    games,
    leaderboard,
    seasonFormat: qualifierMode ? "qualifiers" : "points",
    championshipRule: rule,
    grandFinalResults,
    qualification,
    champion:
      season.status === "completed" && games.length
        ? rule === "grand_final"
          ? grandWinner || null
          : leaderboard[0] || null
        : null,
  };
}
async function publicData(options = {}) {
  const seasons = await listSeasons(),
    out = [];
  for (const s of seasons) out.push(await seasonDetails(s.id, options));
  return { seasons: out, points: POINTS, storage: usePostgres ? "postgres" : "json" };
}
module.exports = {
  init,
  createSeason: serializeMutation(createSeason),
  listSeasons,
  setSeasonStatus: serializeMutation(setSeasonStatus),
  setSeasonWildCard: serializeMutation(setSeasonWildCard),
  saveGame: serializeMutation(saveGame),
  updateGameResults: serializeMutation(updateGameResults),
  deleteGame: serializeMutation(deleteGame),
  seasonDetails,
  publicData,
  POINTS,
};
