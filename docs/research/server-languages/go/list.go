// Prototype (docs/server-languages-study.md): part of a net/http app that has `files`, `page`, `render` and `orderRow`.
package main

import (
	_ "embed"
	"encoding/json"
	"html/template"
	"log"
	"net/http"
	"os"
	"regexp"
	"runtime"
	"strings"

	"github.com/dop251/goja"
)

// The three ways to put the list on the page, by LIST: "" (wcstack draws it in the browser), "markup" (the templates
// draw the rows too, enable-ssr="markup-1") and "engine" (server-lite draws them, in goja).
var ordersPage, markupPage, enginePage = page("orders.html"), page("orders-markup.html"), template.Must(page("orders.html").New("x").Parse(`{{define "body"}}{{.}}{{end}}`)).Lookup("layout.html")

type list struct{ Rows []orderRow }

func (list) Blank() orderRow { return orderRow{} }
func (list) Empty() list     { return list{} }
func (l list) Seed() any     { return map[string]any{"orders": l.Rows} }
func (l list) Waiting() (n int) {
	for _, o := range l.Rows {
		if !o.Collected {
			n++
		}
	}
	return n
}

func renderList(w http.ResponseWriter, r *http.Request, rows []orderRow) {
	seed := map[string]any{"orders": rows}
	switch os.Getenv("LIST") {
	case "markup":
		render(w, http.StatusOK, markupPage, list{rows})
	case "engine":
		html, err := draw(r, seed)
		if err != nil { // the page as it was: the browser draws the list
			log.Print("renderer: ", err)
			render(w, http.StatusOK, ordersPage, seed)
			return
		}
		render(w, http.StatusOK, enginePage, template.HTML(html))
	default:
		render(w, http.StatusOK, ordersPage, seed)
	}
}

//go:embed wcs-render.js
var rendererSource string

type renderer struct {
	vm   *goja.Runtime
	call goja.Callable
}

// An engine is used by one goroutine at a time: a pool of them, filled as they are needed.
var idle = make(chan *renderer, runtime.GOMAXPROCS(0))
var program = goja.MustCompile("wcs-render.js", rendererSource, false)

// The body of orders.html as wcstack's own template: the same text for every request.
var body = func() string {
	text, _ := files.ReadFile("templates/orders.html")
	s := regexp.MustCompile(`(?s)\{\{define "body"\}\}\{\{template "seed" \.\}\}(.*)\{\{end\}\}`).FindSubmatch(text)[1]
	return `<wcs-state mount="page" state="seed"></wcs-state>` + strings.Replace(string(s), `src="/orders.js"`, `src="/orders.js" enable-ssr`, 1)
}()

func newRenderer() (*renderer, error) {
	vm := goja.New()
	if _, err := vm.RunProgram(program); err != nil {
		return nil, err
	}
	state, _ := files.ReadFile("static/orders.js")
	sources, _ := json.Marshal(map[string]string{"/orders.js": string(state)})
	load, _ := goja.AssertFunction(vm.Get("wcsFiles"))
	if _, err := load(goja.Undefined(), vm.ToValue(string(sources))); err != nil {
		return nil, err
	}
	call, _ := goja.AssertFunction(vm.Get("wcsRender"))
	return &renderer{vm, call}, nil
}

func draw(r *http.Request, seed any) (string, error) {
	var e *renderer
	select {
	case e = <-idle:
	default:
		var err error
		if e, err = newRenderer(); err != nil {
			return "", err
		}
	}
	defer func() {
		select {
		case idle <- e:
		default:
		}
	}()
	data, _ := json.Marshal(seed)
	if _, err := e.call(goja.Undefined(), e.vm.ToValue(body), e.vm.ToValue("http://"+r.Host+r.URL.Path), e.vm.ToValue(string(data)), e.vm.ToValue("{}")); err != nil {
		return "", err
	}
	result := e.vm.Get("wcsResult").ToObject(e.vm)
	if message := result.Get("error").String(); message != "" || !result.Get("done").ToBoolean() {
		return "", &drawError{message}
	}
	return result.Get("html").String(), nil
}

type drawError struct{ message string }

func (e *drawError) Error() string { return "the page was not drawn: " + e.message }
