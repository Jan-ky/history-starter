// Аккаунты: имя + пароль, сессия в cookie.
//
// Раньше сервер верил любому имени из запроса: кто вписал чужой ник, получал чужие очки.
// Теперь имя игрока сервер берёт только из сессии. Сессию выдаёт вход по паролю.
//
//   - пароль хранится как PBKDF2-SHA256 (600 000 итераций, соль 16 байт), не сам пароль;
//   - в cookie лежит случайный токен 32 байта, в базе — только его SHA-256:
//     утечка таблицы sessions не даёт войти;
//   - cookie HttpOnly (скрипт страницы её не прочитает), SameSite=Lax и Secure на https;
//   - перебор пароля: не больше 5 неудачных входов на имя и 30 на адрес за 15 минут;
//   - имена сравниваются без учёта регистра, смесь кириллицы и латиницы запрещена:
//     «Ырысжан» и «Ырысжaн» с латинской «a» не станут разными игроками;
//   - забытый пароль: код восстановления (12 знаков, ~59 бит случайности). Он показывается
//     один раз при регистрации, в базе хранится только его хеш, после сброса выдаётся новый.
package main

import (
	"context"
	"crypto/pbkdf2"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	sessionCookie = "hs_session"
	sessionTTL    = 30 * 24 * time.Hour
	pbkdfIter     = 600_000
	minPassword   = 6
	maxPassword   = 72
)

