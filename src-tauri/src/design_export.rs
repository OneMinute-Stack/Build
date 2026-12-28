use std::{fs::OpenOptions, io::Write, path::{Path, PathBuf}};
use svg2pdf::usvg;

#[derive(Clone, Copy, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ExportFormat { Png, Svg, Pdf }
impl ExportFormat {
    fn extension(self) -> &'static str { match self { Self::Png => "png", Self::Svg => "svg", Self::Pdf => "pdf" } }
}

fn render(svg: &str, format: ExportFormat, scale: u32) -> Result<Vec<u8>, String> {
    if svg.len() > 32_000_000 { return Err("Artwork is too large to export.".into()); }
    if !(1..=4).contains(&scale) { return Err("Export scale must be between 1× and 4×.".into()); }
    let mut options = usvg::Options::default();
    // Export payloads are self-contained. Never let an SVG read local files or URLs.
    options.image_href_resolver.resolve_string = Box::new(|_, _| None);
    let tree = usvg::Tree::from_str(svg, &options).map_err(|error| format!("Could not read artwork: {error}"))?;
    let factor = if matches!(format, ExportFormat::Png) { scale as f32 } else { 1.0 };
    let width = (tree.size().width() * factor).ceil() as u32;
    let height = (tree.size().height() * factor).ceil() as u32;
    if width == 0 || height == 0 || width > 16384 || height > 16384 || u64::from(width) * u64::from(height) > 32_000_000 {
        return Err("Export is too large. Choose a smaller scale or artwork group.".into());
    }
    match format {
        ExportFormat::Svg => Ok(tree.to_string(&usvg::WriteOptions::default()).into_bytes()),
        // Keep SVG units at 1:1: non-default PDF DPI clips translucent gradient
        // masks in Core Graphics, even though the page content is scaled.
        ExportFormat::Pdf => svg2pdf::to_pdf(&tree, svg2pdf::ConversionOptions::default(), svg2pdf::PageOptions::default())
            .map_err(|error| format!("Could not create PDF: {error}")),
        ExportFormat::Png => {
            let mut pixmap = resvg::tiny_skia::Pixmap::new(width, height).ok_or("Could not allocate export image.")?;
            resvg::render(&tree, resvg::tiny_skia::Transform::from_scale(factor, factor), &mut pixmap.as_mut());
            pixmap.encode_png().map_err(|error| format!("Could not create PNG: {error}"))
        }
    }
}

fn save(directory: &Path, name: &str, format: ExportFormat, bytes: &[u8]) -> Result<PathBuf, String> {
    let safe: String = name.chars().take(100).map(|c| if c.is_alphanumeric() || matches!(c, ' ' | '-' | '_') { c } else { '-' }).collect();
    let name = safe.trim_matches([' ', '-']);
    let name = if name.is_empty() { "Artwork" } else { name };
    std::fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    for count in 0..10000 {
        let suffix = if count == 0 { String::new() } else { format!(" ({count})") };
        let path = directory.join(format!("{name}{suffix}.{}", format.extension()));
        match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(mut file) => {
                if let Err(error) = file.write_all(bytes) { drop(file); let _ = std::fs::remove_file(&path); return Err(error.to_string()); }
                return Ok(path);
            }
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        }
    }
    Err("Too many files with this name in Downloads. Rename the artwork and retry.".into())
}

#[tauri::command]
pub async fn designs_export_artwork(app: tauri::AppHandle, name: String, svg: String, format: ExportFormat, scale: u32) -> Result<String, String> {
    let directory = crate::native_ui::downloads(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = render(&svg, format, scale)?;
        save(&directory, &name, format, &bytes).map(|path| path.to_string_lossy().into_owned())
    }).await.map_err(|error| error.to_string())?
}
