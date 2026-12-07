# frozen_string_literal: true

require 'varar/core'

module Varar
  module Runner
    # The shell half of ADR 0020: which group this run picked, and its selector
    # with everything outside the core already read. The core's
    # Select.select_examples does the picking. Port of group.ts.

    # The group a run picked and the [oath_path, key] pairs it selects; nil
    # keys when no group was picked, and every example runs.
    Selection = Data.define(:group, :keys) do
      def selected?(oath_path, key)
        keys.nil? || keys.include?([oath_path, key])
      end
    end

    module_function

    # The group VARAR_GROUP names, or nil when it is unset or empty — then
    # every example runs.
    def group_from_env(env = ENV)
      group = env['VARAR_GROUP']
      group.nil? || group.empty? ? nil : group
    end

    # A run that picks a group the config does not declare must fail before any
    # example runs — never fall back to running everything, or nothing.
    def unknown_group_message(group, declared)
      names = declared.sort
      "VARAR_GROUP=#{group} names no group in varar.config.json" +
        (names.empty? ? ' (it declares no groups)' : " (declared: #{names.join(', ')})")
    end

    # The selector of +group+, resolved against the project at +root+:
    # - glob: the discovered oaths its globs match, as `docs` is matched;
    # - file: the selection file's text;
    # - tag: the tags.
    # +oath_paths+ are the discovered oaths (POSIX, relative to +root+): a glob
    # never selects an oath `docs` does not discover. Raises for an undeclared
    # group or a missing selection file.
    def resolve_group(root, config, group, oath_paths)
      selector = config.groups[group]
      raise ArgumentError, unknown_group_message(group, config.groups.keys) if selector.nil?

      case selector
      when Config::GlobSelector
        discovered = oath_paths.to_set
        matched = find_oaths(selector.include, selector.exclude, root).map { |p| rel_posix(p, root) }
        Core::GlobSelection.new(oath_paths: matched.select { |p| discovered.include?(p) }.freeze)
      when Config::FileSelector
        abs = File.expand_path(selector.path, root)
        unless File.file?(abs)
          raise ArgumentError, "#{selector.path}: the selection file of group \"#{group}\" does not exist"
        end

        Core::FileSelection.new(path: selector.path, text: File.read(abs, encoding: 'UTF-8'))
      when Config::TagSelector
        Core::TagSelection.new(tags: selector.tags)
      end
    end

    # The [oath_path, key] pairs of the examples +selector+ picks from every
    # planned oath (PlannedOath), or nil when no group was picked (every
    # example runs). Selecting over the whole project
    # at once, a selection file line that selects nothing — a stray oath or a
    # key no example has — raises Core::SelectionError here, before any example
    # runs: the selection must never shrink quietly.
    def selected_keys(selector, planned)
      return nil if selector.nil?

      examples = planned.flat_map do |oath|
        oath.plan.examples.map { |ex| Core::SelectableExample.new(oath_path: oath.path, key: ex.key, tags: ex.tags) }
      end
      Core::Select.select_examples(selector, examples).to_set { |ex| [ex.oath_path, ex.key] }.freeze
    end

    # The Selection of +group+ (nil: none picked) over every planned oath —
    # see selected_keys.
    def selection(group, selector, planned)
      Selection.new(group: group, keys: selected_keys(selector, planned))
    end

    # The message an example outside the picked group is skipped with.
    def not_in_group_message(group)
      "not in the group picked with VARAR_GROUP=#{group}"
    end
  end
end
