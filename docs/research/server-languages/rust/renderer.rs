//! Prototype (docs/server-languages-study.md): server-lite in QuickJS. wcs-render.js comes from ../renderer/build.mjs.

use rquickjs::{Context, Function, Object, Runtime};

pub struct Renderer { _rt: Runtime, cx: Context }

impl Renderer {
    pub fn new(files: &str) -> rquickjs::Result<Self> {
        let rt = Runtime::new()?;
        rt.set_max_stack_size(4 << 20);
        let cx = Context::full(&rt)?;
        cx.with(|c| c.eval::<(), _>(include_str!("../renderer/wcs-render.js")))?;
        cx.with(|c| c.globals().get::<_, Function>("wcsFiles")?.call::<_, ()>((files,)))?;
        Ok(Self { _rt: rt, cx })
    }
    pub fn render(&self, template: &str, url: &str, data: &str, slots: &str) -> Result<String, String> {
        let e = |e: rquickjs::Error| e.to_string();
        self.cx.with(|c| {
            let f: Function = c.globals().get("wcsRender")?;
            f.call::<_, ()>((template, url, data, slots))
        }).map_err(e)?;
        self.cx.with(|c| c.drain_jobs().map_err(|_| "job failed".to_string()))?;
        self.cx.with(|c| {
            let r: Object = c.globals().get("wcsResult").map_err(e)?;
            if !r.get::<_, bool>("done").map_err(e)? { return Err("the render did not end".into()); }
            let err: String = r.get("error").map_err(e)?;
            if err.is_empty() { r.get("html").map_err(e) } else { Err(err) }
        })
    }
}

