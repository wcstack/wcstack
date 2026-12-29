package orders

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"go.laravel.com/urls"
	"go.laravel.com/validation/rule"
	"go.laravel.com/web"
)

type Product struct {
	ID, Name     string
	Price, Stock int
}

var menu = []Product{
	{"ethiopia", "Ethiopia Yirgacheffe", 1380, 5},
	{"brazil", "Brazil Santos", 980, 8},
	{"decaf", "Decaf Colombia", 1200, 3},
}

// The names of the JSON are written here: without the tags the page's state would get `ID` and `Total`.
type Order struct {
	ID        int    `json:"id"`
	Name      string `json:"name"`
	Summary   string `json:"summary"`
	Total     int    `json:"total"`
	Collected bool   `json:"collected"`
	URL       string `json:"url,omitempty"`
}

type Item struct {
	Product
	Quantity int
}

func (i Item) Subtotal() int { return i.Price * i.Quantity }

type createPage struct {
	Items []Item
	Total int
	Seed  any
}

func Create(r *web.Request) *web.Response {
	// After a failed validation Laravel sends the browser back here, with what was entered as the old input
	entered := []any{}
	if old, ok := r.Session().OldInput("quantities"); ok {
		entered, _ = old.([]any)
	}
	page, seed := createPage{}, []map[string]any{}
	for i, product := range menu {
		item := Item{Product: product}
		if i < len(entered) {
			item.Quantity, _ = strconv.Atoi(fmt.Sprint(entered[i]))
		}
		page.Items = append(page.Items, item)
		page.Total += item.Subtotal()
		// `subtotal` is a getter of order.js
		seed = append(seed, map[string]any{"id": item.ID, "price": item.Price, "quantity": item.Quantity})
	}
	page.Seed = map[string]any{"items": seed}
	return web.View("orders.create", page)
}

func Store(r *web.Request) *web.Response {
	var form struct {
		Name       string `json:"name"`
		Quantities []int  `json:"quantities"` // in the order of the menu
	}
	const inStock = "Choose a quantity we have in stock."
	err := r.ValidateInto(&form,
		rule.Field(&form.Name,
			rule.Required.Message("Enter your name, in 50 characters or fewer."),
			rule.Max(50).Message("Enter your name, in 50 characters or fewer.")),
		rule.Field(&form.Quantities, rule.Size(len(menu)), rule.Each(rule.Min(0).Message(inStock)).Invalid(inStock)),
	)
	if err != nil {
		return web.Fail(err)
	}

	lines, total := []string{}, 0
	for i, product := range menu {
		n := form.Quantities[i]
		if n > product.Stock {
			return web.Invalid(fmt.Sprintf("quantities.%d", i), inStock)
		}
		if n > 0 {
			lines = append(lines, fmt.Sprintf("%d × %s", n, product.Name))
			total += n * product.Price // the price is the server's: the total the page showed is not sent
		}
	}
	if len(lines) == 0 {
		return web.Invalid("quantities", "Choose at least one bag.")
	}

	list, id := saved(r), 1
	if len(list) > 0 {
		id = list[0].ID + 1
	}
	list = append([]Order{{ID: id, Name: form.Name, Summary: strings.Join(lines, ", "), Total: total}}, list...)
	r.Session().Put("orders", list[:min(len(list), 10)])
	return web.Redirect("/orders")
}

func Index(r *web.Request) *web.Response {
	list := saved(r)
	for i := range list {
		link, err := urls.Route(r, "orders.update", "id", list[i].ID)
		if err != nil {
			return web.Fail(err)
		}
		list[i].URL = link
	}
	return web.View("orders.index", map[string]any{"Seed": map[string]any{"orders": list}})
}

func Update(r *web.Request) *web.Response {
	id, err := r.PathInt("id")
	if err != nil {
		return web.Fail(err)
	}
	list := saved(r)
	for i := range list {
		if int64(list[i].ID) != id {
			continue
		}
		var body struct {
			Collected *bool `json:"collected"`
		}
		if err := r.ValidateInto(&body, rule.Field(&body.Collected, rule.Required)); err != nil {
			return web.Fail(err)
		}
		list[i].Collected = *body.Collected
		r.Session().Put("orders", list)
		return web.JSON(map[string]any{"id": id, "collected": *body.Collected})
	}
	return web.Abort(http.StatusNotFound)
}

// A visitor's orders are in the session, so that the example needs no database.
func saved(r *web.Request) []Order {
	return r.Session().ValueOr("orders", []Order{}) // not nil: a nil slice is `null` in the page's JSON
}
