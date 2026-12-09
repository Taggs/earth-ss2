//! Screen Saver Settings preview (`/p <hwnd>`).
//!
//! Windows asks the screensaver to draw into the little monitor in the Screen Saver
//! Settings dialog by passing that window's handle. Rather than start a WebView every
//! time the dialog opens, we paint a static thumbnail of the globe (embedded with
//! `include_bytes!`, so the System32 `.scr` copy needs no `data/` lookup) with plain GDI
//! into a child window, and exit when Windows destroys it (dialog closed, or another
//! screensaver picked). Regenerate the image with `scripts/gen-preview-png.ps1`.

/// Parse the parent window handle from `/p <hwnd>` / `/p:<hwnd>` (also `-p`, any case).
/// `args` excludes the program name. None if there is no `/p` flag or the handle is
/// missing, non-numeric or zero.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn parse_preview_hwnd<S: AsRef<str>>(args: &[S]) -> Option<isize> {
    let mut iter = args.iter().map(|a| a.as_ref().trim());
    while let Some(arg) = iter.next() {
        let lower = arg.to_ascii_lowercase();
        if !(lower.starts_with("/p") || lower.starts_with("-p")) {
            continue;
        }
        // "/p:12345" or "/p12345" carry the handle inline; "/p 12345" in the next arg.
        let rest = arg[2..].trim_start_matches(':').trim();
        let raw = if rest.is_empty() { iter.next()? } else { rest };
        // Windows passes the HWND as an unsigned decimal; handles fit in 32 bits.
        let value: u64 = raw.parse().ok()?;
        return if value == 0 { None } else { Some(value as isize) };
    }
    None
}

