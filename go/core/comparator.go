package core

// The comparator port (ADR 0023). Varar compares no images itself: a project
// registers a comparator for a media type, and the core hands it the image the
// oath points at and whatever the sensor returned, untouched. Pure — the core
// opens no file; the comparator does all the reading. Port of comparator.ts.

import (
	"fmt"
	"regexp"
	"strings"
)

// ImageReference is the image an oath points at, as a comparator gets it.
// Target is what the oath says; Path is the file to read — the shell resolved
// it; MediaType comes from the file name. Title is "" when the image has none.
type ImageReference struct {
	Target    string
	Path      string
	MediaType string
	Alt       string
	Title     string
}

// ImageContent is an image a comparator hands back: what it is, and its bytes.
type ImageContent struct {
	MediaType string
	Bytes     []byte
}

// ImageMismatch is a comparator's answer when the two images differ. Actual is
// the image the sensor returned, as a file Varar can write — it is what the
// image in the oath would have to become. Difference is an optional picture of
// how the two differ.
type ImageMismatch struct {
	Summary    string
	Actual     ImageContent
	Difference *ImageContent
}

// Comparator answers nil when the two are the same image, an ImageMismatch
// when not. An error fails the step, as a handler's does.
type Comparator func(expected ImageReference, returned any) (*ImageMismatch, error)

// ComparatorRegistration is a comparator as a step file registered it: the
// media type (`image/png`) or whole type (`image/*`) it compares, and where.
type ComparatorRegistration struct {
	MediaType  string
	Compare    Comparator
	SourceFile string
	SourceLine int
}

var mediaTypePatternRE = regexp.MustCompile(`^[a-z0-9][a-z0-9!#$&^_.+-]*/(\*|[a-z0-9][a-z0-9!#$&^_.+-]*)$`)

func isMediaTypePattern(pattern string) bool {
	return mediaTypePatternRE.MatchString(pattern)
}

// findComparator is the comparator for a media type: the exact one, else the
// whole type's.
func findComparator(comparators []ComparatorRegistration, mediaType string) *ComparatorRegistration {
	wildcard := mediaType
	if slash := strings.Index(mediaType, "/"); slash >= 0 {
		wildcard = mediaType[:slash] + "/*"
	}
	for i := range comparators {
		if comparators[i].MediaType == mediaType {
			return &comparators[i]
		}
	}
	for i := range comparators {
		if comparators[i].MediaType == wildcard {
			return &comparators[i]
		}
	}
	return nil
}

// ImageLabel is the label an image cell carries.
const ImageLabel = "image"

// ImageFile is the expected side of an image cell: the file in the oath, which
// nobody has read.
type ImageFile struct {
	Path      string
	MediaType string
}

// imageMismatch turns a comparator's answer into the cell it describes.
func imageMismatch(answer ImageMismatch, expected ImageReference, cellPath string, cellSpan Span, oathPath string) CellMismatch {
	file := func(role string, content ImageContent) FileContent {
		return FileContent{
			Path:      producedPath(oathPath, cellSpan, role, content.MediaType),
			MediaType: content.MediaType,
			Bytes:     content.Bytes,
		}
	}
	actual := file("actual", answer.Actual)
	difference := &Difference{Summary: answer.Summary}
	if answer.Difference != nil {
		picture := file("difference", *answer.Difference)
		difference.File = &picture
	}
	return CellMismatch{
		Label:      ImageLabel,
		Span:       cellSpan,
		Expected:   Side{Value: ImageFile{Path: cellPath, MediaType: expected.MediaType}, Text: expected.Target},
		Actual:     Side{Value: actual, Text: actual.Path},
		Difference: difference,
	}
}

// producedPath is where a file the run produces goes, relative to the project.
func producedPath(oathPath string, span Span, role, mediaType string) string {
	return fmt.Sprintf(".varar/artifacts/%s/%d-%s.%s", oathPath, span.StartLine, role, extensionOf(mediaType))
}
