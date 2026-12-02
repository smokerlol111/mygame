// One-time editorial import. Full question payloads come only from the existing game.
// Run without arguments to review; --write registers missing IDs in the working bank.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { loadBank, SNAPSHOT } = require('../../../server/question-bank/catalog');
const { readApproved } = require('../../../server/question-bank/approved');
const { candidates } = require('../../../server/modes/board/random-generator');
const { candidatesFrom, normalize } = require('../../../server/modes/classic/random-pool');
const root = path.resolve(__dirname, '../../..');
const gameFile = 'games/season3_streamers_vs_reality.json';
const game = JSON.parse(fs.readFileSync(path.join(root, gameFile), 'utf8'));
const file = path.join(root, 'archive/QUESTION_BANK.md');
const markdown = fs.readFileSync(file, 'utf8');
const snapshot = fs.readFileSync(path.join(root, SNAPSHOT, 'QUESTION_BANK.md'), 'utf8');
assert.ok(markdown.startsWith(snapshot), 'immutable archive prefix');
const bank = loadBank(root);
// Theme, meaningful subcategory, editorial difficulty, short report title,
// reason for difficulty. Difficulty is independent of the source position/price.
const plan = [
 ['technology','Історія відеоігор та Google',2,'Pokémon у Google Maps','Потрібно пригадати конкретну акцію Google, не просто назву гри.'],
 ['technology','Історія розробки відеоігор',2,'Вілл Райт і The Sims','Відома гра з упізнаваним задумом, але потрібна історія її створення.'],
 ['technology','Графіка ретроігор',3,'Хмари й кущі Super Mario Bros.','Потрібно помітити повторне використання графіки.'],
 ['technology','Баги відеоігор',3,'Гойдалка-катапульта у GTA IV','Потрібно знати конкретний баг GTA IV.'],
 ['technology','Механіки Minecraft',2,'Селянин перетворюється на відьму','Поширена ігрова механіка; відео показує передумову.'],
 ['technology','Мобільні телефони та звукові бренди',1,'Мелодія Nokia','Дуже впізнаваний звуковий бренд.'],
 ['technology','Звуки відеоігор',1,'Toasty! — Mortal Kombat','Короткий культовий вигук із відомої серії.'],
 ['cinema','Звукорежисура та кіновиробництво',4,'Черепахи й голоси рапторів','Неочевидне походження конкретного кінозвуку.'],
 ['music','Євробачення та музичні меми',2,'Epic Sax Guy на Євробаченні','Впізнаваний виступ; запитується музичний конкурс.'],
 ['music','Попмузика: пісні та виконавці',2,'Blinding Lights — The Weeknd','Відомий хіт, але потрібно назвати і пісню, і виконавця; короткі етапи складніші.'],
 ['logic','Числа й округлення',1,'Однаковий час BUZZ після округлення','Достатньо зрозуміти різницю між точним і показаним часом.'],
 ['logic','Арифметика та суми',1,'Вилучена цифра 3','Одна дія після обчислення суми цифр 0–9.'],
 ['logic','Латеральне мислення',2,'Читання шрифтом Брайля в темряві','Потрібно відмовитися від припущення про читання очима.'],
 ['world','Географія: полюси та напрямки',3,'Будинок на Північному полюсі','Перевіряється географічний факт про напрямки на полюсі.'],
 ['logic','Статистика та когнітивні помилки',4,'Авраам Вальд і помилка вижившого','Потрібно пояснити зміщення вибірки та наслідок для бронювання.'],
 ['technology','Інженерні рішення та оптика',3,'Сонячні дзеркала Р’юкана','Запитується інженерний спосіб освітлення міста.'],
 ['science','Тварини та їхня поведінка',2,'Бобер перегриз інтернет-кабель','Гребля та перегризений матеріал дають виразну підказку.'],
 ['science','Гриби та природні явища',4,'Крижане волосся й Exidiopsis effusa','Потрібно назвати конкретний організм, а не просто розпізнати лід.'],
 ['world','Незвичайні історичні події',3,'Вибух кита в Орегоні 1970 року','Конкретна історична подія з неочевидним способом утилізації.'],
 ['science','Зоологія: морські безхребетні',1,'Восьминіг за емоджі','Вісім рук та море прямо вказують на тварину.'],
 ['culture','Література: Рей Бредбері',1,'Що спалюють у 451° за Фаренгейтом','Основний мотив відомого роману.'],
 ['technology','Історія письмової техніки',2,'Звук друкарської машинки','Потрібно впізнати механічний пристрій за звуком.'],
 ['technology','Світи та сюжети відеоігор',4,'Маяк як вхід у Rapture','Потрібно знати функцію конкретного об’єкта у BioShock.'],
 ['culture','Література: міфи Ктулху',3,'Аркем і Міскатонікський університет','Поєднання двох відомих всесвітів допомагає назвати місто.'],
 ['culture','Скандинавська міфологія',4,'Ворони Одіна — Хуґін і Мунін','Потрібно пригадати обидва власні імені.'],
 ['world','Історія рятувальних операцій',2,'Сонцезахисні окуляри для шахтарів','Тривала темрява дозволяє логічно вивести потребу в окулярах.'],
 ['science','Астрономія та геомагнетизм',4,'Телеграф і подія Керрінгтона','Потрібно пов’язати геомагнітну бурю з наведеним струмом.'],
 ['world','Незвичайні події в Італії',4,'Ламбруско з водопроводу','Після синхронізації main прибрано підказку про виноробню; потрібно пригадати конкретний випадок.'],
 ['technology','Побутова робототехніка',3,'Поліція знайшла Roomba у ванній','Неочевидне пояснення реального поліцейського виклику.'],
 ['science','Поведінка тварин та властивості речовин',2,'Єнот і солодка вата у воді','Знайомий ефект розчинення цукру та підказка у відео.'],
 ['cinema','Мультсеріали: персонажі та символи',1,'Скубі-Ду за емоджі','Собака, привиди й фургон дають прямі підказки.'],
 ['culture','Українська література',2,'Лісова пісня за зображенням','Потрібно скласти назву відомого твору з візуальних підказок.'],
 ['logic','Мовні ігри та словотвір',3,'Ламасажист','Потрібно знайти накладання спільних літер у двох словах.'],
 ['cinema','Кінофраншизи та візуальні ребуси',3,'Голодні ігри за зображенням','Потрібно інтерпретувати авторську сцену як відому назву.'],
 ['cinema','Кіно й телешоу: авторські поєднання',4,'МастерШеф у Матриці','Потрібно впізнати обидві частини авторського поєднання.'],
 ['culture','Незвичайні змагання',2,'Змагання з нічогонероблення','Заборони та пульс дають достатньо підказок до задуму.'],
 ['culture','Мистецтво та аукціони',3,'Камінь, ножиці, папір між аукціонними домами','Потрібно знати незвичайний спосіб вирішення реальної угоди.'],
 ['culture','Незвичайні змагання',3,'Чемпіонат із виманювання черв’яків','Потрібно знати, кого виманюють вібрацією на змаганні.'],
 ['culture','Незвичайні конкурси та суспільство',3,'Ботокс у верблюдів-конкурсантів','Потрібно поєднати країну, конкурс і специфічний скандал.'],
 ['music','Музичні винаходи та караоке',4,'Шнобелівська премія за караоке','Потрібно відновити винахід за формулюванням нагороди.'],
 ['technology','Браузерні ігри та їхнє походження',1,'Динозавр Google Chrome','Відомий персонаж, прямо підказаний доісторичними часами.'],
 ['cinema','Анімація та звукові ефекти',2,'Дельфін замість лайки у Губці Бобі','Знайомий комедійний прийом цензурування.'],
 ['cinema','Кінореквізит і числові факти',5,'1600 пар гобітських ступнів','Точний маловідомий виробничий числовий факт; механіка найближчої відповіді збережена.'],
 ['cinema','Історія створення кінореквізиту',4,'Фотоспалах Graflex став світловим мечем','Потрібно встановити зв’язок старого аксесуара з кінореквізитом.'],
 ['culture','Телебачення та імпровізація',3,'Імпровізація під час збою прогнозу погоди','Потрібно передбачити конкретне продовження події у відео.'],
 ['technology','Механіки Valorant',2,'Phoenix лікується власним вогнем','Відома властивість агента з додатковою підказкою в імені.'],
 ['technology','Виживання у Project Zomboid',3,'Унітаз як запас питної води','Потрібно знати механіку залишкової води після відключення.'],
 ['cinema','Аніме: персонажі та артефакти',4,'Екскалібур із Soul Eater','Потрібно впізнати персонажа за голосом і поведінкою.'],
 ['cinema','Гаррі Поттер: сюжет екранізацій',4,'Гедвіґ видала справжнього Гаррі','Потрібна конкретна деталь фільму; не переносити відповідь на книжкову сцену.'],
 ['technology','Hollow Knight: персонажі та історія світу',5,'Статуї Огріма з гною','Потрібно знати малопоширену деталь світу й конкретного персонажа.'],
];
assert.equal(plan.length, 50);
const sources = {
 '0:0:0':['https://www.youtube.com/watch?v=4YMD6xELI_k'],
 '0:0:1':['https://www.gamespot.com/articles/the-sims-livin-large-preview-part-3-will-wright-qanda/1100-2609362/'],
 '0:1:0':['https://blogs.windows.com/devices/2014/04/25/nokia-tune-just-ringtone/'],
 '0:1:2':['https://www.sciencealert.com/the-raptor-noises-in-jurassic-park-are-mating-tortoises'],
 '0:1:3':['https://www.youtube.com/watch?v=pHXDMe6QV-U'],
 '0:3:0':['https://www.hydro.com/en/global/media/news/2013/in-rjukan-all-eyes-on-the-sun/'],
 '0:3:1':['https://www.abc.net.au/news/2021-04-27/canada-beaver-tumbler-ridge-no-internet-mobile-services/100097708'],
 '0:3:2':['https://bg.copernicus.org/preprints/12/5293/2015/bgd-12-5293-2015-AR1.pdf'],
 '0:3:3':['https://www.oregonencyclopedia.org/articles/florence_whale_explosion/'],
 '1:0:0':['https://www.nasa.gov/history/history-publications-and-resources/oral-histories/chilean-miners-rescue/','https://transcripts.cnn.com/show/cnr/date/2010-10-13/segment/06'],
 '1:0:1':['https://spaceweather.gc.ca/tech/se-chr-en.php'],
 '1:0:2':['https://cadenaser.com/ser/2020/03/06/gastro/1583508861_111143.html'],
 '1:0:3':['https://www.wbur.org/npr/711819433/oregon-man-called-police-about-a-burglar-armed-officers-found-a-rogue-roomba'],
 '1:2:0':['https://world.seoul.go.kr/ever-so-competitive-2025-hangang-space-out-competition/'],
 '1:2:1':['https://www.abc.net.au/news/2005-04-30/scissors-paper-rock-pays-off-for-christies/1560806'],
 '1:2:2':['https://www.worldalternativegames.com/World_Alternative_Games_2018_Events_Brochure.pdf'],
 '1:2:3':['https://www.abc.net.au/news/2021-12-09/camel-beauty-pageant-disqualified-over-botox-injections/100685840'],
 '1:2:4':['https://improbable.com/2009/09/14/karaokes-inventor-interviewed/'],
 '1:3:0':['https://blog.google/products-and-platforms/products/chrome/chrome-dino/'],
 '1:3:1':['https://en.spongepedia.org/index.php?title=Sailor_Mouth_(Episode)'],
 '1:3:2':['https://the.honoluluadvertiser.com/article/2003/Dec/17/il/il12a.html','https://www.irishexaminer.com/lifestyle/arid-30125038.html'],
 '1:3:3':['https://www.starwars.com/news/roger-christian-on-forging-the-lightsaber-hans-blaster-and-more-from-star-wars-a-new-hope'],
 '1:4:0':['https://playvalorant.com/en-gb/news/dev/agent-origins-phoenix/'],
 '1:4:4':['https://hollowknight.wiki/w/Dung_Defender'],
};
const notes = {
 '0:1:0':'Порівняно з back-to-2000s-test:R1:C1:Q1: там модель Nokia 3310, тут упізнавання мелодії бренду; факти різні.',
 '0:2:0':'0,16 с та 0,24 с при округленні до десятих обидва дають 0,2 с.',
 '0:2:1':'Сума цифр 0–9 дорівнює 45; 45 − 42 = 3.',
 '0:3:4':'Порівняно з general-knowledge:AUD2:Q3: там кількість сердець, тут упізнавання тварини; різні факти.',
 '0:4:2':'Порівняно з back-to-2000s-test:R2:C4:Q3: спільні BioShock і Rapture, але там фраза контролю, тут функція маяка; різні факти.',
 '1:1:1':'Текст запиту збігається з season3-streamers-vs-reality:R2:C2:Q4, але зображення й відповідь різні; це не повтор питання.',
 '1:1:3':'Текст запиту збігається з season3-streamers-vs-reality:R2:C2:Q2, але зображення й відповідь різні; це не повтор питання.',
 '1:3:2':'Відповідь 1600 пар підтверджена двома публікаціями 2003 року. В інших матеріалах трапляються 1800 або сукупні кількості вух і ступнів; початкову еталонну відповідь та формулювання гри збережено.',
 '1:4:3':'Порівняно з kinohardkor:R1:C4:Q2: та сама сова, але інший факт. Відповідь стосується фільму «Смертельні реліквії — Частина 1»; у книжці Гаррі впізнають за Експеліармусом.',
};
const records = [], labels = new Map(); let pi = 0;
for (const [ri, round] of game.rounds.entries()) for (const [ci, category] of round.categories.entries()) for (const [qi, question] of category.questions.entries()) {
 const [themeId, subcategory, difficulty, label, difficultyNote] = plan[pi++];
 const position = `${ri}:${ci}:${qi}`, id = `${game.id}:R${ri+1}:C${ci+1}:Q${qi+1}`;
 const similarity = { result:'суттєвих збігів не знайдено', matches:[] };
 if (notes[position]) similarity.note = notes[position];
 if (position === '1:1:2') Object.assign(similarity, {
  result:'схоже', matches:['season2-grand-final:R2:C5:Q1','season2-grand-final:R2:C5:Q2','season2-grand-final:R2:C5:Q5'],
  note:'Спільний задум авторського словотвору «тварина + професія/заняття»: Мавпапараці, Крокодилер, Кобраузер. Тут інший персонаж, зображення та відповідь «Ламасажист»; це схожий задум, а не точний повтор.',
 });
 records.push({ id, themeId, category:subcategory, kind:'main', difficulty,
  difficultyNote, approvedAt:'2026-12-02', status:'затверджено, ще не використано',
  source:`${gameFile}#/rounds/${ri}/categories/${ci}/questions/${qi}`,
  placement:{ gameId:game.id, round:ri+1, category:category.name, question:qi+1,
   ...(game.specialSetup?.fixed?.[position] ? { special:game.specialSetup.fixed[position] } : {}) },
  similarity, ...(sources[position] ? {factSources:sources[position]} : {}), payload:structuredClone(question) });
 labels.set(id,label);
}
records.push({id:game.id+':first-turn',themeId:'culture',category:'Світові рекорди',kind:'firstTurn',difficulty:null,
 approvedAt:'2026-12-02',status:'затверджено, ще не використано',source:gameFile+'#/firstTurnQuiz',
 placement:{gameId:game.id,round:'стартове',category:'Розіграш першого ходу'},similarity:{result:'суттєвих збігів не знайдено',matches:[]},
 factSources:['https://www.guinnessworldrecords.com/news/charity/2019/3/dad-puts-on-260-t-shirts-after-son-asks-him-if-he-can-set-a-record-563926'],payload:structuredClone(game.firstTurnQuiz)});
