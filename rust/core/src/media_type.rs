//! What an image block's target says about the image (ADR 0023): whether it is
//! a file beside the oath, and its media type, read off the extension from one
//! fixed table. Pure: no file is opened. Port of `media-type.ts`.

const MEDIA_TYPE_BY_EXTENSION: [(&str, &str); 10] = [
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("avif", "image/avif"),
    ("svg", "image/svg+xml"),
    ("bmp", "image/bmp"),
    ("tif", "image/tiff"),
    ("tiff", "image/tiff"),
];

/// Whether `target` is a file relative to the oath: not a scheme (`https:`), a
/// path from the root, or a Windows path.
pub fn is_relative_file(target: &str) -> bool {
    if target.is_empty() || target.starts_with('/') || target.starts_with('\\') {
        return false;
    }
    // A scheme: a letter, then letters, digits, `+`, `.` or `-`, then `:`.
    match target.split_once(':') {
        Some((scheme, _)) => {
            let mut chars = scheme.chars();
            let first = chars.next().is_some_and(|c| c.is_ascii_alphabetic());
            !(first && chars.all(|c| c.is_ascii_alphanumeric() || "+.-".contains(c)))
        }
        None => true,
    }
}

/// The media type a target's extension says, or `None` when it says nothing.
pub fn media_type_of(target: &str) -> Option<&'static str> {
    let name = target.rsplit('/').next().unwrap_or(target);
    let dot = name.rfind('.').filter(|dot| *dot > 0)?;
    let extension = name[dot + 1..].to_lowercase();
    MEDIA_TYPE_BY_EXTENSION
        .iter()
        .find(|(known, _)| *known == extension)
        .map(|(_, media_type)| *media_type)
}

/// The extension a produced file of this media type gets; `bin` for one the
/// table does not hold.
pub fn extension_of(media_type: &str) -> &'static str {
    let lower = media_type.to_lowercase();
    MEDIA_TYPE_BY_EXTENSION
        .iter()
        .find(|(_, known)| *known == lower)
        .map_or("bin", |(extension, _)| *extension)
}
