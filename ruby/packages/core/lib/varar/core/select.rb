# frozen_string_literal: true

module Varar
  module Core
    # Selectors (ADR 0020): what a group is made of. Each is a pure function
    # from the project's planned examples to a subset of them. The shell does
    # the reading — the config, the selection file's text, the oath paths a
    # glob matches — and passes the results in. Port of select.ts.

    # An example as a selector sees it: the oath it is in (project-relative,
    # forward slashes — the same spelling varar.lock uses), its key, its tags.
    # Any object answering #oath_path, #key and #tags will do.
    SelectableExample = Data.define(:oath_path, :key, :tags)

    # A selector with everything outside the core already read: the oath paths
    # a glob selector's include/exclude globs match (resolved the way `docs`
    # is resolved) ...
    GlobSelection = Data.define(:oath_paths)
    # ... a selection file's path (for messages) and its text ...
    FileSelection = Data.define(:path, :text)
    # ... and the tag names, any one of which selects an example.
    TagSelection = Data.define(:tags)

    # A selection file line that selects nothing (ADR 0020 §3): the selection
    # must never shrink quietly, so the group fails instead. One error carries
    # every such line, one per message line, in file order.
    class SelectionError < StandardError; end

    # The pure selectors.
    module Select
      module_function

      # The examples +selector+ picks, in the order given.
      def select_examples(selector, examples)
        case selector
        in GlobSelection(oath_paths:)
          paths = oath_paths.to_set
          examples.select { |ex| paths.include?(ex.oath_path) }.freeze
        in TagSelection(tags:)
          wanted = tags.to_set
          examples.select { |ex| ex.tags.any? { |t| wanted.include?(t) } }.freeze
        in FileSelection(path:, text:)
          select_by_file(path, text, examples)
        end
      end

      # A selection file has the lines of varar.lock (ADR 0017), without its
      # header: `path<TAB>key` selects that example, a path alone the whole
      # oath. Blank lines and `#` lines are ignored; order and duplicates don't
      # matter.
      def select_by_file(file, text, examples)
        whole_oaths = Set.new
        keys = Set.new
        errors = []
        text.split("\n", -1).each_with_index do |raw, i|
          line = raw.delete_suffix("\r")
          next if line.match?(/\A[[:space:]]*\z/) || line.start_with?('#')

          where = "#{file}:#{i + 1}"
          path, key = line.split("\t", 2)
          if key.nil?
            errors << "#{where}: no example is in #{line}" unless examples.any? { |ex| ex.oath_path == line }
            whole_oaths << line
          else
            unless examples.any? { |ex| ex.oath_path == path && ex.key == key }
              errors << "#{where}: no example in #{path} has the key \"#{key}\""
            end
            keys << [path, key]
          end
        end
        raise SelectionError, errors.join("\n") unless errors.empty?

        examples.select { |ex| whole_oaths.include?(ex.oath_path) || keys.include?([ex.oath_path, ex.key]) }.freeze
      end
    end
  end
end