labels.set(game.id+':first-turn','Тед Гастінгс — 260 футболок');
records.push({id:game.id+':final',themeId:'cinema',category:'Кінопремії: історія Оскара',kind:'final',difficulty:null,
 approvedAt:'2026-12-02',status:'затверджено, ще не використано',source:gameFile+'#/final',
 placement:{gameId:game.id,round:'фінал',category:'Фінальне питання'},similarity:{result:'суттєвих збігів не знайдено',matches:[]},
 factSources:['https://www.oscars.org/oscars/statuette'],payload:structuredClone(game.final)});
labels.set(game.id+':final','Гіпсові статуетки Оскара під час війни');
const audiencePlan = [
 ['technology','Історія створення Minecraft','Кріпер із невдалої моделі свині','https://www.minecraft.net/en-us/article/meet-creeper'],
 ['technology','Історія розробки аркадних ігор','Прискорення Space Invaders','https://shmuplations.com/nishikado/'],
 ['technology','Історія ігрових франшиз','Assassin’s Creed починалася як Prince of Persia','https://gameinformer.com/b/features/archive/2014/07/14/total-recall-assassin-s-creed-announcement-trailers.aspx'],
 ['internet','Історія стримінгових платформ','Justin.tv: трансляція повсякденного життя','https://www.youtube.com/watch?v=UcM75WX-dPI'],
 ['technology','Історія сервісів розпізнавання музики','Shazam: номер 2580 та SMS','https://www.apple.com/au/newsroom/2022/08/shazam-turns-20/'],
 ['internet','Історія відеоплатформ','YouTube як сайт знайомств','https://www.youtube.com/watch?v=lVI_J1cbFb4'],
];
let ai=0;
for(const [ri,round] of (game.audienceRounds||[]).entries())for(const [qi,question] of round.questions.entries()) {
 const [themeId,category,label,factSource]=audiencePlan[ai++];
 const id=`${game.id}:AUD${ri+1}:Q${qi+1}`;
 records.push({id,themeId,category,kind:'audience',difficulty:null,approvedAt:'2026-12-02',status:'затверджено, ще не використано',
  source:`${gameFile}#/audienceRounds/${ri}/questions/${qi}`,
  placement:{gameId:game.id,round:'глядацький '+(ri+1),category:round.title,question:qi+1,seconds:game.audienceQuestionSeconds},
  similarity:{result:'суттєвих збігів не знайдено',matches:[],...(ri===1&&qi===2?{note:'Порівняно з friends-super-final:R2:C5:Q2: спільний YouTube, але там перший ролик, тут початкове призначення платформи; різні факти.'}:{})},
  factSources:[factSource],payload:structuredClone(question)});
 labels.set(id,label);
}
const newIds = new Set(records.map(r=>r.id));
assert.equal(newIds.size,52+ai);
// Re-read the current bank at approval/import time; exact prompt+answer checks
// include normalization, media identity and the rest of this same set.
assert.equal(fs.readFileSync(file,'utf8'),markdown,'bank changed during review; re-read before import');
const seen = bank.entries.filter(e=>!newIds.has(e.id));
for (const record of records) {
 const prompt = p => p.q || p.question || '';
 const answer = p => p.a ?? p.answer ?? (p.options ? p.options[p.correct] : '');
 for (const previous of seen) {
  if (normalize(prompt(record.payload)) === normalize(prompt(previous.payload)) && normalize(String(answer(record.payload))) === normalize(String(answer(previous.payload))))
   throw new Error('Review exact repeated prompt+answer before importing: '+record.id+' / '+previous.id);
  for (const field of ['media','image']) if(record.payload[field] && record.payload[field]===previous.payload[field])
   throw new Error('Review repeated media before importing: '+record.id+' / '+previous.id);
 }
 seen.push(record);
}
const missing = records.filter(r=>!bank.entries.some(e=>e.id===r.id));
const changed=[];
for (const record of records.filter(r=>!missing.includes(r))) {
 const old = bank.entries.find(e=>e.id===record.id);
 if(JSON.stringify(old.payload)!==JSON.stringify(record.payload)) {
  assert.ok(process.argv.includes('--sync-source'),'existing payload differs; reviewed source updates require --sync-source');
  changed.push(record.id);
 }
}
const block = record => '<!-- APPROVED_QUESTION_START -->\n```json\n'+JSON.stringify(record,null,2)+'\n```\n<!-- APPROVED_QUESTION_END -->\n';
let addition = '\n### Перенесення гри сезону 3 — 02.12.2026\n\nВласник прямо доручив розподілити поточні питання гри за темами й записати їх до банку 02.12.2026; пізніше попросив підтягнути всі останні зміни цієї гри з main. Повні payload відповідають поточній грі. Статус проведення всієї гри не підтверджений, тому записи позначено «затверджено, ще не використано». Рівні призначено за змістовою складністю, початкові ціни збережено. [Розподіл і перевірки](audits/season3-bank-2026-12-02/distribution.md).\n\n';
for (const theme of bank.themes) {
 const items=missing.filter(r=>r.themeId===theme.id);if(!items.length)continue;
 addition+='### '+theme.name+'\n\n'+items.map(block).join('\n')+'\n';
}
const marker='<!-- QUESTION_TOPIC_INDEX_START -->';
let proposed=missing.length?markdown.replace(marker,addition+marker):markdown;
// Explicit source sync updates approved records by the same IDs and preserves
// their approval dates/status; no duplicate records are appended.
proposed=proposed.replace(/<!-- APPROVED_QUESTION_START -->\s*```json\s*([\s\S]*?)```\s*<!-- APPROVED_QUESTION_END -->/g,(whole,json)=>{
 const old=JSON.parse(json),current=records.find(r=>r.id===old.id);
 if(!current)return whole;
 const update=process.argv.includes('--sync-source')?{payload:current.payload,difficulty:current.difficulty,difficultyNote:current.difficultyNote,
  ...(changed.includes(old.id)?{updatedAt:'2026-12-02',updateSource:'origin/main@9fcb0072ec8fd181327d91ae002309e24f4aef64'}:{})}:{};
 return block({...old,...update,placement:current.placement}).trimEnd();
});
readApproved(proposed,bank.entries.filter(e=>!e.id.startsWith(game.id+':')));
if(process.argv.includes('--write'))fs.writeFileSync(file,proposed);
const summary=bank.themes.map(t=>({themeId:t.id,theme:t.name,main:records.filter(r=>r.themeId===t.id&&r.kind==='main').length,
 firstTurn:records.filter(r=>r.themeId===t.id&&r.kind==='firstTurn').length,final:records.filter(r=>r.themeId===t.id&&r.kind==='final').length,
 audience:records.filter(r=>r.themeId===t.id&&r.kind==='audience').length}));
