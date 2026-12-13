// «Досье» — тренажёр контекстных заданий ЕНТ по истории Казахстана.
//
// На ЕНТ половина заданий по истории Казахстана — контекстные блоки:
// дан текст (документ, описание личности, карта), к нему пять вопросов.
// Здесь блок собирается из набора данных: описание без названия и даты
// и пять вопросов к нему. Все факты и верные ответы берутся только из data/*.json.
//
// Блок и ответы лежат в базе, поэтому:
//   - с ноутбука и телефона под одним именем видно одно и то же досье;
//   - повторный ответ на тот же вопрос очков не даёт (первичный ключ block_id + q);
//   - после перезапуска сервера досье и очки на месте.
package main

import (
	"context"
	crand "crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math/rand"
	"net/http"
	"regexp"
	"strings"
	"unicode"

	"github.com/jackc/pgx/v5"
)

const dossierPoints = 10 // очков за верный ответ

type dEvent struct {
	ID        string `json:"id"`
	Year      *int   `json:"year"`
	Start     int    `json:"start"`
	End       int    `json:"end"`
	DateLabel string `json:"date_label"`
	Title     string `json:"title"`
	TitleKK   string `json:"title_kk"`
	Text      string `json:"text"`
	Kind      string `json:"kind"`
	Subject   string `json:"subject"`
	Place     string `json:"place"`
	InENT100  bool   `json:"in_ent_100"`
	Topics    []int  `json:"ent_topics"`
}

type dPerson struct {
	ID      string `json:"id"`
	Name    string `json:"name"`
	Role    string `json:"role"`
	Born    int    `json:"born"`
	Died    int    `json:"died"`
	Approx  bool   `json:"life_is_approximate"`
	Place   string `json:"place"`
	Subject string `json:"subject"`
	Topics  []int  `json:"ent_topics"`
}

type dTopic struct {
	Subject string `json:"subject"`
	N       int    `json:"n"`
	Section string `json:"section"`
	Name    string `json:"name"`
}

type dReign struct {
	PersonID string `json:"person_id"`
	State    string `json:"state"`
	Title    string `json:"title"`
}

var (
	dEvents  []dEvent
	dPeople  []dPerson
	dTopics  = map[int]dTopic{} // темы ЕНТ по истории Казахстана, по номеру
	dReigns  = map[string][]dReign{}
	dTopicNs []int // номера тем 1–52 (53–55 — сами контекстные задания, не период)
)

func readJSON(name string, v any) {
	raw, err := readData(name)
	if err != nil {
		log.Fatal("не нашёл data/"+name+". Скачай history-data.zip со страницы хакатона: ", err)
	}
	if err := json.Unmarshal(raw, v); err != nil {
		log.Fatal("не смог прочитать data/"+name+": ", err)
	}
}

// loadDossierData читает события, людей, темы и правления Казахстана.
func loadDossierData() {
	var evs []dEvent
	var ppl []dPerson
	var tps []dTopic
	var rgs []dReign
	readJSON("events.json", &evs)
	readJSON("people.json", &ppl)
	readJSON("topics.json", &tps)
	readJSON("reigns.json", &rgs)
	for _, t := range tps {
		if t.Subject == "kz" && t.N <= 52 {
			dTopics[t.N] = t
			dTopicNs = append(dTopicNs, t.N)
		}
	}
	for _, e := range evs {
		if e.Subject == "kz" && len(e.Topics) > 0 {
			dEvents = append(dEvents, e)
		}
	}
	for _, p := range ppl {
		if p.Subject == "kz" && len(p.Topics) > 0 {
			dPeople = append(dPeople, p)
		}
	}
	for _, r := range rgs {
		dReigns[r.PersonID] = append(dReigns[r.PersonID], r)
	}
	log.Printf("досье: событий Казахстана %d, личностей %d, тем ЕНТ %d", len(dEvents), len(dPeople), len(dTopics))
}

// ---------- сборка блока ----------

// dQuestion — вопрос с верным ответом. Верный ответ хранится только на сервере.
type dQuestion struct {
	Text    string   `json:"text"`
	Options []string `json:"options"`
	Right   string   `json:"right"`
	Topic   int      `json:"topic"` // тема ЕНТ: по ней видно слабые места
}

