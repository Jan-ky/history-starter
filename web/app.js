// Общие функции и локализация (РУС / ҚАЗ) для всех страниц.

// Вход — имя и пароль. Сервер узнаёт игрока по сессии в cookie (HttpOnly: скрипт её не видит)
// и никогда не верит имени из запроса. Здесь имя хранится только для показа в шапке.
function playerName() {
  return localStorage.getItem('player.name') || '';
}

function rememberName(name) {
  if (name) localStorage.setItem('player.name', name);
  else localStorage.removeItem('player.name');
}

// Кто вошёл, по мнению сервера. Возвращает имя или ''.
async function whoAmI() {
  try {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
    if (!res.ok) { rememberName(''); return ''; }
    const me = await res.json();
    rememberName(me.name);
    return me.name;
  } catch (e) {
    return playerName(); // нет сети — показываем то, что было
  }
}

function toLogin() {
  rememberName('');
  location.href = '/play.html?needName=1';
}

// Страницы игр открываются только после входа.
function requireName() {
  if (!playerName()) { toLogin(); return; }
  const tag = document.getElementById('who');
  if (tag) tag.textContent = playerName();
  whoAmI().then((name) => {
    if (!name) toLogin();
    else if (tag) tag.textContent = name;
  });
}

async function readError(res) {
  const text = await res.text();
  try { return JSON.parse(text).error || text; } catch (e) { return text; }
}

// GET-запрос к серверу, ответ в JSON. Сессия кончилась — на страницу входа.
async function getJSON(url) {
  const res = await fetch(url, { credentials: 'same-origin' });
  if (res.status === 401) { toLogin(); throw new Error('нужно войти'); }
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

// POST-запрос с JSON в теле.
async function postJSON(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status === 401) { toLogin(); throw new Error('нужно войти'); }
  if (!res.ok) throw new Error(await readError(res));
  return res.json();
}

// Повторяет fn раз в ms миллисекунд, но только пока вкладка на экране:
// свёрнутая вкладка не грузит сервер и не тратит батарею телефона.
function poll(fn, ms) {
  let timer = null;
  const start = () => { if (!timer) timer = setInterval(fn, ms); };
  const stop = () => { clearInterval(timer); timer = null; };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stop(); else { fn(); start(); }
  });
  if (!document.hidden) start();
}

// ---------- Локализация (общий ключ vision.lang с 3D-сценой) ----------
function getLang() {
  return localStorage.getItem('vision.lang') === 'kk' ? 'kk' : 'ru';
}

function setLang(lang) {
  localStorage.setItem('vision.lang', lang === 'kk' ? 'kk' : 'ru');
}

