// Стартер хакатона: один сервер, две мини-игры по истории и таблица лидеров.
//
// Что где лежит:
//   - вопросы берутся из data/events.json , сервер читает файл при запуске;
//   - игроки и очки лежат в PostgreSQL, поэтому переживают перезапуск сервера;
//   - страницы игр лежат в папке web, сервер отдаёт их как обычные файлы.
package main

import (
	"context"
	crand "crypto/rand"
	"encoding/hex"
	"encoding/json"
	"log"
	"math"
	"math/rand"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

// адрес базы: пользователь:пароль@компьютер:порт/имя_базы
// Если у тебя другой пароль или пользователь, поменяй строку
// или задай переменную окружения DATABASE_URL.
const defaultDBURL = "postgres://postgres:postgres@localhost:5432/history"

var db *pgxpool.Pool // соединения с базой, общие для всех запросов

// Event — одно событие из набора данных. Справа имена полей в JSON.
type Event struct {
	ID        string  `json:"id"`
	Year      int     `json:"year"` // годы до нашей эры отрицательные: -530
	Start     int     `json:"start"`
	End       int     `json:"end"`
	DateLabel string  `json:"date_label"`
	Title     string  `json:"title"`
	Text      string  `json:"text"`
	Kind      string  `json:"kind"`
	Subject   string  `json:"subject"` // kz — история Казахстана, world — всемирная
	Place     string  `json:"place"`
	Lat       float64 `json:"lat"`
	Lng       float64 `json:"lng"`
}

var byID = map[string]Event{} // все события по id
var dated []Event             // события Казахстана с точным годом: для игры «Что было раньше»
var placed []Event            // битвы, походы, находки с известным местом: для игры «Угадай где»

// loadEvents читает data/events.json и раскладывает события по спискам.
func loadEvents() {
	raw, err := readData("events.json")
	if err != nil {
		log.Fatal("не нашёл data/events.json. Запускай сервер из папки history-starter. Если папка data пустая, скачай history-data.zip со страницы хакатона и распакуй туда: ", err)
	}
	var all []Event
	if err := json.Unmarshal(raw, &all); err != nil {
		log.Fatal("не смог прочитать data/events.json: ", err)
	}
	for _, e := range all {
		byID[e.ID] = e
		if e.Subject != "kz" {
			continue
		}
		if e.Start == e.End {
			dated = append(dated, e)
		}
		// Законы и указы на карте угадывать скучно: почти все приняты в столице.
		// Ещё часть событий убрана поштучно: список и причины в mapskip.go.
		if e.Place != "" && e.Kind != "Государство" && !notOnMap[e.ID] {
			placed = append(placed, e)
		}
	}
	log.Printf("событий в наборе: %d, с точным годом: %d, с местом: %d", len(all), len(dated), len(placed))
}

// ---------- игра 1: «Что было раньше?» ----------

// Card — то, что видит игрок до ответа. Года здесь нет нарочно:
// всё, что сервер отправил, игрок может прочитать во вкладке Network.
type Card struct {
	ID    string `json:"id"`
	Title string `json:"title"`
}

// GET /api/order/question — два события, между которыми не меньше 20 лет.
// Сервер запоминает выданный вопрос (qid): ответить можно только на него и только один раз.
func orderQuestion(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "вопрос берут методом GET", http.StatusMethodNotAllowed) // 405
		return
	}
	player := requirePlayer(w, r)
	if player == "" {
		return
	}
	a := dated[rand.Intn(len(dated))]
	b := dated[rand.Intn(len(dated))]
	for abs(a.Year-b.Year) < 20 {
		b = dated[rand.Intn(len(dated))]
	}
	qid, err := issueQuestion(r.Context(), player, "order", a.ID+"+"+b.ID)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"qid": qid,
		"a":   Card{ID: a.ID, Title: a.Title},
		"b":   Card{ID: b.ID, Title: b.Title},
	})
}