func createAuthTables(ctx context.Context) error {
	_, err := db.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS accounts (
			name       TEXT PRIMARY KEY,
			name_key   TEXT NOT NULL UNIQUE,
			pass_hash  TEXT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);
		CREATE TABLE IF NOT EXISTS sessions (
			token_hash BYTEA PRIMARY KEY,
			name       TEXT NOT NULL REFERENCES accounts(name) ON DELETE CASCADE,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			expires_at TIMESTAMPTZ NOT NULL
		);
		CREATE INDEX IF NOT EXISTS sessions_name ON sessions (name);
		ALTER TABLE accounts ADD COLUMN IF NOT EXISTS recovery_hash TEXT;
		CREATE TABLE IF NOT EXISTS auth_attempts (
			id   BIGSERIAL PRIMARY KEY,
			kind TEXT NOT NULL,
			key  TEXT NOT NULL,
			at   TIMESTAMPTZ NOT NULL DEFAULT now()
		);
		CREATE INDEX IF NOT EXISTS auth_attempts_key ON auth_attempts (kind, key, at);`)
	return err
}

// ---------- имя и пароль ----------

// checkName проверяет имя и возвращает его чистый вид и ключ для сравнения.
// Разрешены буквы одной письменности (кириллица или латиница), цифры, пробел, «-», «_», «.».
func checkName(raw string) (name, key string, err error) {
	name = strings.Join(strings.Fields(raw), " ") // пробелы по краям и двойные — убираем
	n := []rune(name)
	if len(n) < 2 || len(n) > 24 {
		return "", "", errors.New("имя — от 2 до 24 символов")
	}
	cyr, lat := false, false
	for _, c := range n {
		switch {
		case unicode.Is(unicode.Cyrillic, c):
			cyr = true
		case unicode.Is(unicode.Latin, c):
			lat = true
		case unicode.IsDigit(c) && c < 128, c == ' ', c == '-', c == '_', c == '.':
		default:
			return "", "", errors.New("в имени можно только буквы, цифры, пробел, «-», «_» и «.»")
		}
	}
	if cyr && lat {
		return "", "", errors.New("в имени не смешивай кириллицу и латиницу")
	}
	if !cyr && !lat {
		return "", "", errors.New("в имени нужна хотя бы одна буква")
	}
	return name, strings.ToLower(name), nil
}

func checkPassword(pass, name string) error {
	n := len([]rune(pass))
	if n < minPassword || n > maxPassword {
		return fmt.Errorf("пароль — от %d до %d символов", minPassword, maxPassword)
	}
	if strings.EqualFold(strings.TrimSpace(pass), strings.TrimSpace(name)) {
		return errors.New("пароль не должен совпадать с именем")
	}
	return nil
}

func hashPassword(pass string) (string, error) {
	salt := make([]byte, 16)
	rand.Read(salt)
	key, err := pbkdf2.Key(sha256.New, pass, salt, pbkdfIter, 32)
	if err != nil {
		return "", err
	}
	enc := base64.RawStdEncoding
	return "pbkdf2-sha256$" + strconv.Itoa(pbkdfIter) + "$" + enc.EncodeToString(salt) + "$" + enc.EncodeToString(key), nil
}

func verifyPassword(pass, stored string) bool {
	parts := strings.Split(stored, "$")
	if len(parts) != 4 || parts[0] != "pbkdf2-sha256" {
		return false
	}
	iter, err1 := strconv.Atoi(parts[1])
	salt, err2 := base64.RawStdEncoding.DecodeString(parts[2])
	want, err3 := base64.RawStdEncoding.DecodeString(parts[3])
	if err1 != nil || err2 != nil || err3 != nil || iter < 1 {
		return false
	}
	got, err := pbkdf2.Key(sha256.New, pass, salt, iter, len(want))
	return err == nil && subtle.ConstantTimeCompare(got, want) == 1
}

// dummyHash нужен, чтобы вход с несуществующим именем занимал столько же времени,
// сколько с настоящим: по времени ответа нельзя узнать, есть ли такой игрок.
var dummyHash, _ = hashPassword("dummy-password-for-timing")

// ---------- код восстановления ----------

// Без похожих знаков (0/O, 1/I/L): код переписывают с экрана руками.
const codeAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

func newRecoveryCode() string {
	buf := make([]byte, 12)
	rand.Read(buf)
	out := make([]byte, 0, 14)
	for i, b := range buf {
		if i > 0 && i%4 == 0 {
			out = append(out, '-')
		}
		// 256 % 31 даёт перекос меньше 1%: для кода из 12 знаков это не важно.
		out = append(out, codeAlphabet[int(b)%len(codeAlphabet)])
	}
	return string(out)
}

// normCode: регистр, пробелы и дефисы при вводе не важны.
func normCode(s string) string {
	var b strings.Builder
	for _, c := range strings.ToUpper(s) {
		if strings.ContainsRune(codeAlphabet, c) {
			b.WriteRune(c)
		}
	}
	return b.String()
}

// setRecovery выдаёт аккаунту новый код и возвращает его (старый перестаёт работать).
func setRecovery(ctx context.Context, q dbtx, name string) (string, error) {
	code := newRecoveryCode()
	hash, err := hashPassword(normCode(code))
	if err == nil {
		_, err = q.Exec(ctx, `UPDATE accounts SET recovery_hash = $2 WHERE name = $1`, name, hash)
	}
	return code, err
}

// ---------- сессии ----------

func tokenHash(token string) []byte {
	sum := sha256.Sum256([]byte(token))
	return sum[:]
}

func isHTTPS(r *http.Request) bool {
	return r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https"
}

func startSession(ctx context.Context, w http.ResponseWriter, r *http.Request, name string) error {
	buf := make([]byte, 32)
	rand.Read(buf)
	token := base64.RawURLEncoding.EncodeToString(buf)
	_, err := db.Exec(ctx, `INSERT INTO sessions (token_hash, name, expires_at) VALUES ($1, $2, $3)`,
		tokenHash(token), name, time.Now().Add(sessionTTL))
	if err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: token, Path: "/",
		MaxAge: int(sessionTTL.Seconds()), HttpOnly: true, Secure: isHTTPS(r), SameSite: http.SameSiteLaxMode,
	})
	return nil
}

func clearCookie(w http.ResponseWriter, r *http.Request) {
	http.SetCookie(w, &http.Cookie{
		Name: sessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: isHTTPS(r), SameSite: http.SameSiteLaxMode,
	})
}

// sessionPlayer возвращает имя игрока из сессии или "", если входа нет.
func sessionPlayer(r *http.Request) string {
	c, err := r.Cookie(sessionCookie)
	if err != nil || len(c.Value) < 20 || len(c.Value) > 100 {
		return ""
	}
	var name string
	err = db.QueryRow(r.Context(),
		`SELECT name FROM sessions WHERE token_hash = $1 AND expires_at > now()`, tokenHash(c.Value)).Scan(&name)
	if err != nil {
		return ""
	}
	return name
}

// requirePlayer — имя игрока из сессии; без входа отвечает 401 и возвращает "".
func requirePlayer(w http.ResponseWriter, r *http.Request) string {
	name := sessionPlayer(r)
	if name == "" {
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "нужно войти"})
	}
	return name
}

// ---------- защита от перебора ----------

func clientIP(r *http.Request) string {
	// На Vercel X-Real-IP ставит сама платформа, подделать его снаружи нельзя.
	if ip := r.Header.Get("X-Real-IP"); ip != "" {
		return ip
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

func countAttempts(ctx context.Context, kind, key string, window time.Duration) int {
	var n int
	db.QueryRow(ctx, `SELECT count(*) FROM auth_attempts WHERE kind = $1 AND key = $2 AND at > $3`,
		kind, key, time.Now().Add(-window)).Scan(&n)
	return n
}

func addAttempt(ctx context.Context, kind, key string) {
	db.Exec(ctx, `INSERT INTO auth_attempts (kind, key) VALUES ($1, $2)`, kind, key)
	// Старые записи чистим понемногу при каждой новой: отдельный фоновый процесс не нужен.
	db.Exec(ctx, `DELETE FROM auth_attempts WHERE at < now() - interval '1 day'`)
}

func tooMany(w http.ResponseWriter) {
	w.Header().Set("Retry-After", "900")
	writeJSON(w, http.StatusTooManyRequests, map[string]string{"error": "слишком много попыток, подожди 15 минут"})
}

// ---------- обработчики ----------

type credentials struct {
	Name     string `json:"name"`
	Password string `json:"password"`
}

// POST /api/auth/register {name, password} — новый аккаунт и сразу вход.
func authRegister(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "метод POST", http.StatusMethodNotAllowed)
		return
	}
	var in credentials
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "в теле запроса должен быть JSON"})
		return
	}
	ctx := r.Context()
	ip := clientIP(r)
	if countAttempts(ctx, "register", ip, time.Hour) >= 10 {
		tooMany(w)
		return
	}
	name, key, err := checkName(in.Name)
	if err == nil {
		err = checkPassword(in.Password, name)
	}
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	hash, err := hashPassword(in.Password)
	if err != nil {
		log.Println("хеш пароля:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	// Игрок, который играл до аккаунтов (без пароля), получает свои очки, если займёт имя первым.
	var legacy string
	if db.QueryRow(ctx, `SELECT name FROM players WHERE name = $1 OR lower(name) = $2 LIMIT 1`, name, key).Scan(&legacy) == nil {
		if _, lk, err := checkName(legacy); err == nil && lk == key {
			name = legacy
		}
	}
	_, err = db.Exec(ctx, `INSERT INTO accounts (name, name_key, pass_hash) VALUES ($1, $2, $3)`, name, key, hash)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" { // unique_violation
		writeJSON(w, http.StatusConflict, map[string]string{"error": "это имя уже занято — войди или выбери другое"})
		return
	}
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	addAttempt(ctx, "register", ip)
	code, err := setRecovery(ctx, db, name)
	if err == nil {
		err = startSession(ctx, w, r, name)
	}
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	// Код уходит игроку один раз — здесь. Сервер его больше никогда не покажет.
	writeJSON(w, http.StatusOK, map[string]string{"name": name, "recovery": code})
}

// POST /api/auth/login {name, password}
func authLogin(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "метод POST", http.StatusMethodNotAllowed)
		return
	}
	var in credentials
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "в теле запроса должен быть JSON"})
		return
	}
	ctx := r.Context()
	ip := clientIP(r)
	key := strings.ToLower(strings.Join(strings.Fields(in.Name), " "))
	if countAttempts(ctx, "login-name", key, 15*time.Minute) >= 5 || countAttempts(ctx, "login-ip", ip, 15*time.Minute) >= 30 {
		tooMany(w)
		return
	}
	var name, hash string
	err := db.QueryRow(ctx, `SELECT name, pass_hash FROM accounts WHERE name_key = $1`, key).Scan(&name, &hash)
	if errors.Is(err, pgx.ErrNoRows) {
		hash = dummyHash
	} else if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	if !verifyPassword(in.Password, hash) || name == "" {
		addAttempt(ctx, "login-name", key)
		addAttempt(ctx, "login-ip", ip)
		// Одно сообщение на «нет имени» и «не тот пароль»: так нельзя проверить, кто зарегистрирован.
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "неверное имя или пароль"})
		return
	}
	if err := startSession(ctx, w, r, name); err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"name": name})
}

// POST /api/auth/recover {name, code, password} — новый пароль по коду восстановления.
// Все старые сессии закрываются (если пароль украли, вор вылетит), выдаётся новый код.
func authRecover(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "метод POST", http.StatusMethodNotAllowed)
		return
	}
	var in struct {
		Name     string `json:"name"`
		Code     string `json:"code"`
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "в теле запроса должен быть JSON"})
		return
	}
	ctx := r.Context()
	ip := clientIP(r)
	key := strings.ToLower(strings.Join(strings.Fields(in.Name), " "))
	if countAttempts(ctx, "recover-name", key, 15*time.Minute) >= 5 || countAttempts(ctx, "recover-ip", ip, 15*time.Minute) >= 20 {
		tooMany(w)
		return
	}
	var name string
	var hash *string
	err := db.QueryRow(ctx, `SELECT name, recovery_hash FROM accounts WHERE name_key = $1`, key).Scan(&name, &hash)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	stored := dummyHash
	if hash != nil {
		stored = *hash
	}
	if !verifyPassword(normCode(in.Code), stored) || hash == nil {
		addAttempt(ctx, "recover-name", key)
		addAttempt(ctx, "recover-ip", ip)
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "неверное имя или код восстановления"})
		return
	}
	if err := checkPassword(in.Password, name); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	newHash, err := hashPassword(in.Password)
	if err != nil {
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	tx, err := db.Begin(ctx)
	if err != nil {
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback(ctx)
	_, err = tx.Exec(ctx, `UPDATE accounts SET pass_hash = $2 WHERE name = $1`, name, newHash)
	if err == nil {
		_, err = tx.Exec(ctx, `DELETE FROM sessions WHERE name = $1`, name)
	}
	var code string
	if err == nil {
		code, err = setRecovery(ctx, tx, name)
	}
	if err == nil {
		// Удачный сброс снимает блокировку входа по этому имени.
		_, err = tx.Exec(ctx, `DELETE FROM auth_attempts WHERE kind = 'login-name' AND key = $1`, key)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err == nil {
		err = startSession(ctx, w, r, name)
	}
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"name": name, "recovery": code})
}

// POST /api/auth/recovery-code {password} — новый код для того, кто вошёл
// (потерял старый или завёл аккаунт до появления кодов). Нужен текущий пароль:
// чужая открытая вкладка не сможет подменить код.
func authNewCode(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "метод POST", http.StatusMethodNotAllowed)
		return
	}
	name := requirePlayer(w, r)
	if name == "" {
		return
	}
	var in struct {
		Password string `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "в теле запроса должен быть JSON"})
		return
	}
	ctx := r.Context()
	key := strings.ToLower(name)
	if countAttempts(ctx, "login-name", key, 15*time.Minute) >= 5 {
		tooMany(w)
		return
	}
	var hash string
	if err := db.QueryRow(ctx, `SELECT pass_hash FROM accounts WHERE name = $1`, name).Scan(&hash); err != nil {
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	if !verifyPassword(in.Password, hash) {
		addAttempt(ctx, "login-name", key)
		writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "неверный пароль"})
		return
	}
	code, err := setRecovery(ctx, db, name)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"recovery": code})
}