// dBlock — одно досье: контекст и вопросы.
type dBlock struct {
	Kind      string      `json:"kind"`    // «Историческая личность» или «Историческое событие»
	Context   []string    `json:"context"` // строки описания без имени и даты
	Questions []dQuestion `json:"questions"`
	Remember  string      `json:"remember"` // что запомнить после блока
	Topic     int         `json:"topic"`
}

// century переводит год в век так, как пишут в учебнике: «XV в.», «V в. до н. э.».
func century(y int) string {
	roman := func(n int) string {
		vals := []int{10, 9, 5, 4, 1}
		syms := []string{"X", "IX", "V", "IV", "I"}
		s := ""
		for i, v := range vals {
			for n >= v {
				s += syms[i]
				n -= v
			}
		}
		return s
	}
	if y <= 0 {
		return roman((-y)/100+1) + " в. до н. э."
	}
	return roman((y-1)/100+1) + " в."
}

// pickOptions даёт 4 варианта: верный и три разных неверных из пула.
var (
	reDay    = regexp.MustCompile(`^\d{1,2} \p{L}+ -?\d{3,4}`)
	reMonth  = regexp.MustCompile(`^\p{L}+ \d{3,4}`)
	reRange  = regexp.MustCompile(`\d{3,4}\s*[–-]\s*\d{3,4}`)
	reDigits = regexp.MustCompile(`\d{3,4}`)
)

// dateKind — вид подписи даты: день, месяц, век, десятилетие, промежуток или год.
func dateKind(l string) string {
	switch {
	case strings.Contains(l, "в.") || strings.Contains(l, "тыс."):
		return "век"
	case strings.Contains(l, "-е"):
		return "десятилетие"
	case reDay.MatchString(l):
		return "день"
	case reMonth.MatchString(l) && !reRange.MatchString(l):
		return "месяц"
	case reRange.MatchString(l):
		return "промежуток"
	case reDigits.MatchString(l):
		return "год"
	}
	return "другое"
}

// sameKindDates — подписи дат других веков; сначала того же вида, что у события.
// Если таких меньше трёх, берём близкие виды (день и месяц, год и промежуток), потом любые.
func sameKindDates(e dEvent) []string {
	k := dateKind(e.DateLabel)
	near := map[string]string{"день": "месяц", "месяц": "день", "год": "промежуток", "промежуток": "год", "век": "десятилетие", "десятилетие": "век"}
	var same, close, any []string
	seen := map[string]bool{e.DateLabel: true}
	for _, o := range dEvents {
		if seen[o.DateLabel] || century(evYear(o)) == century(evYear(e)) {
			continue
		}
		seen[o.DateLabel] = true
		switch dateKind(o.DateLabel) {
		case k:
			same = append(same, o.DateLabel)
		case near[k]:
			close = append(close, o.DateLabel)
		default:
			any = append(any, o.DateLabel)
		}
	}
	if len(same) >= 3 {
		return same
	}
	if len(same)+len(close) >= 3 {
		return append(same, close...)
	}
	return append(append(same, close...), any...)
}

func pickOptions(right string, pool []string) []string {
	seen := map[string]bool{right: true}
	opts := []string{right}
	rand.Shuffle(len(pool), func(i, j int) { pool[i], pool[j] = pool[j], pool[i] })
	for _, p := range pool {
		if len(opts) == 4 {
			break
		}
		if p != "" && !seen[p] {
			seen[p] = true
			opts = append(opts, p)
		}
	}
	rand.Shuffle(len(opts), func(i, j int) { opts[i], opts[j] = opts[j], opts[i] })
	return opts
}

// nearTopics — темы рядом с данной: неверные варианты из соседних тем труднее отбросить.
func nearTopics(n int) []string {
	var out []string
	for _, k := range dTopicNs {
		if k != n && k >= n-6 && k <= n+6 {
			out = append(out, dTopics[k].Name)
		}
	}
	return out
}

// mask прячет в тексте слова из имени или названия, чтобы описание не выдавало ответ.
func mask(text, secret string) string {
	for _, w := range strings.FieldsFunc(secret, func(r rune) bool { return !unicode.IsLetter(r) }) {
		if len([]rune(w)) < 4 {
			continue
		}
		stem := string([]rune(w)[:len([]rune(w))-1]) // «Абылай» прячет и «Абылая»
		lower := strings.ToLower(text)
		for {
			i := strings.Index(lower, strings.ToLower(stem))
			if i < 0 {
				break
			}
			j := i + len(strings.ToLower(stem))
			for j < len(text) {
				r := []rune(text[j:])[0]
				if !unicode.IsLetter(r) {
					break
				}
				j += len(string(r))
			}
			text = text[:i] + "…" + text[j:]
			lower = strings.ToLower(text)
		}
	}
	return text
}