// POST /api/order/answer — игрок выбрал событие, которое считает более ранним
func orderAnswer(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "ответ отправляют методом POST", http.StatusMethodNotAllowed) // 405
		return
	}
	player := requirePlayer(w, r)
	if player == "" {
		return
	}
	var in struct {
		QID  string `json:"qid"`
		Pick string `json:"pick"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "в теле запроса должен быть JSON", http.StatusBadRequest) // 400
		return
	}
	ctx := r.Context()
	tx, err := db.Begin(ctx)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback(ctx)
	payload, ok := takeQuestion(ctx, tx, in.QID, player, "order")
	ids := strings.SplitN(payload, "+", 2)
	if !ok || len(ids) != 2 || (in.Pick != ids[0] && in.Pick != ids[1]) {
		http.Error(w, "вопрос уже отвечен или не твой; pick — id одного из двух событий", http.StatusConflict) // 409
		return
	}
	a, b := byID[ids[0]], byID[ids[1]]

	earlier := a
	if b.Year < a.Year {
		earlier = b
	}
	correct := in.Pick == earlier.ID
	points := 0
	if correct {
		points = 10
	}

	total, err := saveAnswer(ctx, tx, player, "order", payload, correct, points)
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError) // 500
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"correct": correct,
		"points":  points,
		"total":   total,
		"a":       map[string]string{"title": a.Title, "date": a.DateLabel, "text": a.Text},
		"b":       map[string]string{"title": b.Title, "date": b.DateLabel, "text": b.Text},
	})
}

// ---------- игра 2: «Угадай где» ----------

// GET /api/map/question — событие без координат: где оно было, игрок покажет на карте
func mapQuestion(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "вопрос берут методом GET", http.StatusMethodNotAllowed) // 405
		return
	}
	player := requirePlayer(w, r)
	if player == "" {
		return
	}
	e := placed[rand.Intn(len(placed))]
	qid, err := issueQuestion(r.Context(), player, "map", e.ID)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"qid": qid, "title": e.Title, "date": e.DateLabel})
}

// POST /api/map/answer — игрок поставил точку; чем ближе к месту события, тем больше очков
func mapAnswer(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "ответ отправляют методом POST", http.StatusMethodNotAllowed) // 405
		return
	}
	player := requirePlayer(w, r)
	if player == "" {
		return
	}
	var in struct {
		QID string  `json:"qid"`
		Lat float64 `json:"lat"`
		Lng float64 `json:"lng"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil || in.Lat < -90 || in.Lat > 90 || in.Lng < -180 || in.Lng > 180 {
		http.Error(w, "нужны qid, lat (−90…90) и lng (−180…180)", http.StatusBadRequest) // 400
		return
	}
	ctx := r.Context()
	tx, err := db.Begin(ctx)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback(ctx)
	id, ok := takeQuestion(ctx, tx, in.QID, player, "map")
	e, known := byID[id]
	if !ok || !known {
		http.Error(w, "вопрос уже отвечен или не твой", http.StatusConflict) // 409
		return
	}

	km := distanceKm(in.Lat, in.Lng, e.Lat, e.Lng)
	points := 100 - int(km/20) // промах на 20 км стоит одно очко
	if points < 0 {
		points = 0
	}

	total, err := saveAnswer(ctx, tx, player, "map", e.ID, points >= 75, points)
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError) // 500
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"km":     int(km),
		"points": points,
		"total":  total,
		"lat":    e.Lat,
		"lng":    e.Lng,
		"place":  e.Place,
		"text":   e.Text,
	})
}

// ---------- очки и таблица лидеров ----------

