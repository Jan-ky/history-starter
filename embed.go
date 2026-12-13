// Всё приложение — в одном файле программы: страницы из web и набор данных из data
// вшиваются в бинарник при сборке, поэтому на хостинге рядом ничего класть не нужно.
// Если папки есть на диске (обычный go run), читаем с диска.
package main

import (
	"embed"
	"io/fs"
	"net/http"
	"os"
	"path"
)

//go:embed web data
var bundled embed.FS

// readData читает файл набора: сначала с диска, потом из вшитой копии.
func readData(name string) ([]byte, error) {
	if raw, err := os.ReadFile("data/" + name); err == nil {
		return raw, nil
	}
	return bundled.ReadFile("data/" + name)
}

// webFiles отдаёт страницы из папки web. Картинки, стили и скрипты кэшируются:
// браузер берёт их у себя, а CDN Vercel — у себя (кэш CDN сбрасывается при каждом деплое).
// HTML кэшируется коротко, чтобы новая версия доходила сразу.
func webFiles() http.Handler {
	var files http.Handler
	if _, err := os.Stat("web/index.html"); err == nil {
		files = http.FileServer(http.Dir("web"))
	} else {
		sub, err := fs.Sub(bundled, "web")
		if err != nil {
			panic(err)
		}
		files = http.FileServerFS(sub)
	}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch path.Ext(r.URL.Path) {
		case ".jpg", ".png", ".webp", ".svg", ".glb", ".hdr":
			w.Header().Set("Cache-Control", "public, max-age=3600, s-maxage=86400, stale-while-revalidate=86400")
		case ".css", ".js":
			// Браузер перепроверяет через минуту, чтобы после деплоя не смешать новый HTML со старым скриптом.
			w.Header().Set("Cache-Control", "public, max-age=60, s-maxage=86400, stale-while-revalidate=600")
		default:
			w.Header().Set("Cache-Control", "public, max-age=0, s-maxage=60, stale-while-revalidate=600")
		}
		files.ServeHTTP(w, r)
	})
}