var yearRe = regexp.MustCompile(`\b\d{3,4}\b`)

func maskDates(t, d string) string {
	if d != "" {
		t = mask(t, d)
	}
	return yearRe.ReplaceAllString(t, "…")
}
func topicName(n int) string { return dTopics[n].Name }

// sentence ставит в конце одну точку: «… гг.» не превращается в «… гг..».
func sentence(s string) string { return strings.TrimRight(strings.TrimSpace(s), ".") + "." }

func firstTopic(ts []int) int {
	for _, t := range ts {
		if _, ok := dTopics[t]; ok {
			return t
		}
	}
	return 0
}

// personBlock — «Историческая личность»: по описанию узнать человека и его эпоху.
func personBlock() (dBlock, bool) {
	p := dPeople[rand.Intn(len(dPeople))]
	t := firstTopic(p.Topics)
	if t == 0 || p.Role == "" {
		return dBlock{}, false
	}
	b := dBlock{Kind: "Историческая личность", Topic: t}
	b.Context = append(b.Context, sentence("Этот человек: "+maskDates(mask(p.Role, p.Name), "")))
	reigns := dReigns[p.ID]
	if len(reigns) > 0 && reigns[0].Title != "" {
		title := mask(mask(reigns[0].Title, p.Name), reigns[0].State)
		// Титул, повторяющий роль, ничего не добавляет: «хан Младшего жуза» дважды.
		if !strings.Contains(strings.ToLower(p.Role), strings.ToLower(title)) {
			b.Context = append(b.Context, sentence("Носил титул: "+title))
		}
	}
	// Место показываем, только если в нём нет имени: «Хан … (… …)» ничего не подсказывает.
	// Без титула у личности есть вопрос про место — тогда место в описании не показываем.
	if len(reigns) > 0 && p.Place != "" && mask(p.Place, p.Name) == p.Place {
		b.Context = append(b.Context, sentence("Связан с местом: "+p.Place))
	}
	// Раздел курса — подсказка уровня учебника, тему ЕНТ (вопрос 3) он не выдаёт.
	if sec := dTopics[t].Section; sec != "" {
		b.Context = append(b.Context, sentence("Раздел курса: "+sec))
	}

	var names, centuries, places, states []string
	for _, o := range dPeople {
		names = append(names, o.Name)
		centuries = append(centuries, century((o.Born+o.Died)/2))
		places = append(places, o.Place)
	}
	for _, rs := range dReigns {
		for _, r := range rs {
			states = append(states, r.State)
		}
	}

	b.Questions = append(b.Questions,
		dQuestion{Text: "О ком идёт речь?", Options: pickOptions(p.Name, names), Right: p.Name, Topic: t})
	cent := century((p.Born + p.Died) / 2)
	b.Questions = append(b.Questions,
		dQuestion{Text: "В каком веке жил этот человек?", Options: pickOptions(cent, centuries), Right: cent, Topic: t})
	b.Questions = append(b.Questions,
		dQuestion{Text: "К какой теме ЕНТ относится эта личность?", Options: pickOptions(topicName(t), nearTopics(t)), Right: topicName(t), Topic: t})
	if len(reigns) > 0 {
		b.Questions = append(b.Questions,
			dQuestion{Text: "Каким государством он правил?", Options: pickOptions(reigns[0].State, states), Right: reigns[0].State, Topic: t})
	}
	// Событие из той же темы: связать человека с тем, что тогда происходило.
	var same, other []string
	for _, e := range dEvents {
		if firstTopic(e.Topics) == t {
			same = append(same, e.Title)
		} else {
			other = append(other, e.Title)
		}
	}
	if len(same) > 0 {
		right := same[rand.Intn(len(same))]
		b.Questions = append(b.Questions,
			dQuestion{Text: "Какое событие относится к той же эпохе?", Options: pickOptions(right, other), Right: right, Topic: t})
	}
	if len(b.Questions) < 5 && p.Place != "" {
		b.Questions = append(b.Questions,
			dQuestion{Text: "С каким местом связан этот человек?", Options: pickOptions(p.Place, places), Right: p.Place, Topic: t})
	}
	life := fmt.Sprintf("%d–%d", p.Born, p.Died)
	if p.Approx {
		life = "около " + life
	}
	b.Remember = fmt.Sprintf("%s (%s) — %s. Тема ЕНТ: %s.", p.Name, life, p.Role, topicName(t))
	return b, len(b.Questions) >= 4
}

