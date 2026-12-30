package core

// What an image block's target says about the image (ADR 0023): whether it is
// a file beside the oath, and its media type, read off the extension from one
// fixed table. Pure: no file is opened. Port of media-type.ts.

import (
	"regexp"
	"strings"
)

var mediaTypeByExtension = [][2]string{
	{"png", "image/png"},
	{"jpg", "image/jpeg"},
	{"jpeg", "image/jpeg"},
	{"gif", "image/gif"},
	{"webp", "image/webp"},
	{"avif", "image/avif"},
	{"svg", "image/svg+xml"},
	{"bmp", "image/bmp"},
	{"tif", "image/tiff"},
	{"tiff", "image/tiff"},
}

// A scheme (`https:`), a path from the root, or a Windows path: none of them
// is a file relative to the oath.
var notRelativeRE = regexp.MustCompile(`(?i)^([a-z][a-z0-9+.-]*:|/|\\)`)

func isRelativeFile(target string) bool {
	return target != "" && !notRelativeRE.MatchString(target)
}

// mediaTypeOf is the media type a target's extension says, or "" when it says
// nothing.
func mediaTypeOf(target string) string {
	name := target[strings.LastIndex(target, "/")+1:]
	dot := strings.LastIndex(name, ".")
	if dot <= 0 {
		return ""
	}
	extension := strings.ToLower(name[dot+1:])
	for _, entry := range mediaTypeByExtension {
		if entry[0] == extension {
			return entry[1]
		}
	}
	return ""
}

// extensionOf is the extension a produced file of this media type gets; "bin"
// for one the table does not hold.
func extensionOf(mediaType string) string {
	lower := strings.ToLower(mediaType)
	for _, entry := range mediaTypeByExtension {
		if entry[1] == lower {
			return entry[0]
		}
	}
	return "bin"
}
