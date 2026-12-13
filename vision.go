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
	"net/http"
	"regexp"
	"sort"
)

var visionID = regexp.MustCompile(`^[a-z0-9_-]{1,40}$`)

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
	var in struct {
		Player   string `json:"player"`
		Vision   string `json:"vision"`
		Run      string `json:"run"`
		Mistakes int    `json:"mistakes"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "в теле запроса должен быть JSON", http.StatusBadRequest)
		return
	}
	in.Player = cleanName(in.Player)
	if in.Player == "" || !visionID.MatchString(in.Vision) || len(in.Run) < 8 || len(in.Run) > 64 || in.Mistakes < 0 {
		http.Error(w, "нужны player, vision, run (8–64 символа) и mistakes ≥ 0", http.StatusBadRequest)
		return
	}
	points := visionScore(in.Mistakes)
	ctx := r.Context()

	tx, err := db.Begin(ctx)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx,
		`INSERT INTO vision_runs (run, player, vision, mistakes, points) VALUES ($1, $2, $3, $4, $5)
		 ON CONFLICT (run) DO NOTHING`, in.Run, in.Player, in.Vision, in.Mistakes, points)
	if err == nil && tag.RowsAffected() == 1 {
		_, err = tx.Exec(ctx,
			`INSERT INTO players (name, points, answers) VALUES ($1, $2, 1)
			 ON CONFLICT (name) DO UPDATE SET points = players.points + $2, answers = players.answers + 1`,
			in.Player, points)
		if err == nil {
			_, err = tx.Exec(ctx,
				`INSERT INTO answers (player, game, question, correct, points) VALUES ($1, 'vision', $2, $3, $4)`,
				in.Player, in.Vision, in.Mistakes == 0, points)
		}
	} else if err == nil {
		// Повтор: отдаём очки того прохождения, которое уже записано.
		err = tx.QueryRow(ctx, `SELECT points FROM vision_runs WHERE run = $1`, in.Run).Scan(&points)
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
	db.QueryRow(ctx, `SELECT points FROM players WHERE name = $1`, in.Player).Scan(&total)
	db.QueryRow(ctx, `SELECT COALESCE(MAX(points), 0) FROM vision_runs WHERE player = $1 AND vision = $2`,
		in.Player, in.Vision).Scan(&best)
	writeJSON(w, http.StatusOK, map[string]int{"points": points, "total": total, "best": best})
}

// GET /api/vision/best?player=Имя — рекорды игрока по каждому видению: {"khanate": 85}
func visionBest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "рекорды берут методом GET", http.StatusMethodNotAllowed)
		return
	}
	player := cleanName(r.URL.Query().Get("player"))
	if player == "" {
		http.Error(w, "нужно имя игрока: ?player=", http.StatusBadRequest)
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