#[cfg(windows)]
mod imp {
    use std::sync::OnceLock;
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::{
        BeginPaint, EndPaint, FillRect, GetStockObject, SetBrushOrgEx, SetStretchBltMode,
        StretchDIBits, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLACK_BRUSH, DIB_RGB_COLORS,
        HALFTONE, HBRUSH, PAINTSTRUCT, SRCCOPY,
    };
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DefWindowProcW, DispatchMessageW, GetClientRect, GetMessageW, IsWindow,
        PostQuitMessage, RegisterClassW, TranslateMessage, MSG, WM_DESTROY, WM_ERASEBKGND,
        WM_PAINT, WNDCLASSW, WS_CHILD, WS_VISIBLE,
    };

    const PREVIEW_PNG: &[u8] = include_bytes!("../assets/preview.png");

    /// Decoded thumbnail: top-down BGRA rows, as StretchDIBits wants them.
    struct Image {
        width: i32,
        height: i32,
        bgra: Vec<u8>,
    }

    static IMAGE: OnceLock<Option<Image>> = OnceLock::new();

    fn decode() -> Option<Image> {
        let mut decoder = png::Decoder::new(std::io::Cursor::new(PREVIEW_PNG));
        // Expand palette / low bit depths to 8-bit RGB(A).
        decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
        let mut reader = decoder.read_info().ok()?;
        let mut buf = vec![0; reader.output_buffer_size()?];
        let info = reader.next_frame(&mut buf).ok()?;
        let channels = match info.color_type {
            png::ColorType::Rgb => 3,
            png::ColorType::Rgba => 4,
            png::ColorType::Grayscale => 1,
            png::ColorType::GrayscaleAlpha => 2,
            png::ColorType::Indexed => return None, // EXPAND turns this into RGB(A)
        };
        let (w, h) = (info.width as usize, info.height as usize);
        let mut bgra = Vec::with_capacity(w * h * 4);
        for px in buf[..info.line_size * h].chunks_exact(info.line_size) {
            for p in px[..w * channels].chunks_exact(channels) {
                let (r, g, b) = if channels >= 3 { (p[0], p[1], p[2]) } else { (p[0], p[0], p[0]) };
                bgra.extend_from_slice(&[b, g, r, 0]);
            }
        }
        Some(Image { width: w as i32, height: h as i32, bgra })
    }

    /// Largest rect with the image's aspect ratio that fits `(cw, ch)`, centred.
    fn letterbox(cw: i32, ch: i32, iw: i32, ih: i32) -> (i32, i32, i32, i32) {
        if cw <= 0 || ch <= 0 || iw <= 0 || ih <= 0 {
            return (0, 0, 0, 0);
        }
        let (w, h) = if (cw as i64) * (ih as i64) > (ch as i64) * (iw as i64) {
            ((ch as i64 * iw as i64 / ih as i64) as i32, ch) // client wider: bars left/right
        } else {
            (cw, (cw as i64 * ih as i64 / iw as i64) as i32) // client taller: bars top/bottom
        };
        ((cw - w) / 2, (ch - h) / 2, w, h)
    }

    unsafe fn paint(hwnd: HWND) {
        let mut ps: PAINTSTRUCT = std::mem::zeroed();
        let hdc = BeginPaint(hwnd, &mut ps);
        if hdc.is_null() {
            return;
        }
        let mut rc: RECT = std::mem::zeroed();
        GetClientRect(hwnd, &mut rc);
        FillRect(hdc, &rc, GetStockObject(BLACK_BRUSH) as HBRUSH);
        if let Some(img) = IMAGE.get_or_init(decode) {
            let (x, y, w, h) = letterbox(rc.right - rc.left, rc.bottom - rc.top, img.width, img.height);
            let mut bmi: BITMAPINFO = std::mem::zeroed();
            bmi.bmiHeader = BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: img.width,
                biHeight: -img.height, // negative = top-down rows
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB,
                ..std::mem::zeroed()
            };
            // HALFTONE gives a proper downscale (default COLORONCOLOR drops pixels);
            // it requires resetting the brush origin afterwards.
            SetStretchBltMode(hdc, HALFTONE);
            SetBrushOrgEx(hdc, 0, 0, std::ptr::null_mut());
            StretchDIBits(
                hdc, x, y, w, h, 0, 0, img.width, img.height,
                img.bgra.as_ptr().cast(), &bmi, DIB_RGB_COLORS, SRCCOPY,
            );
        }
        EndPaint(hwnd, &ps);
    }

    unsafe extern "system" fn wndproc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        match msg {
            WM_PAINT => {
                paint(hwnd);
                0
            }
            WM_ERASEBKGND => 1, // WM_PAINT fills the whole client area; avoids flicker
            WM_DESTROY => {
                // Windows destroys this child when the parent goes; end the loop and the process.
                PostQuitMessage(0);
                0
            }
            _ => DefWindowProcW(hwnd, msg, wparam, lparam),
        }
    }

    /// Paint the thumbnail into a child of `parent` until Windows destroys it.
    pub fn run_preview(parent: isize) {
        let parent = parent as HWND;
        unsafe {
            if IsWindow(parent) == 0 {
                return;
            }
            let hinstance = GetModuleHandleW(std::ptr::null());
            let class_name: Vec<u16> = "EarthScreensaverPreview\0".encode_utf16().collect();
            let wc = WNDCLASSW {
                lpfnWndProc: Some(wndproc),
                hInstance: hinstance,
                lpszClassName: class_name.as_ptr(),
                ..std::mem::zeroed()
            };
            RegisterClassW(&wc);
            let mut rc: RECT = std::mem::zeroed();
            GetClientRect(parent, &mut rc);
            let hwnd = CreateWindowExW(
                0,
                class_name.as_ptr(),
                std::ptr::null(),
                WS_CHILD | WS_VISIBLE,
                0,
                0,
                rc.right - rc.left,
                rc.bottom - rc.top,
                parent,
                std::ptr::null_mut(),
                hinstance,
                std::ptr::null(),
            );
            if hwnd.is_null() {
                return;
            }
            let mut msg: MSG = std::mem::zeroed();
            // GetMessageW returns 0 on WM_QUIT and -1 on error; stop on either.
            while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
                TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn embedded_preview_decodes_to_4_3() {
            let img = decode().expect("embedded preview.png decodes");
            assert_eq!(img.bgra.len(), (img.width * img.height * 4) as usize);
            assert_eq!(img.width * 3, img.height * 4, "4:3, got {}x{}", img.width, img.height);
        }

        #[test]
        fn letterbox_fits_and_centres() {
            // Typical preview monitor (152x112) is slightly wider than 4:3.
            let (x, y, w, h) = letterbox(152, 112, 304, 228);
            assert!(w <= 152 && h <= 112);
            assert_eq!(h, 112);
            assert_eq!(x, (152 - w) / 2);
            assert_eq!(y, 0);
            // Taller client: bars top and bottom.
            assert_eq!(letterbox(100, 200, 4, 3), (0, 62, 100, 75));
            assert_eq!(letterbox(0, 10, 4, 3), (0, 0, 0, 0));
        }
    }
}

#[cfg(windows)]
pub use imp::run_preview;

#[cfg(test)]
mod tests {
    use super::parse_preview_hwnd;

    #[test]
    fn parses_space_separated_handle() {
        assert_eq!(parse_preview_hwnd(&["/p", "12345"]), Some(12345));
    }

    #[test]
    fn parses_colon_handle() {
        assert_eq!(parse_preview_hwnd(&["/p:12345"]), Some(12345));
    }

    #[test]
    fn parses_dash_uppercase_handle() {
        assert_eq!(parse_preview_hwnd(&["-P", "12345"]), Some(12345));
        assert_eq!(parse_preview_hwnd(&["/P:987654"]), Some(987654));
    }

    #[test]
    fn rejects_missing_or_invalid_handle() {
        assert_eq!(parse_preview_hwnd(&["/p"]), None);
        assert_eq!(parse_preview_hwnd(&["/p:"]), None);
        assert_eq!(parse_preview_hwnd(&["/p", "abc"]), None);
        assert_eq!(parse_preview_hwnd(&["/p", "-5"]), None);
        assert_eq!(parse_preview_hwnd(&["/p", "0"]), None);
        assert_eq!(parse_preview_hwnd::<&str>(&[]), None);
        assert_eq!(parse_preview_hwnd(&["/s"]), None);
        assert_eq!(parse_preview_hwnd(&["/c:12345"]), None);
    }
}
