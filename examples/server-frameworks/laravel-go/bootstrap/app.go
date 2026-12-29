package bootstrap

import (
	"context"
	"html/template"

	laravel "go.laravel.com"
	"go.laravel.com/number"

	"app/resources"
	"app/routes"
)

func Options() laravel.Options {
	return laravel.Options{
		Routes: laravel.Routes{Web: routes.Web},
		Views:  resources.Views,
		ViewFuncs: func(context.Context) template.FuncMap {
			return template.FuncMap{
				"comma": func(n int) string { return number.Format(n) },
			}
		},
	}
}
