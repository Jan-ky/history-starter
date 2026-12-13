// «Видение» (3D): результаты прохождений хранятся в базе.
//
// Очки за видение считает сервер, а не браузер: клиент присылает только число ошибок.
// Каждое прохождение имеет свой run — случайную строку из браузера. Первичный ключ по run:
// повторный запрос того же прохождения (второе нажатие, обрыв сети, второе устройство)
// очков не добавит.
package main

import (
	"context"
	"encoding/json"
	"log"
	"math/rand"
	"net/http"
	"regexp"
	"sort"
	"strings"

	"github.com/jackc/pgx/v5/pgconn"
)

// Видения, за которые дают очки. Любой другой id сервер не примет: иначе можно
// выдумать сколько угодно «видений» и получить за каждое по 100 очков.
var storyVisions = map[string]bool{
	"khanate": true, "ordabasy": true, "torgai1916": true, "alash1917": true, "independence1991": true,
}

func createVisionTables(ctx context.Context) error {
	_, err := db.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS vision_runs (
			run        TEXT PRIMARY KEY,
			player     TEXT NOT NULL,
			vision     TEXT NOT NULL,
			mistakes   INT NOT NULL CHECK (mistakes >= 0),
			points     INT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);`)
	return err
}

// visionScore — та же формула, что была в vision.js: 100 очков, минус 15 за ошибку, не меньше 20.
func visionScore(mistakes int) int {
	s := 100 - 15*mistakes
	if s < 20 {
		s = 20
	}
	return s
}

// POST /api/vision/result — принимает player, vision, run, mistakes.
// Отвечает: points (за это прохождение), total (все очки игрока), best (рекорд в этом видении).
func visionResult(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "результат отправляют методом POST", http.StatusMethodNotAllowed)
		return
	}
	player := requirePlayer(w, r)
	if player == "" {
		return
	}
	var in struct {
		Vision   string `json:"vision"`
		Run      string `json:"run"`
		Mistakes int    `json:"mistakes"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "в теле запроса должен быть JSON", http.StatusBadRequest)
		return
	}
	if !storyVisions[in.Vision] || len(in.Run) < 8 || len(in.Run) > 64 || in.Mistakes < 0 || in.Mistakes > 100 {
		http.Error(w, "нужны vision (одно из сюжетных), run (8–64 символа) и mistakes 0…100", http.StatusBadRequest)
		return
	}
	score := visionScore(in.Mistakes)
	ctx := r.Context()

	tx, err := db.Begin(ctx)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback(ctx)
	// Очки — только за улучшение своего рекорда в этом видении. Проходить одно видение
	// снова и снова можно, но больше 100 очков за него не набрать.
	// Блокировка аккаунта (FOR UPDATE) выстраивает одновременные прохождения игрока в очередь:
	// два первых прохождения сразу не получат по 100 очков.
	_, err = tx.Exec(ctx, `SELECT 1 FROM accounts WHERE name = $1 FOR UPDATE`, player)
	var prevBest int
	if err == nil {
		err = tx.QueryRow(ctx, `SELECT COALESCE(MAX(points), 0) FROM vision_runs WHERE player = $1 AND vision = $2`,
			player, in.Vision).Scan(&prevBest)
	}
	points := 0
	if score > prevBest {
		points = score - prevBest
	}
	var tag pgconn.CommandTag
	if err == nil {
		tag, err = tx.Exec(ctx,
			`INSERT INTO vision_runs (run, player, vision, mistakes, points) VALUES ($1, $2, $3, $4, $5)
			 ON CONFLICT (run) DO NOTHING`, in.Run, player, in.Vision, in.Mistakes, score)
	}
	if err == nil && tag.RowsAffected() == 1 {
		_, err = tx.Exec(ctx,
			`INSERT INTO players (name, points, answers) VALUES ($1, $2, 1)
			 ON CONFLICT (name) DO UPDATE SET points = players.points + $2, answers = players.answers + 1`,
			player, points)
		if err == nil {
			_, err = tx.Exec(ctx,
				`INSERT INTO answers (player, game, question, correct, points) VALUES ($1, 'vision', $2, $3, $4)`,
				player, in.Vision, in.Mistakes == 0, points)
		}
	} else if err == nil {
		// Повтор того же прохождения (второе нажатие, обрыв сети): новых очков нет.
		points = 0
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	var total, best int
	db.QueryRow(ctx, `SELECT points FROM players WHERE name = $1`, player).Scan(&total)
	db.QueryRow(ctx, `SELECT COALESCE(MAX(points), 0) FROM vision_runs WHERE player = $1 AND vision = $2`,
		player, in.Vision).Scan(&best)
	writeJSON(w, http.StatusOK, map[string]int{"points": points, "total": total, "best": best})
}