const I18N = {
  ru: {
    brand: 'Видение',
    langSwitch: 'ҚАЗ',
    backModes: '← Режимы',

    // index.html
    'land.title': 'Видение · история Казахстана к ЕНТ',
    'land.navHow': 'Как работает',
    'land.navModes': 'Режимы',
    'land.navTeam': 'Команда',
    'land.navPlay': 'Играть',
    'land.eyebrow': 'История Казахстана · подготовка к ЕНТ',
    'land.heroH1': 'Проснись в <em>прошлом</em> Казахстана',
    'land.heroPitch': 'Расспроси людей той эпохи, узнай событие, год и героя — так же, как спрашивает ЕНТ.',
    'land.ctaPlay': 'Играть бесплатно',
    'land.ctaHow': 'Как это работает',
    'land.factPhone': '📱 с телефона',
    'land.factTime': '⏱ 5 минут на заход',
    'land.factFree': '🔓 без регистрации',
    'land.probH2': 'Половина ЕНТ по истории — не про даты',
    'land.probP1': 'В тесте по истории Казахстана 20 заданий. Десять из них — контекстные: дан отрывок документа, описание человека или карта, и по ним надо узнать эпоху, событие и героя.',
    'land.probP2': 'Учебник и карточки учат список дат. А узнавать эпоху по описанию никто не тренирует — и на этих заданиях теряют баллы.',
    'land.bar1': '<b>10 заданий</b> с одним ответом: факты и даты',
    'land.bar2': '<b>10 заданий</b> контекстные: документ, личность, карта',
    'land.barNote': 'По спецификации ЕНТ 2026 года, по данным порталов подготовки.',
    'land.howEyebrow': 'За три шага',
    'land.howH2': 'Как это работает',
    'land.step1H3': 'Попади в прошлое',
    'land.step1P': 'Ты в 3D-сцене и не знаешь, где ты. Подойди к людям и расспроси их — подсказки ложатся в дәптер.',
    'land.step2H3': 'Узнай эпоху по описанию',
    'land.step2P': 'Досье — как контекстный блок ЕНТ: описание без имени и даты и пять вопросов. Кто, когда, где, какая тема.',
    'land.step3H3': 'Запомни и подтяни слабое',
    'land.step3P': 'В конце — одна строка «Запомни»: дата, место, герой. И список тем ЕНТ, где ты ошибаешься чаще всего.',
    'land.modesEyebrow': 'Четыре игры',
    'land.modesH2': 'Режимы',
    'land.mode1Title': 'Видение',
    'land.mode1Tag': '3D',
    'land.mode1Desc': 'Проснись в событии и назови его, год и героя.',
    'land.mode2Title': 'Досье',
    'land.mode2Tag': 'как на ЕНТ',
    'land.mode2Desc': 'Описание и пять вопросов к нему.',
    'land.mode3Title': 'Что было раньше?',
    'land.mode3Tag': 'разминка',
    'land.mode3Desc': 'Из двух событий выбери более раннее.',
    'land.mode4Title': 'Угадай где',
    'land.mode4Tag': 'разминка',
    'land.mode4Desc': 'Поставь событие на карту.',
    'land.whyH2': 'Ответа нет в поиске — его знают только люди той эпохи',
    'land.whyP1': 'В «Видении» нельзя выбрать вариант наугад. Чтобы назвать событие, надо поговорить с его участниками: султан скажет, откуда ушли кочевья, певец — о ком поют. Так дата и место запоминаются вместе с людьми, а не отдельной строкой.',
    'land.whyP2': 'Все факты сверены с набором данных хакатона: учебники истории Казахстана 5–11 классов и спецификация ЕНТ.',
    'land.teamEyebrow': 'Кто сделал',
    'land.teamH2': 'Команда',
    'land.roleCap': 'капитан',
    'land.roleMember': 'участник',
    'land.teamPlace': 'Winter Camp, AQL Academy, Атырау, 13 декабря 2026.',
    'land.finalH2': 'Пять минут — и одна дата останется с тобой',
    'land.finalPlay': 'Начать играть',
    'land.finalGit': 'Код на GitHub',
    'land.footer': 'Данные: учебники истории Казахстана и всемирной истории, спецификации ЕНТ (testcenter.kz), Википедия (CC BY-SA), Wikimedia Commons, historical-basemaps (GPL-3.0).',

    // play.html
    'play.title': 'Играть · Видение',
    'play.eyebrow': 'История Казахстана · ЕНТ',
    'play.h1': 'Во что сыграем?',
    'play.nameLabel': 'Вход',
    'play.namePh': 'Имя для таблицы лидеров',
    'play.passPh': 'Пароль (от 6 символов)',
    'play.login': 'Войти',
    'play.register': 'Создать аккаунт',
    'play.logout': 'Выйти',
    'play.loggedAs': 'Ты вошёл как',
    'play.hintDefault': 'Новый игрок — придумай имя и пароль и нажми «Создать аккаунт». С ними можно играть с телефона и ноутбука — прогресс общий.',
    'play.hintNeedName': 'Сначала войди — так сервер сохранит твои очки, и никто другой не сыграет под твоим именем.',
    'play.hintIn': 'Очки сохраняются на сервере. На другом устройстве войди с тем же именем и паролем.',
    'play.errFields': 'Впиши имя и пароль.',
    'play.errRecover': 'Впиши имя, код восстановления и новый пароль.',
    'play.forgot': 'Забыл пароль?',
    'play.recoverTitle': 'Восстановление пароля',
    'play.codePh': 'Код восстановления, например K7QF-29MX-TB4P',
    'play.newPassPh': 'Новый пароль (от 6 символов)',
    'play.recoverBtn': 'Сменить пароль',
    'play.back': 'Назад ко входу',
    'play.hintRecover': 'Код восстановления ты получил при регистрации. После смены пароля все другие устройства выйдут из аккаунта.',
    'play.noCode': 'У аккаунта нет кода восстановления. Получи его — без него забытый пароль не вернуть.',
    'play.newCode': 'Новый код восстановления',
    'play.curPassPh': 'Твой пароль',
    'play.newCodeGo': 'Показать новый код',
    'play.codeTitle': 'Сохрани код восстановления',
    'play.codeText': 'Если забудешь пароль, вернуть аккаунт можно только этим кодом. Сфотографируй или запиши его. Больше сайт его не покажет. Каждый новый код заменяет старый.',
    'play.copy': 'Скопировать',
    'play.copied': 'Скопировано ✓',
    'play.saved': 'Я сохранил код',
    'play.done': 'Готово',
    'play.modesH2': 'Режимы',
    'play.mode1Badge': 'главное',
    'play.mode1Title': 'Видение · 3D',
    'play.mode1Desc': 'Ты проваливаешься в прошлое. Расспроси людей вокруг и назови событие, год и героя.',
    'play.mode2Badge': 'как на ЕНТ',
    'play.mode2Title': 'Досье',
    'play.mode2Desc': 'Описание без имени и даты и пять вопросов к нему.',
    'play.mode3Badge': 'разминка',
    'play.mode3Title': 'Что было раньше?',
    'play.mode3Desc': 'Из двух событий выбери более раннее.',
    'play.mode4Badge': 'разминка',
    'play.mode4Title': 'Угадай где',
    'play.mode4Desc': 'Поставь событие на карту. До 100 очков.',
    'play.boardH2': 'Таблица лидеров',
    'play.thPlayer': 'Игрок',
    'play.thAnswers': 'Ответов',
    'play.thPoints': 'Очки',
    'play.boardEmpty': 'Пока пусто — стань первым',

    // dossier.html
    'dossier.title': 'Досье · Видение',
    'dossier.eyebrow': 'Как на ЕНТ · контекстный блок',
    'dossier.h1': 'Досье',
    'dossier.lead': 'Как контекстный блок на ЕНТ: прочитай описание и ответь на пять вопросов. 10 очков за верный ответ.',
    'dossier.loadingKind': 'Загружаю досье…',
    'dossier.loadingCtx': 'Подбираю исторический блок…',
    'dossier.next': 'Новое досье',
    'dossier.topicsH2': 'Твои слабые темы ЕНТ',
    'dossier.thTopic': 'Тема',
    'dossier.thStats': 'Верно / всего',
    'dossier.topicsEmpty': 'Пока нет ответов',
    'dossier.qPrefix': 'Вопрос {n} из {total}. ',
    'dossier.ok': 'Верно, +10 очков.',
    'dossier.bad': 'Неверно.',
    'dossier.topicsLead': 'Темы, где ты ошибаешься чаще всего. Повтори их по учебнику перед следующим досье.',
    'dossier.verdict': 'Верно {correct} из {total}',
    'dossier.totalPts': ' · всего очков: {total}',
    'dossier.rememberLabel': 'Запомни: ',
    'dossier.ratio': '{correct} из {answers}',
    'dossier.errLoad': 'Не удалось загрузить досье. Попробуй обновить страницу.',
    'dossier.errSend': 'Не получилось отправить ответ: ',

    // order.html
    'order.title': 'Что было раньше? · Видение',
    'order.eyebrow': 'Разминка · 10 очков',
    'order.h1': 'Что было раньше?',
    'order.lead': 'Нажми на событие, которое случилось раньше.',
    'order.next': 'Дальше',
    'order.ok': 'Верно, +{pts}',
    'order.bad': 'Не угадал',
    'order.totalPts': ' · всего очков: {total}',

    // map.html
    'map.title': 'Угадай где · Видение',
    'map.loadingTitle': 'Загружаю вопрос…',
    'map.lead': 'Где это произошло? Нажми на карту.',
    'map.next': 'Дальше',
    'map.verdict': 'Промах {km} км, +{pts}',
    'map.totalPts': ' · всего очков: {total}',
  },
  kk: {
    brand: 'Видение',
    langSwitch: 'РУС',
    backModes: '← Режимдер',

    // index.html
    'land.title': 'Видение · ҰБТ-ға Қазақстан тарихы',
    'land.navHow': 'Қалай жұмыс істейді',
    'land.navModes': 'Режимдер',
    'land.navTeam': 'Команда',
    'land.navPlay': 'Ойнау',
    'land.eyebrow': 'Қазақстан тарихы · ҰБТ-ға дайындық',
    'land.heroH1': 'Қазақстанның <em>өткенінде</em> оян',
    'land.heroPitch': 'Сол дәуірдің адамдарынан сұрап біл, оқиғаны, жылды және тұлғаны тап — дәл ҰБТ сұрайтындай.',
    'land.ctaPlay': 'Тегін ойнау',
    'land.ctaHow': 'Қалай жұмыс істейді',
    'land.factPhone': '📱 телефоннан',
    'land.factTime': '⏱ 5 минуттық ойын',
    'land.factFree': '🔓 тіркеусіз',
    'land.probH2': 'Тарих бойынша ҰБТ-ның жартысы дата туралы емес',
    'land.probP1': 'Қазақстан тарихы тестінде 20 тапсырма бар. Оның оны — контекстік: құжат үзіндісі, адам сипаттамасы немесе карта беріледі, солар арқылы дәуірді, оқиғаны және тұлғаны табу керек.',
    'land.probP2': 'Оқулық пен карточкалар даталар тізімін ғана үйретеді. Ал сипаттама бойынша дәуірді тануды ешкім жаттықтырмайды — осы тапсырмаларда балл жоғалады.',
    'land.bar1': '<b>10 тапсырма</b> бір жауапты: деректер мен даталар',
    'land.bar2': '<b>10 тапсырма</b> контекстік: құжат, тұлға, карта',
    'land.barNote': '2026 жылғы ҰБТ спецификациясы және дайындық порталдарының деректері бойынша.',
    'land.howEyebrow': 'Үш қадам',
    'land.howH2': 'Қалай жұмыс істейді',
    'land.step1H3': 'Өткенге түс',
    'land.step1P': 'Сен 3D-сахнадасың және қайда екеніңді білмейсің. Адамдарға жақындап сөйлес — деректер дәптерге жазылады.',
    'land.step2H3': 'Сипаттама бойынша дәуірді тап',
    'land.step2P': 'Досье — дәл ҰБТ контекстік блогындай: аты мен датасы жоқ сипаттама және бес сұрақ. Кім, қашан, қайда, қай тақырып.',
    'land.step3H3': 'Есте сақтап, әлсіз тұсты күшейт',
    'land.step3P': 'Соңында бір жол «Есте сақта»: дата, орын, тұлға. Және ең жиі қателесетін ҰБТ тақырыптарының тізімі.',
    'land.modesEyebrow': 'Төрт ойын',
    'land.modesH2': 'Режимдер',
    'land.mode1Title': 'Видение',
    'land.mode1Tag': '3D',
    'land.mode1Desc': 'Оқиға ішінде оянып, оның атын, жылын және тұлғасын ата.',
    'land.mode2Title': 'Досье',
    'land.mode2Tag': 'ҰБТ-дағыдай',
    'land.mode2Desc': 'Сипаттама және оған бес сұрақ.',
    'land.mode3Title': 'Қайсысы бұрын болды?',
    'land.mode3Tag': 'сергіту',
    'land.mode3Desc': 'Екі оқиғаның ертерек болғанын таңда.',
    'land.mode4Title': 'Қайда екенін тап',
    'land.mode4Tag': 'сергіту',
    'land.mode4Desc': 'Оқиғаны картадан белгіле.',
    'land.whyH2': 'Жауап іздеуде жоқ — оны тек сол дәуірдің адамдары біледі',
    'land.whyP1': '«Видениеде» жауапты кездейсоқ таңдай алмайсың. Оқиғаны атау үшін оның қатысушыларымен сөйлесу керек: сұлтан көштің қайдан шыққанын, жыршы кім туралы жырлағанын айтады. Осылай дата мен орын адамдармен бірге есте қалады.',
    'land.whyP2': 'Барлық деректер хакатон базасымен салыстырылған: 5–11 сынып Қазақстан тарихы оқулықтары мен ҰБТ спецификациясы.',
    'land.teamEyebrow': 'Кім жасады',
    'land.teamH2': 'Команда',
    'land.roleCap': 'капитан',
    'land.roleMember': 'қатысушы',
    'land.teamPlace': 'Winter Camp, AQL Academy, Атырау, 2026 ж. 13 желтоқсан.',
    'land.finalH2': 'Бес минут — және бір дата есіңде қалады',
    'land.finalPlay': 'Ойнауды бастау',
    'land.finalGit': 'GitHub-тағы код',
    'land.footer': 'Деректер: Қазақстан тарихы және дүниежүзі тарихы оқулықтары, ҰБТ спецификациялары (testcenter.kz), Уикипедия (CC BY-SA), Wikimedia Commons, historical-basemaps (GPL-3.0).',

    // play.html
    'play.title': 'Ойнау · Видение',
    'play.eyebrow': 'Қазақстан тарихы · ҰБТ',
    'play.h1': 'Не ойнаймыз?',
    'play.nameLabel': 'Кіру',
    'play.namePh': 'Көшбасшылар кестесіне арналған есім',
    'play.passPh': 'Құпиясөз (кемінде 6 таңба)',
    'play.login': 'Кіру',
    'play.register': 'Аккаунт ашу',
    'play.logout': 'Шығу',
    'play.loggedAs': 'Сен кірдің:',
    'play.hintDefault': 'Жаңа ойыншы — есім мен құпиясөз ойлап тауып, «Аккаунт ашу» бас. Олармен телефоннан да, ноутбуктен де ойнауға болады — ұпай ортақ.',
    'play.hintNeedName': 'Алдымен кір — сонда сервер ұпайыңды сақтайды, ал сенің атыңмен ешкім ойнай алмайды.',
    'play.hintIn': 'Ұпай серверде сақталады. Басқа құрылғыда сол есім мен құпиясөзбен кір.',
    'play.errFields': 'Есім мен құпиясөзді жаз.',
    'play.errRecover': 'Есімді, қалпына келтіру кодын және жаңа құпиясөзді жаз.',
    'play.forgot': 'Құпиясөзді ұмыттың ба?',
    'play.recoverTitle': 'Құпиясөзді қалпына келтіру',
    'play.codePh': 'Қалпына келтіру коды, мысалы K7QF-29MX-TB4P',
    'play.newPassPh': 'Жаңа құпиясөз (кемінде 6 таңба)',
    'play.recoverBtn': 'Құпиясөзді ауыстыру',
    'play.back': 'Кіруге оралу',
    'play.hintRecover': 'Қалпына келтіру кодын тіркелгенде алдың. Құпиясөз ауысқан соң басқа құрылғылардың бәрі аккаунттан шығады.',
    'play.noCode': 'Аккаунтта қалпына келтіру коды жоқ. Оны ал — онсыз ұмытылған құпиясөзді қайтару мүмкін емес.',
    'play.newCode': 'Жаңа қалпына келтіру коды',
    'play.curPassPh': 'Құпиясөзің',
    'play.newCodeGo': 'Жаңа кодты көрсету',
    'play.codeTitle': 'Қалпына келтіру кодын сақта',
    'play.codeText': 'Құпиясөзді ұмытсаң, аккаунтты тек осы кодпен қайтаруға болады. Суретке түсір немесе жазып ал. Сайт оны енді көрсетпейді. Әр жаңа код ескісін алмастырады.',
    'play.copy': 'Көшіру',
    'play.copied': 'Көшірілді ✓',
    'play.saved': 'Кодты сақтадым',
    'play.done': 'Дайын',
    'play.modesH2': 'Режимдер',
    'play.mode1Badge': 'негізгі',
    'play.mode1Title': 'Видение · 3D',
    'play.mode1Desc': 'Өткен шаққа тап боласың. Адамдардан сұрастырып, оқиғаны, жылды және тұлғаны ата.',
    'play.mode2Badge': 'ҰБТ-дағыдай',
    'play.mode2Title': 'Досье',
    'play.mode2Desc': 'Аты мен датасы жоқ сипаттама және оған бес сұрақ.',
    'play.mode3Badge': 'сергіту',
    'play.mode3Title': 'Қайсысы бұрын болды?',
    'play.mode3Desc': 'Екі оқиғаның ертерек болғанын таңда.',
    'play.mode4Badge': 'сергіту',
    'play.mode4Title': 'Қайда екенін тап',
    'play.mode4Desc': 'Оқиғаны картадан белгіле. 100 ұпайға дейін.',
    'play.boardH2': 'Көшбасшылар кестесі',
    'play.thPlayer': 'Ойыншы',
    'play.thAnswers': 'Жауап',
    'play.thPoints': 'Ұпай',
    'play.boardEmpty': 'Әзірге бос — алғашқы бол',

    // dossier.html
    'dossier.title': 'Досье · Видение',
    'dossier.eyebrow': 'ҰБТ-дағыдай · контекстік блок',
    'dossier.h1': 'Досье',
    'dossier.lead': 'ҰБТ контекстік блогы сияқты: сипаттаманы оқып, бес сұраққа жауап бер. Дұрыс жауапқа 10 ұпай.',
    'dossier.loadingKind': 'Досье жүктелуде…',
    'dossier.loadingCtx': 'Тарихи блок таңдалуда…',
    'dossier.next': 'Жаңа досье',
    'dossier.topicsH2': 'ҰБТ-дағы әлсіз тақырыптарың',
    'dossier.thTopic': 'Тақырып',
    'dossier.thStats': 'Дұрыс / барлығы',
    'dossier.topicsEmpty': 'Әзірге жауап жоқ',
    'dossier.qPrefix': '{total} сұрақтың {n}-сі. ',
    'dossier.ok': 'Дұрыс, +10 ұпай.',
    'dossier.bad': 'Қате.',
    'dossier.topicsLead': 'Ең жиі қателесетін тақырыптар. Келесі досье алдында оқулықтан қайталап ал.',
    'dossier.verdict': '{total} ішінен {correct} дұрыс',
    'dossier.totalPts': ' · барлық ұпай: {total}',
    'dossier.rememberLabel': 'Есте сақта: ',
    'dossier.ratio': '{answers} ішінен {correct}',
    'dossier.errLoad': 'Досье жүктелмеді. Бетті жаңартып көр.',
    'dossier.errSend': 'Жауапты жіберу мүмкін болмады: ',

    // order.html
    'order.title': 'Қайсысы бұрын болды? · Видение',
    'order.eyebrow': 'Сергіту · 10 ұпай',
    'order.h1': 'Қайсысы бұрын болды?',
    'order.lead': 'Ертерек болған оқиғаны бас.',
    'order.next': 'Келесі',
    'order.ok': 'Дұрыс, +{pts}',
    'order.bad': 'Таппадың',
    'order.totalPts': ' · барлық ұпай: {total}',

    // map.html
    'map.title': 'Қайда екенін тап · Видение',
    'map.loadingTitle': 'Сұрақ жүктелуде…',
    'map.lead': 'Бұл қай жерде болды? Картадан бас.',
    'map.next': 'Келесі',
    'map.verdict': '{km} км ауытқу, +{pts}',
    'map.totalPts': ' · барлық ұпай: {total}',
  },
};

function t(key, vars) {
  const lang = getLang();
  let str = (I18N[lang] && I18N[lang][key]) || I18N.ru[key] || key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
  }
  return str;
}

function applyI18n(root = document) {
  const lang = getLang();
  document.documentElement.lang = lang;
  const titleKey = document.documentElement.dataset.i18nTitle || document.body?.dataset.i18nTitle;
  if (titleKey) document.title = t(titleKey);
  root.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  root.querySelectorAll('[data-i18n-html]').forEach((el) => {
    el.innerHTML = t(el.dataset.i18nHtml);
  });
  root.querySelectorAll('[data-i18n-ph]').forEach((el) => {
    el.placeholder = t(el.dataset.i18nPh);
  });
  const btn = document.getElementById('lang');
  if (btn) btn.textContent = t('langSwitch');
}

function initLang(onChange) {
  applyI18n();
  const btn = document.getElementById('lang');
  if (!btn) return;
  btn.addEventListener('click', () => {
    setLang(getLang() === 'ru' ? 'kk' : 'ru');
    applyI18n();
    if (typeof onChange === 'function') onChange(getLang());
  });
}
