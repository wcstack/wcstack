// Prototype (docs/server-languages-study.md): handlers/orders/list.go of the order app on Laravel Go 0.7.0. wcs-render.js comes from ../renderer/build.mjs.

package orders

import (
	"encoding/json"
	"fmt"
	"html/template"
	"io/fs"
	"log/slog"
	"os"
	"regexp"
	"runtime"
	"strings"

	"github.com/dop251/goja"
	"go.laravel.com/web"

	"app/resources"
)

// List is what the views of the list read.
type List struct{ Rows []Order }

func (List) Blank() Order { return Order{} }
func (List) Empty() List  { return List{} }
func (l List) Seed() any  { return map[string]any{"orders": l.Rows} }
func (l List) Waiting() (n int) {
	for _, order := range l.Rows {
		if !order.Collected {
			n++
		}
	}
	return n
}

// The three ways to put the list on the page, by LIST: "" (wcstack draws it in the browser), "markup" (the views draw
// the rows too, enable-ssr="markup-1") and "engine" (server-lite draws them, in goja).
func show(r *web.Request, list List) *web.Response {
	switch os.Getenv("LIST") {
	case "markup":
		return web.View("orders.markup", list)
	case "engine":
		html, err := draw(r, list.Seed())
		if err == nil {
			return web.View("orders.engine", template.HTML(html))
		}
		slog.ErrorContext(r, "renderer", "error", err) // the page as it was: the browser draws the list
	}
	return web.View("orders.index", list)
}

type renderer struct {
	vm   *goja.Runtime
	call goja.Callable
}

// An engine is used by one goroutine at a time: a pool of them, filled as they are needed.
var idle = make(chan *renderer, runtime.GOMAXPROCS(0))

var source, _ = os.ReadFile("renderer/wcs-render.js")
var program = goja.MustCompile("wcs-render.js", string(source), false)

// The content of orders/index.html as wcstack's own template: the same text for every request.
var body = func() string {
	text, _ := fs.ReadFile(resources.Views, "orders/index.html")
	s := string(regexp.MustCompile(`(?s)\{\{define "content"\}\}\{\{template "seed" \.Seed\}\}(.*)\{\{end\}\}`).FindSubmatch(text)[1])
	s = strings.Replace(s, `src="/orders.js"`, `src="/orders.js" enable-ssr`, 1)
	return `<wcs-state mount="page" state="seed"></wcs-state>` + strings.ReplaceAll(s, "{{csrfToken}}", "%%csrf%%")
}()

func newRenderer() (*renderer, error) {
	vm := goja.New()
	if _, err := vm.RunProgram(program); err != nil {
		return nil, err
	}
	state, err := os.ReadFile("public/orders.js")
	if err != nil {
		return nil, err
	}
	sources, _ := json.Marshal(map[string]string{"/orders.js": string(state)})
	load, _ := goja.AssertFunction(vm.Get("wcsFiles"))
	if _, err := load(goja.Undefined(), vm.ToValue(string(sources))); err != nil {
		return nil, err
	}
	call, _ := goja.AssertFunction(vm.Get("wcsRender"))
	return &renderer{vm, call}, nil
}

func draw(r *web.Request, seed any) (string, error) {
	var e *renderer
	select {
	case e = <-idle:
	default:
		var err error
		if e, err = newRenderer(); err != nil {
			return "", err
		}
	}
	data, _ := json.Marshal(seed)
	slots, _ := json.Marshal(map[string]string{"csrf": r.Session().Token()})
	if _, err := e.call(goja.Undefined(), e.vm.ToValue(body), e.vm.ToValue(r.FullURL()), e.vm.ToValue(string(data)), e.vm.ToValue(string(slots))); err != nil {
		return "", err
	}
	result := e.vm.Get("wcsResult").ToObject(e.vm)
	done, message, html := result.Get("done").ToBoolean(), result.Get("error").String(), result.Get("html").String()
	select {
	case idle <- e:
	default:
	}
	if message != "" || !done {
		return "", fmt.Errorf("the page was not drawn: %s", message)
	}
	return html, nil
}
