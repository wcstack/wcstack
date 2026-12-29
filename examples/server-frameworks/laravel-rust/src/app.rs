use laravel::foundation::ApplicationBuilder;
use laravel::prelude::*;

use crate::routes;

pub fn configure() -> ApplicationBuilder {
    Application::configure()
        .with_routing(|routing, _| {
            routing.web(routes::web::routes);
        })
        .with_views(|views, _| {
            views.minijinja(|environment| {
                environment.add_filter("comma", |n: u32| {
                    let mut s = n.to_string();
                    let mut i = s.len();
                    while i > 3 {
                        i -= 3;
                        s.insert(i, ',');
                    }
                    s
                });
            });
        })
}