// GET /api/vision/best — рекорды игрока по каждому видению: {"khanate": 85}
func visionBest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "рекорды берут методом GET", http.StatusMethodNotAllowed)
		return
	}
	player := requirePlayer(w, r) // только из сессии: чужое имя в адресе ничего не даст
	if player == "" {
		return
	}
	rows, err := db.Query(r.Context(),
		`SELECT vision, MAX(points) FROM vision_runs WHERE player = $1 GROUP BY vision`, player)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	defer rows.Close()
	out := map[string]int{}
	for rows.Next() {
		var id string
		var pts int
		rows.Scan(&id, &pts)
		out[id] = pts
	}
	writeJSON(w, http.StatusOK, out)
}

// GET /api/vision/events — события истории Казахстана для шкалы «Машины времени»,
// по порядку: сначала по start, потом по year. Набор данных не лежит в репозитории,
// поэтому страница берёт события у сервера, а сервер читает data/events.json.
func visionEvents(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "события берут методом GET", http.StatusMethodNotAllowed)
		return
	}
	type out struct {
		ID        string `json:"id"`
		Year      *int   `json:"year"`
		Start     int    `json:"start"`
		End       int    `json:"end"`
		DateLabel string `json:"date_label"`
		Title     string `json:"title"`
		TitleKK   string `json:"title_kk"`
		Text      string `json:"text"`
		Kind      string `json:"kind"`
		Place     string `json:"place"`
		InENT100  bool   `json:"in_ent_100"`
		Topics    []int  `json:"ent_topics"`
	}
	list := make([]out, 0, len(dEvents))
	for _, e := range dEvents {
		list = append(list, out{e.ID, e.Year, e.Start, e.End, e.DateLabel, e.Title, e.TitleKK, e.Text, e.Kind, e.Place, e.InENT100, e.Topics})
	}
	year := func(o out) int {
		if o.Year == nil {
			return o.Start
		}
		return *o.Year
	}
	sort.SliceStable(list, func(i, j int) bool {
		if list[i].Start != list[j].Start {
			return list[i].Start < list[j].Start
		}
		return year(list[i]) < year(list[j])
	})
	w.Header().Set("Cache-Control", "max-age=300")
	writeJSON(w, http.StatusOK, list)
}

// ---------- Машина времени: «знаю даты» ----------
//
// Шежіреші спрашивает год события. Вопрос выдаёт сервер (одноразовый qid), он же проверяет ответ.
// Каждое событие засчитывается игроку один раз: таблица machine_known, ключ (player, event).
// За первое верное — 5 очков; повторять один вопрос ради очков бесполезно.

const machinePoints = 5

