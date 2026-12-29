package routes

import (
	"go.laravel.com/config"
	"go.laravel.com/routing"

	"app/handlers/orders"
)

func Web(route *routing.Router, cfg *config.Config) {
	route.Get("/", orders.Create).Name("orders.create")
	route.Get("/orders", orders.Index).Name("orders.index")
	route.Post("/orders", orders.Store).Name("orders.store")
	route.Patch("/orders/{id}", orders.Update).Name("orders.update")
}
