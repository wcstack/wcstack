use laravel::prelude::*;
use laravel::validation::invalid;
use laravel::view::View;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

struct Product { id: &'static str, name: &'static str, price: u32, stock: u32 }

const MENU: [Product; 3] = [
    Product { id: "ethiopia", name: "Ethiopia Yirgacheffe", price: 1380, stock: 5 },
    Product { id: "brazil", name: "Brazil Santos", price: 980, stock: 8 },
    Product { id: "decaf", name: "Decaf Colombia", price: 1200, stock: 3 },
];

#[derive(Clone, Serialize, Deserialize)]
struct Order { id: u32, name: String, summary: String, total: u32, collected: bool }

pub async fn create(request: Request) -> View {
    // After a failed validation Laravel sends the browser back here, with what was entered as the old input
    let entered: Vec<Value> = request.old("quantities").unwrap_or_default();
    let items: Vec<Value> = MENU.iter().enumerate().map(|(i, p)| {
        let quantity: u32 = match entered.get(i) {
            Some(Value::String(text)) => text.parse().unwrap_or(0),
            Some(value) => value.as_u64().unwrap_or(0) as u32,
            None => 0,
        };
        json!({ "id": p.id, "name": p.name, "price": p.price, "stock": p.stock, "quantity": quantity, "subtotal": u64::from(p.price) * u64::from(quantity) })
    }).collect();
    let total: u64 = items.iter().filter_map(|item| item["subtotal"].as_u64()).sum();
    // `subtotal` is a getter of order.js
    let seed = json!({ "items": items.iter().map(|i| json!({ "id": i["id"], "price": i["price"], "quantity": i["quantity"] })).collect::<Vec<_>>() });
    view("orders.create", data! { items, total, seed })
}

#[laravel::input]
#[validate(anyone)]
pub struct StoreOrder {
    #[validate(required.message("Enter your name, in 50 characters or fewer."), max_length(50).message("Enter your name, in 50 characters or fewer."))]
    name: String,
    /// In the order of the menu.
    #[validate(min_items(3), max_items(3), each().invalid("Choose a quantity we have in stock."))]
    quantities: Vec<Option<u32>>,
}

pub async fn store(session: Session, Valid(form): Valid<StoreOrder>) -> laravel::Result<Redirect> {
    let (mut lines, mut total) = (vec![], 0);
    for (i, product) in MENU.iter().enumerate() {
        let n = form.quantities[i].unwrap_or(0);
        if n > product.stock {
            invalid!(format!("quantities.{i}") => "Choose a quantity we have in stock.");
        }
        if n > 0 {
            lines.push(format!("{n} × {}", product.name));
            total += n * product.price; // the price is the server's: the total the page showed is not sent
        }
    }
    if lines.is_empty() {
        invalid!("quantities" => "Choose at least one bag.");
    }
    let mut orders = saved(&session);
    let id = orders.first().map_or(1, |order| order.id + 1);
    orders.insert(0, Order { id, name: form.name, summary: lines.join(", "), total, collected: false });
    orders.truncate(10);
    session.put("orders", orders);
    Ok(Redirect::to("/orders"))
}

pub async fn index(session: Session) -> View {
    // An order as the page's state reads it
    let orders: Vec<Value> = saved(&session).iter().map(|order| {
        let mut row = json!(order);
        row["url"] = json!(format!("/orders/{}", order.id));
        row
    }).collect();
    let seed = json!({ "orders": orders });
    view("orders.index", data! { seed })
}

#[laravel::input]
#[validate(anyone)]
pub struct Change { collected: bool }

pub async fn update(session: Session, Params(id): Params<u32>, Valid(change): Valid<Change>) -> laravel::Result<Json<Value>> {
    let mut orders = saved(&session);
    orders.iter_mut().find(|order| order.id == id).or_abort(404)?.collected = change.collected;
    session.put("orders", orders);
    Ok(Json(json!({ "id": id, "collected": change.collected })))
}

/// A visitor's orders are in the session, so that the example needs no database.
fn saved(session: &Session) -> Vec<Order> {
    session.get("orders").unwrap_or_default()
}