// saveAnswer начисляет очки игроку и записывает ответ в журнал.
// Возвращает, сколько очков у игрока стало всего.
func saveAnswer(ctx context.Context, q dbtx, player, game, question string, correct bool, points int) (int, error) {
	// Одна команда: если игрока ещё нет, создать, иначе прибавить очки.
	// Проверка «есть ли игрок» и изменение не разделены, поэтому два
	// одновременных ответа не потеряют очки друг друга.
	var total int
	err := q.QueryRow(ctx,
		`INSERT INTO players (name, points, answers) VALUES ($1, $2, 1)
		 ON CONFLICT (name) DO UPDATE
		 SET points = players.points + $2, answers = players.answers + 1
		 RETURNING points`, player, points).Scan(&total)
	if err != nil {
		return 0, err
	}
	_, err = q.Exec(ctx,
		`INSERT INTO answers (player, game, question, correct, points) VALUES ($1, $2, $3, $4, $5)`,
		player, game, question, correct, points)
	return total, err
}

// dbtx — то, что умеют и пул соединений, и транзакция: так saveAnswer работает внутри транзакции.
type dbtx interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// issueQuestion запоминает, какой вопрос выдан игроку. Ответ принимается только на выданный вопрос.
func issueQuestion(ctx context.Context, player, game, payload string) (string, error) {
	buf := make([]byte, 16)
	crand.Read(buf)
	qid := hex.EncodeToString(buf)
	_, err := db.Exec(ctx, `INSERT INTO issued_questions (id, player, game, payload) VALUES ($1, $2, $3, $4)`,
		qid, player, game, payload)
	// Старые невыданные вопросы чистим понемногу.
	db.Exec(ctx, `DELETE FROM issued_questions WHERE created_at < now() - interval '1 day'`)
	return qid, err
}

// takeQuestion помечает вопрос отвеченным и возвращает, что в нём было.
// Одна команда UPDATE … WHERE answered_at IS NULL: два одинаковых ответа сразу не пройдут оба.
func takeQuestion(ctx context.Context, tx pgx.Tx, qid, player, game string) (string, bool) {
	var payload string
	err := tx.QueryRow(ctx,
		`UPDATE issued_questions SET answered_at = now()
		 WHERE id = $1 AND player = $2 AND game = $3 AND answered_at IS NULL AND created_at > now() - interval '1 hour'
		 RETURNING payload`, qid, player, game).Scan(&payload)
	return payload, err == nil
}

// GET /api/leaderboard — двадцать лучших игроков
func leaderboard(w http.ResponseWriter, r *http.Request) {
	rows, err := db.Query(r.Context(),
		`SELECT name, points, answers FROM players ORDER BY points DESC, name LIMIT 20`)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError) // 500
		return
	}
	defer rows.Close()

	type Row struct {
		Name    string `json:"name"`
		Points  int    `json:"points"`
		Answers int    `json:"answers"`
	}
	list := []Row{}
	for rows.Next() {
		var p Row
		rows.Scan(&p.Name, &p.Points, &p.Answers)
		list = append(list, p)
	}
	writeJSON(w, http.StatusOK, list)
}

// ---------- помощники ----------

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

// cleanName убирает пробелы по краям и обрезает слишком длинное имя.
func cleanName(s string) string {
	name := []rune(strings.TrimSpace(s))
	if len(name) > 24 {
		name = name[:24]
	}
	return string(name)
}

func abs(n int) int {
	if n < 0 {
		return -n
	}
	return n
}

// distanceKm считает расстояние между двумя точками на Земле (формула гаверсинусов).
func distanceKm(lat1, lng1, lat2, lng2 float64) float64 {
	const earthRadiusKm = 6371
	rad := func(deg float64) float64 { return deg * math.Pi / 180 }
	dLat := rad(lat2 - lat1)
	dLng := rad(lng2 - lng1)
	h := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(rad(lat1))*math.Cos(rad(lat2))*math.Sin(dLng/2)*math.Sin(dLng/2)
	return 2 * earthRadiusKm * math.Asin(math.Sqrt(h))
}

