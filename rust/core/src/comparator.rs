//! The comparator port (ADR 0023). Varar compares no images itself: a project
//! registers a comparator for a media type, and the core hands it the image the
//! oath points at and whatever the sensor returned, untouched. Pure — the core
//! opens no file; the comparator does all the reading. Port of `comparator.ts`.

use crate::cell_diff::{CellMismatch, Difference, FileContent, Side, SideValue};
use crate::error::HandlerError;
use crate::media_type::extension_of;
use crate::span::Span;
use std::any::Any;
use std::rc::Rc;

/// The image an oath points at, as a comparator gets it. `target` is what the
/// oath says; `path` is the file to read — the shell resolved it; `media_type`
/// comes from the file name.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImageReference {
    pub target: String,
    pub path: String,
    pub media_type: String,
    pub alt: String,
    pub title: Option<String>,
}

/// An image a comparator hands back: what it is, and its bytes.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImageContent {
    pub media_type: String,
    pub bytes: Vec<u8>,
}

impl ImageContent {
    pub fn new(media_type: impl Into<String>, bytes: impl Into<Vec<u8>>) -> ImageContent {
        ImageContent {
            media_type: media_type.into(),
            bytes: bytes.into(),
        }
    }
}

/// A comparator's answer when the two images differ. `actual` is the image the
/// sensor returned, as a file Varar can write — it is what the image in the
/// oath would have to become. `difference` is an optional picture of how the
/// two differ.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ImageMismatch {
    pub summary: String,
    pub actual: ImageContent,
    pub difference: Option<ImageContent>,
}

impl ImageMismatch {
    /// A mismatch with no picture of the difference.
    pub fn new(summary: impl Into<String>, actual: ImageContent) -> ImageMismatch {
        ImageMismatch {
            summary: summary.into(),
            actual,
            difference: None,
        }
    }

    /// The same mismatch, with a picture of the difference.
    pub fn with_difference(mut self, difference: ImageContent) -> ImageMismatch {
        self.difference = Some(difference);
        self
    }
}

/// Answers `Ok(None)` when the two are the same image, an [`ImageMismatch`]
/// when not. An error — or a panic — fails the step, as a handler's does. The
/// second argument is what the sensor returned for the image, untouched.
pub type Comparator =
    Rc<dyn Fn(&ImageReference, &dyn Any) -> Result<Option<ImageMismatch>, HandlerError>>;

/// A comparator as a step file registered it: the media type (`image/png`) or
/// whole type (`image/*`) it compares, and where.
#[derive(Clone)]
pub struct ComparatorRegistration {
    pub media_type: String,
    pub compare: Comparator,
    pub source_file: String,
    pub source_line: usize,
}

fn is_token(token: &str) -> bool {
    let mut chars = token.chars();
    let lower_or_digit = |c: char| c.is_ascii_lowercase() || c.is_ascii_digit();
    chars.next().is_some_and(lower_or_digit)
        && chars.all(|c| lower_or_digit(c) || "!#$&^_.+-".contains(c))
}

/// Whether `pattern` is a media type (`image/png`) or a whole type (`image/*`),
/// in lower case.
pub fn is_media_type_pattern(pattern: &str) -> bool {
    match pattern.split_once('/') {
        Some((kind, subtype)) => is_token(kind) && (subtype == "*" || is_token(subtype)),
        None => false,
    }
}

/// The comparator for a media type: the exact one, else the whole type's.
pub fn find_comparator<'a>(
    comparators: &'a [ComparatorRegistration],
    media_type: &str,
) -> Option<&'a ComparatorRegistration> {
    let wildcard = match media_type.split_once('/') {
        Some((kind, _)) => format!("{kind}/*"),
        None => media_type.to_string(),
    };
    comparators
        .iter()
        .find(|c| c.media_type == media_type)
        .or_else(|| comparators.iter().find(|c| c.media_type == wildcard))
}

/// The label an image cell carries.
pub const IMAGE_LABEL: &str = "image";

/// Turns a comparator's answer into the cell it describes.
pub(crate) fn image_mismatch(
    answer: ImageMismatch,
    expected: &ImageReference,
    cell_path: &str,
    cell_span: Span,
    oath_path: &str,
) -> CellMismatch {
    let file = |role: &str, content: ImageContent| FileContent {
        path: produced_path(oath_path, cell_span, role, &content.media_type),
        media_type: content.media_type,
        bytes: content.bytes,
    };
    let actual = file("actual", answer.actual);
    CellMismatch {
        label: IMAGE_LABEL.to_string(),
        span: cell_span,
        expected: Side {
            value: SideValue::ImageFile {
                path: cell_path.to_string(),
                media_type: expected.media_type.clone(),
            },
            text: expected.target.clone(),
            fallback: false,
        },
        actual: Side {
            text: actual.path.clone(),
            value: SideValue::File(actual),
            fallback: false,
        },
        // An image is accepted by copying the file, not by a text (ADR 0024).
        replacement: None,
        difference: Some(Difference {
            summary: answer.summary,
            file: answer.difference.map(|picture| file("difference", picture)),
        }),
    }
}

/// Where a file the run produces goes, relative to the project.
pub fn produced_path(oath_path: &str, span: Span, role: &str, media_type: &str) -> String {
    format!(".varar/artifacts/{oath_path}/{}-{role}.{}", span.start_line, extension_of(media_type))
}
