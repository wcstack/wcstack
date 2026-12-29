use laravel::prelude::*;

use crate::http::handlers::orders;

pub fn routes(route: &mut Router) {
    route.get("/", orders::create);
    route.get("/orders", orders::index);
    route.post("/orders", orders::store);
    route.patch("/orders/{id}", orders::update);
}