// eventBlock — «Историческое событие»: по описанию узнать событие, время и место.
func eventBlock() (dBlock, bool) {
	e := dEvents[rand.Intn(len(dEvents))]
	t := firstTopic(e.Topics)
	if t == 0 || e.Text == "" {
		return dBlock{}, false
	}
	b := dBlock{Kind: "Историческое событие", Topic: t}
	b.Context = append(b.Context, mask(maskDates(mask(e.Text, e.Title), e.DateLabel), e.Place))
	if e.Kind != "" {
		b.Context = append(b.Context, "Тип события: "+strings.ToLower(e.Kind)+".")
	}

	var titles, dates, places []string
	for _, o := range dEvents {
		titles = append(titles, o.Title)
		dates = append(dates, o.DateLabel)
		places = append(places, o.Place)
	}
	// Неверные даты — из других веков, чтобы вопрос проверял эпоху, а не угадывание,
	// и того же вида, что верная: иначе «12 апреля 1961» среди «1854» и «1594» выдаёт себя видом.
	otherDates := sameKindDates(e)

	b.Questions = append(b.Questions,
		dQuestion{Text: "О каком событии идёт речь?", Options: pickOptions(e.Title, titles), Right: e.Title, Topic: t})
	b.Questions = append(b.Questions,
		dQuestion{Text: "Когда это произошло?", Options: pickOptions(e.DateLabel, otherDates), Right: e.DateLabel, Topic: t})
	if e.Place != "" {
		b.Questions = append(b.Questions,
			dQuestion{Text: "Где это произошло?", Options: pickOptions(e.Place, places), Right: e.Place, Topic: t})
	}
	b.Questions = append(b.Questions,
		dQuestion{Text: "К какой теме ЕНТ относится событие?", Options: pickOptions(topicName(t), nearTopics(t)), Right: topicName(t), Topic: t})
	// Личность из той же темы.
	var same, other []string
	for _, p := range dPeople {
		if firstTopic(p.Topics) == t {
			same = append(same, p.Name)
		} else {
			other = append(other, p.Name)
		}
	}
	if len(same) > 0 {
		right := same[rand.Intn(len(same))]
		b.Questions = append(b.Questions,
			dQuestion{Text: "Кто из исторических личностей относится к этой эпохе?", Options: pickOptions(right, other), Right: right, Topic: t})
	}
	if len(b.Questions) < 5 {
		b.Questions = append(b.Questions,
			dQuestion{Text: "К какому разделу истории Казахстана относится событие?", Options: pickOptions(dTopics[t].Section, sections()), Right: dTopics[t].Section, Topic: t})
	}
	place := ""
	if e.Place != "" {
		place = ", " + e.Place
	}
	b.Remember = fmt.Sprintf("%s — %s%s. %s", e.DateLabel, e.Title, place, e.Text)
	return b, len(b.Questions) >= 4
}

func sections() []string {
	var out []string
	for _, t := range dTopics {
		out = append(out, t.Section)
	}
	return out
}

func newBlock() dBlock {
	for {
		var b dBlock
		var ok bool
		if rand.Intn(2) == 0 {
			b, ok = personBlock()
		} else {
			b, ok = eventBlock()
		}
		if ok {
			if len(b.Questions) > 5 {
				b.Questions = b.Questions[:5]
			}
			return b
		}
	}
}

func newID() string {
	buf := make([]byte, 8)
	crand.Read(buf)
	return hex.EncodeToString(buf)
}

// ---------- база ----------

func createDossierTables(ctx context.Context) error {
	_, err := db.Exec(ctx, `
		CREATE TABLE IF NOT EXISTS dossier_blocks (
			id         TEXT PRIMARY KEY,
			player     TEXT NOT NULL,
			body       JSONB NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now()
		);
		CREATE INDEX IF NOT EXISTS dossier_blocks_player ON dossier_blocks (player, created_at DESC);
		CREATE TABLE IF NOT EXISTS dossier_answers (
			block_id TEXT NOT NULL REFERENCES dossier_blocks(id),
			q        INT NOT NULL,
			player   TEXT NOT NULL,
			pick     TEXT NOT NULL,
			correct  BOOLEAN NOT NULL,
			topic    INT NOT NULL,
			created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
			PRIMARY KEY (block_id, q)
		);`)
	return err
}