// createTables создаёт таблицы, если их ещё нет.
func createTables(ctx context.Context) error {
	_, err := db.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS players (
			name    TEXT PRIMARY KEY,
			points  INT NOT NULL DEFAULT 0 CHECK (points >= 0),
			answers INT NOT NULL DEFAULT 0
		);
		CREATE TABLE IF NOT EXISTS issued_questions (
			id          TEXT PRIMARY KEY,
			player      TEXT NOT NULL,
			game        TEXT NOT NULL,
			payload     TEXT NOT NULL,
			created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
			answered_at TIMESTAMPTZ
		);
		CREATE TABLE IF NOT EXISTS answers (
			id         SERIAL PRIMARY KEY,
			player     TEXT NOT NULL,
			game       TEXT NOT NULL,
			question   TEXT NOT NULL,
			correct    BOOLEAN NOT NULL,
			points     INT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`)
	return err
}

func main() {
	loadEvents()
	loadDossierData()

	dbURL := os.Getenv("DATABASE_URL")
	if dbURL == "" {
		dbURL = defaultDBURL
	}
	ctx := context.Background()
	var err error
	db, err = pgxpool.New(ctx, dbURL)
	if err != nil {
		log.Fatal("не получилось открыть базу: ", err)
	}
	if err = db.Ping(ctx); err != nil {
		log.Fatal("база не отвечает. Проверь, что PostgreSQL запущен и база history создана (CREATE DATABASE history;): ", err)
	}
	if err = createTables(ctx); err != nil {
		log.Fatal("не получилось создать таблицы: ", err)
	}
	if err = createDossierTables(ctx); err != nil {
		log.Fatal("не получилось создать таблицы досье: ", err)
	}
	if err = createVisionTables(ctx); err != nil {
		log.Fatal("не получилось создать таблицы видений: ", err)
	}
	if err = createMachineTables(ctx); err != nil {
		log.Fatal("не получилось создать таблицы машины времени: ", err)
	}
	if err = createAuthTables(ctx); err != nil {
		log.Fatal("не получилось создать таблицы аккаунтов: ", err)
	}

	http.HandleFunc("/api/auth/register", authRegister)
	http.HandleFunc("/api/auth/login", authLogin)
	http.HandleFunc("/api/auth/logout", authLogout)
	http.HandleFunc("/api/auth/me", authMe)
	http.HandleFunc("/api/auth/recover", authRecover)
	http.HandleFunc("/api/auth/recovery-code", authNewCode)

	http.HandleFunc("/api/order/question", orderQuestion)
	http.HandleFunc("/api/order/answer", orderAnswer)
	http.HandleFunc("/api/map/question", mapQuestion)
	http.HandleFunc("/api/map/answer", mapAnswer)
	http.HandleFunc("/api/leaderboard", leaderboard)
	http.HandleFunc("/api/dossier/current", dossierCurrent)
	http.HandleFunc("/api/dossier/answer", dossierAnswer)
	http.HandleFunc("/api/dossier/stats", dossierStats)
	http.HandleFunc("/api/player", playerInfo)
	http.HandleFunc("/api/vision/result", visionResult)
	http.HandleFunc("/api/vision/best", visionBest)
	http.HandleFunc("/api/vision/events", visionEvents)
	http.HandleFunc("/api/vision/machine/question", machineQuestion)
	http.HandleFunc("/api/vision/machine/answer", machineAnswer)
	http.HandleFunc("/api/vision/machine/known", machineKnown)
	http.Handle("/", webFiles()) // всё остальное — файлы из папки web

	port := os.Getenv("PORT") // если порт 8080 занят, запусти с другим: PORT=8090
	if port == "" {
		port = "8080"
	}
	log.Println("Сервер слушает http://localhost:" + port)
	srv := &http.Server{
		Addr:              ":" + port,
		Handler:           secure(http.DefaultServeMux),
		ReadHeaderTimeout: 10 * time.Second, // медленный клиент не займёт сервер навсегда
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      60 * time.Second,
		IdleTimeout:       120 * time.Second,
	}
	log.Fatal(srv.ListenAndServe())
}