// POST /api/auth/logout — закрывает сессию на этом устройстве.
func authLogout(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "метод POST", http.StatusMethodNotAllowed)
		return
	}
	if c, err := r.Cookie(sessionCookie); err == nil {
		db.Exec(r.Context(), `DELETE FROM sessions WHERE token_hash = $1`, tokenHash(c.Value))
	}
	clearCookie(w, r)
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}

// GET /api/auth/me — кто вошёл: {name, points} или 401.
func authMe(w http.ResponseWriter, r *http.Request) {
	name := requirePlayer(w, r)
	if name == "" {
		return
	}
	var pts int
	var hasCode bool
	db.QueryRow(r.Context(), `SELECT points FROM players WHERE name = $1`, name).Scan(&pts)
	db.QueryRow(r.Context(), `SELECT recovery_hash IS NOT NULL FROM accounts WHERE name = $1`, name).Scan(&hasCode)
	w.Header().Set("Cache-Control", "no-store")
	writeJSON(w, http.StatusOK, map[string]any{"name": name, "points": pts, "hasRecovery": hasCode})
}

// ---------- общая защита всех запросов ----------

const csp = "default-src 'self'; " +
	// 'wasm-unsafe-eval', worker blob: и connect к jsdelivr — для распаковщика 3D-моделей (Draco) в «Видении».
	// blob: в img/connect — текстуры внутри .glb браузер читает через blob-ссылки.
	"script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://unpkg.com https://cdn.jsdelivr.net; " +
	"worker-src 'self' blob:; " +
	"style-src 'self' 'unsafe-inline' https://unpkg.com; " +
	"img-src 'self' data: blob: https://*.tile.openstreetmap.org https://tile.openstreetmap.org https://unpkg.com; " +
	"connect-src 'self' blob: https://cdn.jsdelivr.net; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"

// secure оборачивает весь сервер: заголовки безопасности, лимит тела запроса,
// и для POST — только JSON со своего сайта (защита от подделки запросов с чужих страниц).
func secure(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("X-Frame-Options", "DENY")
		h.Set("Referrer-Policy", "strict-origin-when-cross-origin")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()")
		h.Set("Content-Security-Policy", csp)
		if isHTTPS(r) {
			h.Set("Strict-Transport-Security", "max-age=31536000")
		}
		if strings.HasPrefix(r.URL.Path, "/api/") {
			h.Set("Cache-Control", "no-store")
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
				http.Error(w, "нужен Content-Type: application/json", http.StatusUnsupportedMediaType)
				return
			}
			if o := r.Header.Get("Origin"); o != "" && !sameOrigin(o, r) {
				http.Error(w, "запрос с чужого сайта", http.StatusForbidden)
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, 16<<10) // 16 КБ хватит любому ответу
		}
		next.ServeHTTP(w, r)
	})
}

func sameOrigin(origin string, r *http.Request) bool {
	host := r.Host
	if fh := r.Header.Get("X-Forwarded-Host"); fh != "" {
		host = fh
	}
	return origin == "https://"+host || origin == "http://"+host
}