type dAnswer struct {
	Q       int    `json:"q"`
	Pick    string `json:"pick"`
	Correct bool   `json:"correct"`
	Right   string `json:"right"`
}

// dView — то, что видит игрок. Верный ответ есть только у отвеченных вопросов.
type dView struct {
	ID        string    `json:"id"`
	Kind      string    `json:"kind"`
	Context   []string  `json:"context"`
	Questions []dPublic `json:"questions"`
	Answers   []dAnswer `json:"answers"`
	Done      bool      `json:"done"`
	Score     int       `json:"score"`
	Remember  string    `json:"remember,omitempty"`
	Topic     string    `json:"topic,omitempty"`
	Total     int       `json:"total"`
}

type dPublic struct {
	Text    string   `json:"text"`
	Options []string `json:"options"`
}

func loadBlock(ctx context.Context, id string) (string, dBlock, error) {
	var player string
	var raw []byte
	var b dBlock
	err := db.QueryRow(ctx, `SELECT player, body FROM dossier_blocks WHERE id = $1`, id).Scan(&player, &raw)
	if err != nil {
		return "", b, err
	}
	err = json.Unmarshal(raw, &b)
	return player, b, err
}

func viewOf(ctx context.Context, id, player string, b dBlock) (dView, error) {
	v := dView{ID: id, Kind: b.Kind, Context: b.Context, Answers: []dAnswer{}}
	for _, q := range b.Questions {
		v.Questions = append(v.Questions, dPublic{Text: q.Text, Options: q.Options})
	}
	rows, err := db.Query(ctx, `SELECT q, pick, correct FROM dossier_answers WHERE block_id = $1 ORDER BY q`, id)
	if err != nil {
		return v, err
	}
	defer rows.Close()
	for rows.Next() {
		var a dAnswer
		rows.Scan(&a.Q, &a.Pick, &a.Correct)
		if a.Q >= 0 && a.Q < len(b.Questions) {
			a.Right = b.Questions[a.Q].Right
		}
		if a.Correct {
			v.Score++
		}
		v.Answers = append(v.Answers, a)
	}
	v.Done = len(v.Answers) >= len(b.Questions)
	if v.Done {
		v.Remember = b.Remember
		v.Topic = topicName(b.Topic)
	}
	db.QueryRow(ctx, `SELECT points FROM players WHERE name = $1`, player).Scan(&v.Total)
	return v, nil
}

// ---------- адреса ----------

// GET /api/dossier/current — текущее досье игрока.
// Незаконченное досье продолжается: так ноутбук и телефон видят одно и то же.
// С ?fresh=1 начинается новое досье.
func dossierCurrent(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "досье берут методом GET", http.StatusMethodNotAllowed)
		return
	}
	player := requirePlayer(w, r) // только из сессии: чужое имя в адресе ничего не даст
	if player == "" {
		return
	}
	ctx := r.Context()
	var id string
	err := db.QueryRow(ctx,
		`SELECT id FROM dossier_blocks WHERE player = $1 ORDER BY created_at DESC LIMIT 1`, player).Scan(&id)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	if id != "" && r.URL.Query().Get("fresh") == "" {
		_, b, err := loadBlock(ctx, id)
		if err == nil {
			v, err := viewOf(ctx, id, player, b)
			if err == nil {
				writeJSON(w, http.StatusOK, v)
				return
			}
		}
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	if id != "" {
		// Новое досье только после того, как текущее закончено.
		_, b, err := loadBlock(ctx, id)
		if err == nil {
			if v, err := viewOf(ctx, id, player, b); err == nil && !v.Done {
				writeJSON(w, http.StatusOK, v)
				return
			}
		}
	}
	b := newBlock()
	body, _ := json.Marshal(b)
	id = newID()
	if _, err := db.Exec(ctx, `INSERT INTO dossier_blocks (id, player, body) VALUES ($1, $2, $3)`, id, player, body); err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	v, err := viewOf(ctx, id, player, b)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// GET /api/dossier/stats — темы ЕНТ, где игрок ошибается чаще всего.
// Тема попадает в список, если по ней не меньше двух ответов.
func dossierStats(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, "статистику берут методом GET", http.StatusMethodNotAllowed)
		return
	}
	player := requirePlayer(w, r) // только из сессии: чужое имя в адресе ничего не даст
	if player == "" {
		return
	}
	rows, err := db.Query(r.Context(),
		`SELECT topic, COUNT(*), COUNT(*) FILTER (WHERE correct)
		 FROM dossier_answers WHERE player = $1
		 GROUP BY topic HAVING COUNT(*) >= 2
		 ORDER BY COUNT(*) FILTER (WHERE correct)::float / COUNT(*), COUNT(*) DESC
		 LIMIT 5`, player)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	defer rows.Close()
	type Row struct {
		Topic   string `json:"topic"`
		Section string `json:"section"`
		Answers int    `json:"answers"`
		Correct int    `json:"correct"`
	}
	list := []Row{}
	for rows.Next() {
		var n int
		var row Row
		rows.Scan(&n, &row.Answers, &row.Correct)
		row.Topic, row.Section = dTopics[n].Name, dTopics[n].Section
		if row.Correct < row.Answers { // только темы с ошибками
			list = append(list, row)
		}
	}
	writeJSON(w, http.StatusOK, list)
}

