//! Prototype (docs/server-languages-study.md). A cdylib with rquickjs 0.15; wcs-render.js comes from ../renderer/build.mjs.
//! server-lite in QuickJS behind a C ABI: one renderer per thread.
use rquickjs::{Context, Function, Object, Runtime};
use std::{cell::RefCell, ffi::{CStr, CString, c_char}};

pub struct Renderer { _rt: Runtime, cx: Context }

impl Renderer {
    pub fn new(files: &str) -> rquickjs::Result<Self> {
        let rt = Runtime::new()?;
        rt.set_max_stack_size(4 << 20);
        let cx = Context::full(&rt)?;
        cx.with(|c| c.eval::<(), _>(include_str!("wcs-render.js")))?;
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

thread_local!(static R: RefCell<Option<Renderer>> = const { RefCell::new(None) });

/// `files` (JSON, path -> source of the state files) is read by the first call of the thread.
/// Returns the HTML, or "\u{1}" and the reason. Free it with `wcs_free`.
/// # Safety
/// The five arguments are NUL-terminated UTF-8.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn wcs_render(files: *const c_char, template: *const c_char, url: *const c_char, data: *const c_char, slots: *const c_char) -> *mut c_char {
    let s = |p| unsafe { CStr::from_ptr(p) }.to_string_lossy();
    let out = R.with_borrow_mut(|r| {
        if r.is_none() { *r = Some(Renderer::new(&s(files)).map_err(|e| e.to_string())?); }
        r.as_ref().unwrap().render(&s(template), &s(url), &s(data), &s(slots))
    });
    CString::new(out.unwrap_or_else(|e: String| format!("\u{1}{e}")).replace('\0', "")).unwrap().into_raw()
}
/// # Safety
/// `p` came from `wcs_render`.
#[unsafe(no_mangle)]
pub unsafe extern "C" fn wcs_free(p: *mut c_char) { drop(unsafe { CString::from_raw(p) }) }