func createMachineTables(ctx context.Context) error {
	_, err := db.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS machine_known (
			player     TEXT NOT NULL,
			event      TEXT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			PRIMARY KEY (player, event)
		);`)
	return err
}

// evYear — год события. В наборе у части событий start на год больше настоящего
// («29 августа 1949»: year 1949, start 1950), поэтому берём year, а start — только если year нет.
func evYear(e dEvent) int {
	if e.Year != nil {
		return *e.Year
	}
	return e.Start
}

var yearDigits = regexp.MustCompile(`\d{3,4}`)

// exactYear — у события точный год, а не «конец IX в.», «III тыс.» или «1830-е гг.».
// Спрашивать год у столетия нечестно: верного «года» у него нет.
func exactYear(e dEvent) bool {
	l := e.DateLabel
	return yearDigits.MatchString(l) && !strings.Contains(l, "в.") && !strings.Contains(l, "тыс.") && !strings.Contains(l, "-е")
}

func eventByID(id string) (dEvent, bool) {
	for _, e := range dEvents {
		if e.ID == id {
			return e, true
		}
	}
	return dEvent{}, false
}

// machineOptions: верный год и три ближайших других года событий (не ближе 4 лет), вперемешку.
func machineOptions(e dEvent) []int {
	y := evYear(e)
	seen := map[int]bool{y: true}
	var near []int
	for _, o := range dEvents {
		oy := evYear(o)
		if exactYear(o) && !seen[oy] && abs(oy-y) > 3 {
			seen[oy] = true
			near = append(near, oy)
		}
	}
	sort.Slice(near, func(i, j int) bool { return abs(near[i]-y) < abs(near[j]-y) })
	if len(near) > 8 {
		near = near[:8]
	}
	rand.Shuffle(len(near), func(i, j int) { near[i], near[j] = near[j], near[i] })
	if len(near) > 3 {
		near = near[:3]
	}
	opts := append([]int{y}, near...)
	rand.Shuffle(len(opts), func(i, j int) { opts[i], opts[j] = opts[j], opts[i] })
	return opts
}

func machineCount(ctx context.Context, player string) int {
	var n int
	db.QueryRow(ctx, `SELECT count(*) FROM machine_known WHERE player = $1`, player).Scan(&n)
	return n
}

// GET /api/vision/machine/question?event=ID — вопрос шежіреші о годе события.
func machineQuestion(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "вопрос берут методом GET", http.StatusMethodNotAllowed)
		return
	}
	player := requirePlayer(w, r)
	if player == "" {
		return
	}
	e, ok := eventByID(r.URL.Query().Get("event"))
	if !ok || !exactYear(e) {
		http.Error(w, "у этого события нет точного года", http.StatusBadRequest)
		return
	}
	qid, err := issueQuestion(r.Context(), player, "machine", e.ID)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"qid": qid, "options": machineOptions(e)})
}

// POST /api/vision/machine/answer {qid, pick} — pick: год.
// Отвечает: correct, right (верный год), points, known (сколько дат игрок уже знает), total.
func machineAnswer(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "ответ отправляют методом POST", http.StatusMethodNotAllowed)
		return
	}
	player := requirePlayer(w, r)
	if player == "" {
		return
	}
	var in struct {
		QID  string `json:"qid"`
		Pick int    `json:"pick"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "в теле запроса должен быть JSON", http.StatusBadRequest)
		return
	}
	ctx := r.Context()
	tx, err := db.Begin(ctx)
	if err != nil {
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback(ctx)
	id, ok := takeQuestion(ctx, tx, in.QID, player, "machine")
	e, known := eventByID(id)
	if !ok || !known {
		http.Error(w, "вопрос уже отвечен или не твой", http.StatusConflict)
		return
	}
	correct := in.Pick == evYear(e)
	points := 0
	if correct {
		tag, err2 := tx.Exec(ctx, `INSERT INTO machine_known (player, event) VALUES ($1, $2) ON CONFLICT DO NOTHING`, player, e.ID)
		err = err2
		if err == nil && tag.RowsAffected() == 1 {
			points = machinePoints
		}
	}
	if err == nil {
		_, err = saveAnswer(ctx, tx, player, "machine", e.ID, correct, points)
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"correct": correct, "right": evYear(e), "points": points,
		"known": machineCount(ctx, player), "total": len(dEvents),
	})
}

// GET /api/vision/machine/known — сколько дат из машины времени игрок уже знает.
func machineKnown(w http.ResponseWriter, r *http.Request) {
	player := requirePlayer(w, r)
	if player == "" {
		return
	}
	writeJSON(w, http.StatusOK, map[string]int{"known": machineCount(r.Context(), player), "total": len(dEvents)})
}