// POST /api/dossier/answer — принимает block, q, pick; игрок — из сессии.
// Первый ответ на вопрос записывается и даёт очки, повторный ничего не меняет.
func dossierAnswer(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "ответ отправляют методом POST", http.StatusMethodNotAllowed)
		return
	}
	player := requirePlayer(w, r)
	if player == "" {
		return
	}
	var in struct {
		Block string `json:"block"`
		Q     int    `json:"q"`
		Pick  string `json:"pick"`
	}
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		http.Error(w, "в теле запроса должен быть JSON", http.StatusBadRequest)
		return
	}
	ctx := r.Context()
	owner, b, err := loadBlock(ctx, in.Block)
	if err != nil || owner != player || in.Q < 0 || in.Q >= len(b.Questions) {
		http.Error(w, "нужны block (твоё досье), q и pick", http.StatusBadRequest)
		return
	}
	q := b.Questions[in.Q]
	valid := false
	for _, o := range q.Options {
		valid = valid || o == in.Pick
	}
	if !valid {
		http.Error(w, "pick должен быть одним из вариантов", http.StatusBadRequest)
		return
	}
	correct := in.Pick == q.Right

	// Запись ответа и очки — одна транзакция. ON CONFLICT DO NOTHING:
	// если на вопрос уже ответили (второе устройство, повторный запрос), строка не вставится
	// и очки не начислятся.
	tx, err := db.Begin(ctx)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx,
		`INSERT INTO dossier_answers (block_id, q, player, pick, correct, topic) VALUES ($1, $2, $3, $4, $5, $6)
		 ON CONFLICT (block_id, q) DO NOTHING`, in.Block, in.Q, player, in.Pick, correct, q.Topic)
	if err == nil && tag.RowsAffected() == 1 {
		points := 0
		if correct {
			points = dossierPoints
		}
		_, err = tx.Exec(ctx,
			`INSERT INTO players (name, points, answers) VALUES ($1, $2, 1)
			 ON CONFLICT (name) DO UPDATE SET points = players.points + $2, answers = players.answers + 1`,
			player, points)
		if err == nil {
			_, err = tx.Exec(ctx,
				`INSERT INTO answers (player, game, question, correct, points) VALUES ($1, 'dossier', $2, $3, $4)`,
				player, fmt.Sprintf("%s#%d", in.Block, in.Q), correct, points)
		}
	}
	if err == nil {
		err = tx.Commit(ctx)
	}
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	v, err := viewOf(ctx, in.Block, player, b)
	if err != nil {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, v)
}

// GET /api/player?name=Имя — очки и число ответов одного игрока (нужно для проверки под нагрузкой).
func playerInfo(w http.ResponseWriter, r *http.Request) {
	name := cleanName(r.URL.Query().Get("name"))
	var pts, answers int
	err := db.QueryRow(r.Context(), `SELECT points, answers FROM players WHERE name = $1`, name).Scan(&pts, &answers)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		log.Println("ошибка базы:", err)
		http.Error(w, "ошибка сервера", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"name": name, "points": pts, "answers": answers})
}
