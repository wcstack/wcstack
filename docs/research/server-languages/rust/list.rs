//! Prototype (docs/server-languages-study.md): src/list.rs of the order app on Laravel Rust 0.7.0.
use std::cell::RefCell;

use laravel::prelude::*;
use laravel::view::{Html, View};
use serde_json::{Value, json};

use crate::renderer::Renderer;

/// The three ways to put the list on the page, by LIST: "" (wcstack draws it in the browser), "markup" (the views draw
/// the rows too, enable-ssr="markup-1") and "engine" (server-lite draws them, in QuickJS).
pub async fn show(orders: Vec<Value>, waiting: usize, url: String, csrf: String) -> View {
    let seed = json!({ "orders": orders });
    match std::env::var("LIST").as_deref() {
        Ok("markup") => return view("orders.markup", data! { orders, waiting, seed }),
        Ok("engine") => {
            let (data, slots) = (seed.to_string(), json!({ "csrf": csrf }).to_string());
            // A JS engine is slow next to the rest: off the async threads. Each blocking thread keeps its own engine.
            match tokio::task::spawn_blocking(move || draw(&url, &data, &slots)).await.unwrap_or_else(|e| Err(e.to_string())) {
                Ok(html) => return view("orders.engine", ()).with_html("html", Html::raw(html)),
                Err(error) => eprintln!("renderer: {error}"), // the page as it was: the browser draws the list
            }
        }
        _ => {}
    }
    view("orders.index", data! { seed })
}

thread_local!(static ENGINE: RefCell<Option<Renderer>> = const { RefCell::new(None) });

fn draw(url: &str, data: &str, slots: &str) -> Result<String, String> {
    ENGINE.with_borrow_mut(|engine| {
        if engine.is_none() {
            let files = json!({ "/orders.js": include_str!("../public/orders.js") }).to_string();
            *engine = Some(Renderer::new(&files).map_err(|e| e.to_string())?);
        }
        // The list's view as wcstack's own template: the same text for every request
        let body = format!(r#"<wcs-state mount="page" state="seed"></wcs-state>{}"#, include_str!("../resources/views/orders/_list.html"))
            .replacen(r#"src="/orders.js""#, r#"src="/orders.js" enable-ssr"#, 1)
            .replace("{{ csrf_token() }}", "%%csrf%%");
        engine.as_ref().unwrap().render(&body, url, data, slots)
    })
}
