# frozen_string_literal: true

require 'fileutils'
require 'varar/core'

module Varar
  module Runner
    # The filesystem BaselineStore: the committed drift baseline lives at the
    # project root as varar.lock. A version 2 varar.lock.json is read while it
    # is the only baseline (ADR 0017), and the first write deletes it, so the
    # project is left with exactly one. The core owns the format; this adapter
    # only moves raw text. Port of baseline-store.ts.
    class FileBaselineStore
      def initialize(root)
        @path = File.join(root.to_s, Core::Drifts::LOCK_FILE_NAME)
        @legacy_path = File.join(root.to_s, Core::Drifts::LEGACY_LOCK_FILE_NAME)
      end

      def read
        path = [@path, @legacy_path].find { |p| File.exist?(p) }
        path ? File.read(path, encoding: 'UTF-8') : nil
      end

      def write(contents)
        File.write(@path, contents)
        FileUtils.rm_f(@legacy_path)
      end
    end

    module_function

    def create_file_baseline_store(root)
      FileBaselineStore.new(root)
    end
  end
end
