// Проверка счёта под нагрузкой. Сервер должен быть запущен.
//
//	go run ./tools/loadtest                       (сервер на http://localhost:8080)
//	go run ./tools/loadtest http://localhost:8090
//
// Три проверки:
//  1. 100 одинаковых ответов на один вопрос досье одновременно — очки начислены один раз.
//  2. 100 разных ответов в «Что было раньше?» одновременно — ровно 100 ответов в таблице.
//  3. 100 повторов одного прохождения «Видения» — очки начислены один раз.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"math/rand"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"sync"
)

var base = "http://localhost:8080"

// client — браузер одного тестового игрока: хранит cookie сессии.
var client *http.Client

// login регистрирует тестового игрока и делает его текущим.
func login(name string) error {
	jar, _ := cookiejar.New(nil)
	client = &http.Client{Jar: jar}
	return post("/api/auth/register", map[string]string{"name": name, "password": "test-pass-" + name}, nil)
}

func get(path string, out any) error {
	res, err := client.Get(base + path)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("%s: код %d", path, res.StatusCode)
	}
	return json.NewDecoder(res.Body).Decode(out)
}

func post(path string, body any, out any) error {
	raw, _ := json.Marshal(body)
	res, err := client.Post(base+path, "application/json", bytes.NewReader(raw))
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != 200 {
		return fmt.Errorf("%s: код %d", path, res.StatusCode)
	}
	if out == nil {
		return nil
	}
	return json.NewDecoder(res.Body).Decode(out)
}

func points(player string) (pts, answers int) {
	var p struct {
		Points  int `json:"points"`
		Answers int `json:"answers"`
	}
	get("/api/player?name="+url.QueryEscape(player), &p)
	return p.Points, p.Answers
}

func parallel(n int, f func(i int) error) int {
	var wg sync.WaitGroup
	var mu sync.Mutex
	fails := 0
	for i := 0; i < n; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			if err := f(i); err != nil {
				mu.Lock()
				fails++
				mu.Unlock()
			}
		}(i)
	}
	wg.Wait()
	return fails
}

func check(ok bool, text string) bool {
	mark := "OK  "
	if !ok {
		mark = "FAIL"
	}
	fmt.Println(mark, text)
	return ok
}

func main() {
	if len(os.Args) > 1 {
		base = os.Args[1]
	}
	all := true
	tag := fmt.Sprintf("%04d", rand.Intn(10000))

	// 1. Досье: один и тот же ответ сто раз одновременно.
	p1 := "нагрузка-досье-" + tag
	if err := login(p1); err != nil {
		fmt.Println("сервер не отвечает:", err)
		os.Exit(1)
	}
	var d struct {
		ID        string `json:"id"`
		Questions []struct {
			Options []string `json:"options"`
		} `json:"questions"`
	}
	if err := get("/api/dossier/current", &d); err != nil {
		fmt.Println("сервер не отвечает:", err)
		os.Exit(1)
	}
	pick := d.Questions[0].Options[0]
	fails := parallel(100, func(int) error {
		return post("/api/dossier/answer", map[string]any{"block": d.ID, "q": 0, "pick": pick}, nil)
	})
	pts, n := points(p1)
	all = check(fails == 0 && n == 1 && (pts == 0 || pts == 10),
		fmt.Sprintf("досье: 100 одинаковых ответов → записан %d ответ, очков %d (ждём 1 ответ, 0 или 10 очков), ошибок запросов %d", n, pts, fails)) && all

	// 2. «Что было раньше?»: сто разных ответов одновременно.
	p2 := "нагрузка-раньше-" + tag
	login(p2)
	fails = parallel(100, func(int) error {
		var q struct {
			QID  string `json:"qid"`
			A, B struct {
				ID string `json:"id"`
			}
		}
		if err := get("/api/order/question", &q); err != nil {
			return err
		}
		return post("/api/order/answer", map[string]any{"qid": q.QID, "pick": q.A.ID}, nil)
	})
	_, n = points(p2)
	all = check(fails == 0 && n == 100,
		fmt.Sprintf("«Что было раньше?»: 100 одновременных ответов → в таблице %d (ждём 100), ошибок запросов %d", n, fails)) && all

	// 3. «Видение»: одно прохождение отправлено сто раз.
	p3 := "нагрузка-видение-" + tag
	login(p3)
	run := "run-" + tag + "-loadtest"
	fails = parallel(100, func(int) error {
		return post("/api/vision/result", map[string]any{"vision": "khanate", "run": run, "mistakes": 1}, nil)
	})
	pts, n = points(p3)
	all = check(fails == 0 && n == 1 && pts == 85,
		fmt.Sprintf("«Видение»: 100 повторов прохождения → очков %d, записей %d (ждём 85 и 1), ошибок запросов %d", pts, n, fails)) && all

	fmt.Println("Тестовые игроки называются «нагрузка-…»: их видно в таблице лидеров.")
	if !all {
		os.Exit(1)
	}
}
