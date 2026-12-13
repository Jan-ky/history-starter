// Всё приложение — в одном файле программы: страницы из web и набор данных из data
// вшиваются в бинарник при сборке, поэтому на хостинге рядом ничего класть не нужно.
// Если папки есть на диске (обычный go run), читаем с диска.
package main

import (
	"embed"
	"io/fs"
	"net/http"
	"os"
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

// webFiles отдаёт страницы из папки web.
func webFiles() http.Handler {
	if _, err := os.Stat("web/index.html"); err == nil {
		return http.FileServer(http.Dir("web"))
	}
	sub, err := fs.Sub(bundled, "web")
	if err != nil {
		panic(err)
	}
	return http.FileServerFS(sub)
}
