// Общие функции для всех страниц.

// Имя игрока хранится в браузере. Пароля нет: это стартер, а не готовый вход.
function playerName() {
  return localStorage.getItem('player.name') || '';
}

// Если имени нет, отправляем на страницу игр, где его спрашивают.
function requireName() {
  if (!playerName()) location.href = '/play.html?needName=1';
  const tag = document.getElementById('who');
  if (tag) tag.textContent = playerName();
}

// GET-запрос к серверу, ответ в JSON.
async function getJSON(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(await res.text());
  return res.json();
}

// POST-запрос с JSON в теле.
async function postJSON(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await res.text());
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
