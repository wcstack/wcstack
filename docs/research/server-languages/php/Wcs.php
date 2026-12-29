<?php

namespace App;

use FFI;
use RuntimeException;

/** Prototype (docs/server-languages-study.md). Needs ffi.enable=1 and the library built from ../rust. Draws a page's lists in this process: server-lite in QuickJS, behind a C function (one engine per thread). */
class Wcs
{
    private static ?FFI $lib = null;

    public static function render(string $template, string $url, mixed $data, array $slots = []): string
    {
        self::$lib ??= FFI::cdef(
            'char *wcs_render(const char *files, const char *tpl, const char *url, const char *data, const char *slots); void wcs_free(char *p);',
            base_path('renderer/libwcsr.so'),
        );
        $files = json_encode(['/orders.js' => file_get_contents(public_path('orders.js'))], JSON_THROW_ON_ERROR);
        $flags = JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES;
        $out = self::$lib->wcs_render($files, $template, $url, json_encode($data, $flags), json_encode((object) $slots, $flags));
        $html = FFI::string($out);
        self::$lib->wcs_free($out);

        return $html[0] === "\x01" ? throw new RuntimeException('The page was not drawn: '.substr($html, 1)) : $html;
    }
}
