# frozen_string_literal: true

require 'varar/core/scanner'
require 'varar/core/structurer'

module Varar
  module Core
    # Parse +source+ into a Doc: scan blocks, then group into Examples.
    # Port of parse.ts.
    module Parse
      module_function

      def parse(path, source, plugins = [])
        idx = Offsets.index(source)
        Structurer.structure(path, source, Scanner.scan(source, plugins, idx), idx)
      end
    end
  end
end