console.log(JSON.stringify({missing:missing.length,changed,summary,similar:records.filter(r=>r.similarity.matches.length).map(r=>({id:r.id,...r.similarity}))},null,2));
if(process.argv.includes('--write')) {
 const updated=loadBank(root),board=candidates(updated),classic=candidatesFrom(updated.records).questions;
 assert.equal(updated.entries.length,bank.entries.length+missing.length);
 for(const record of records) {
  assert.ok(updated.entries.some(e=>e.id===record.id));
  if(record.kind==='main')assert.ok(board.some(e=>e.id===record.id),'board candidate '+record.id);
  const p=record.payload,compatible=['main','final'].includes(record.kind)&&!p.type&&!p.media&&!p.answerImage;
  assert.equal(classic.some(e=>e.id===record.id),compatible,'classic compatibility '+record.id);
 }
 const escape=s=>String(s).replace(/\|/g,'\\|').replace(/\s+/g,' ').trim();
 const lines=['# Розподіл питань: Сезон 3, Гра 1','',
  'Дата внесення: 02.12.2026. Джерело: `'+gameFile+'`, синхронізовано з `origin/main@9fcb0072ec8fd181327d91ae002309e24f4aef64`. У банку '+records.length+' записів цієї гри: 50 основних, 1 стартове, 1 фінальне та '+ai+' глядацьких. Після першого внесення 52 записів три формулювання/відповіді оновлено за тими самими ID, додано глядацькі. Триплетів/альтернатив Кота в джерелі немає. Усі payload тотожні грі; фіксовані спецклітинки лишаються основними питаннями з позначкою розміщення.',
  '', '| Тема | Основні | Старт | Фінал | Глядачі | Разом |','|---|---:|---:|---:|---:|---:|',
  ...summary.map(t=>`| ${t.theme} | ${t.main} | ${t.firstTurn} | ${t.final} | ${t.audience} | ${t.main+t.firstTurn+t.final+t.audience} |`),
  '', 'Точних повторів тексту разом із відповіддю або повторно використаних медіафайлів не знайдено. Перевірено незмінний архів і поточний набір; ручні порівняння пов’язаних записів зазначено нижче й у similarity банку. Спільна відповідь чи загальна фраза без спільного факту не оголошена повтором.',
  '', 'Один запис позначено «схоже»: Ламасажист — спільний задум словотвору з тварини та професії/заняття із трьома попередніми авторськими персонажами. Решта '+(records.length-1)+' — «суттєвих збігів не знайдено». Це висновок редакторської перевірки, а не гарантія неповторності будь-якого задуму.',
  '', '## Питання за темами',''];
 for(const theme of bank.themes) {
  const items=records.filter(r=>r.themeId===theme.id);lines.push('### '+theme.name,'');
  if(!items.length){lines.push('Питань цієї теми в поточній грі немає.','');continue;}
  lines.push('| Розміщення в грі | Питання / відповідь-орієнтир | Підкатегорія | Рівень | ID |','|---|---|---|---:|---|');
  for(const r of items)lines.push(`| ${typeof r.placement.round==='number'?'Р'+r.placement.round+' · '+r.placement.category+' · '+r.payload.value+' балів':r.placement.round} | ${escape(labels.get(r.id))} | ${r.category} | ${r.difficulty||'—'} | \`${r.id}\` |`);
  lines.push('');
 }
 lines.push('## Схожість і відмінності','');
 for(const r of records.filter(r=>r.similarity.note))lines.push('- `'+r.id+'`: **'+r.similarity.result+'**. '+r.similarity.note+(r.similarity.matches.length?' ID: '+r.similarity.matches.map(id=>'`'+id+'`').join(', ')+'.':''));
 const boardAdded=records.filter(r=>board.some(e=>e.id===r.id)).length,classicAdded=records.filter(r=>classic.some(e=>e.id===r.id)).length;
 lines.push('','## Перевірки','',`- У банку ${updated.records.length} основних записів / ${updated.entries.length} записів покажчика.`,
  `- У пулі поля присутні всі ${boardAdded} нових основних питань у своїх темах та рівнях.`,
  `- Класичний пул містить ${classicAdded} сумісних текстових нових питань; разом ${classic.length}. Медіа, numericClosest, emoji, стартове та питання з answerImage не перетворено на звичайний текст.`,
  '- Ціни, q/a, emoji, revealValues/revealSeconds, STOP/resumeOnAnswer, зображення та відповідь numericClosest скопійовано без змін.',
  '- 12 зображень декодовано й переглянуто на media-contact-sheet.jpg. validate-media.js підтвердив HTTP 200 для всіх 23 медіа та декодування 8 MP3-буферів і 12 зображень (media-validation.json). Три відео вже пройшли сьогодні ізольоване декодування/відтворення. Аудіоідентичність не підтверджується лише декодуванням; чутне прослуховування в межах цього перенесення не запускалося.',
  '- Факти звірено вручну, складні випадки — за посиланнями factSources у записах. Число 1600 для ступнів підтримують публікації 2003 року; інші підрахунки не підміняють джерельний еталон.',
  '- Початковий архівний блок збережено байт у байт; знімки завершених ігор не редагувалися. Статус використання не підвищено без підтвердження проведення.',
  '- Побудова тематичного покажчика й --verify, archive-completed-games.js --verify та question_bank_approval_regression.js пройдені. Додатково згенеровано 100 полів без повторів тексту/медіа; у вибірках зустрілися всі 50 нових основних ID. Повний класичний пул із 295 питань має унікальні ID.',
  '', 'Повні тексти та відповіді зберігаються лише в [робочому банку](../../QUESTION_BANK.md) і джерельній грі; цей звіт є покажчиком, не другим реєстром.','');
 fs.writeFileSync(path.join(__dirname,'distribution.md'),lines.join('\n'));
 console.log(`PASS: ${records.length} source payloads; ${boardAdded} board / ${classicAdded} classic candidates; immutable archive preserved`);
}
