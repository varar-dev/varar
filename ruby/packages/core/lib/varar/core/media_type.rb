# frozen_string_literal: true

module Varar
  module Core
    # What an image block's target says about the image (ADR 0023): whether it
    # is a file beside the oath, and its media type, read off the extension
    # from one fixed table. Pure: no file is opened. Port of media-type.ts.
    module MediaTypes
      module_function

      BY_EXTENSION = {
        'png' => 'image/png',
        'jpg' => 'image/jpeg',
        'jpeg' => 'image/jpeg',
        'gif' => 'image/gif',
        'webp' => 'image/webp',
        'avif' => 'image/avif',
        'svg' => 'image/svg+xml',
        'bmp' => 'image/bmp',
        'tif' => 'image/tiff',
        'tiff' => 'image/tiff'
      }.freeze

      # A scheme (`https:`), a path from the root, or a Windows path: none of
      # them is a file relative to the oath.
      NOT_RELATIVE = %r{\A([a-z][a-z0-9+.-]*:|/|\\)}i

      def relative_file?(target)
        !target.empty? && !NOT_RELATIVE.match?(target)
      end

      # The media type a target's extension says, or nil when it says nothing.
      def media_type_of(target)
        name = target[((target.rindex('/') || -1) + 1)..]
        dot = name.rindex('.')
        return nil if dot.nil? || dot.zero?

        BY_EXTENSION[name[(dot + 1)..].downcase]
      end

      # The extension a produced file of this media type gets; "bin" for one
      # the table does not hold.
      def extension_of(media_type)
        BY_EXTENSION.key(media_type.downcase) || 'bin'
      end
    end
  end
end
