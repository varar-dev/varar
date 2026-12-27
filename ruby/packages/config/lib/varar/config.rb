# frozen_string_literal: true

require 'json'

module Varar
  # Strict, fail-loud reader for the shared varar.config.json format. Missing
  # file → empty config; malformed JSON, wrong types, or unknown keys → an
  # error starting with the file path. See conformance/config/README.md.
  module Config
    VERSION = '0.10.1'

    # The parsed config. All fields default to empty.
    # diagnostics: the level of each configurable diagnostic the file names —
    # sparse; a code it leaves out keeps the planner's default.
    Config = Data.define(:docs_include, :docs_exclude, :steps, :snippets, :groups, :diagnostics) do
      def initialize(docs_include: [], docs_exclude: [], steps: [], snippets: {}, groups: {}, diagnostics: {})
        super
      end
    end

    # A group's selector, as declared (ADR 0020). `glob` has the `docs` shape;
    # `file` names a selection file; `tag` lists tag names.
    GlobSelector = Data.define(:include, :exclude) do
      def select = 'glob'
    end
    FileSelector = Data.define(:path) do
      def select = 'file'
    end
    TagSelector = Data.define(:tags) do
      def select = 'tag'
    end

    KNOWN_KEYS = %w[$schema docs steps snippets groups diagnostics].freeze
    KNOWN_DOCS_KEYS = %w[include exclude].freeze
    # The diagnostics a project may set a level for, and the levels. This gem
    # depends on nothing, so the codes are named here too; each one's DEFAULT
    # level lives only in the core (Core::DEFAULT_DIAGNOSTIC_LEVELS), and a
    # spec holds the two lists together.
    CONFIGURABLE_DIAGNOSTICS = %w[example-without-sensor].freeze
    DIAGNOSTIC_LEVELS = %w[off warn error].freeze
    # A group name and a tag name share one spelling (ADR 0020).
    NAME_RE = /\A[a-z0-9][a-z0-9-]*\z/
    SELECTOR_KEYS = {
      'glob' => %w[select include exclude].freeze,
      'file' => %w[select path].freeze,
      'tag' => %w[select tags].freeze
    }.freeze
    NAME_RULE = 'must be lower-case letters, digits and hyphens, not starting with a hyphen'

    module_function

    # Read <root>/varar.config.json. The filesystem edge over #parse_config;
    # a missing file yields the empty config (tools no-op, as in every port).
    def read_config(root)
      path = File.join(root.to_s, 'varar.config.json')
      return Config.new unless File.file?(path)

      parse_config(File.read(path, encoding: 'UTF-8'), path)
    end

    # Parse varar.config.json TEXT. Pure — no filesystem.
    #
    # +source+ only labels errors (a path, a URL, '<memory>'); nothing is read
    # from it. Splitting this out from #read_config is what lets a caller
    # with the text already in hand — an editor buffer, an in-memory fixture,
    # the LSP — validate it without inventing a file, and mirrors TypeScript's
    # parseConfig / Java's Config.parse.
    def parse_config(text, source)
      path = source
      data = begin
        JSON.parse(text)
      rescue JSON::ParserError => e
        raise ArgumentError, "#{path}: invalid JSON: #{e.message}"
      end
      raise ArgumentError, "#{path}: top level must be an object" unless data.is_a?(::Hash)

      unknown = data.keys - KNOWN_KEYS
      raise ArgumentError, "#{path}: unknown key(s): #{unknown.sort.join(', ')}" unless unknown.empty?

      docs = data['docs'] || {}
      raise ArgumentError, "#{path}: 'docs' must be an object" unless docs.is_a?(::Hash)

      unknown_docs = docs.keys - KNOWN_DOCS_KEYS
      raise ArgumentError, "#{path}: unknown docs key(s): #{unknown_docs.sort.join(', ')}" unless unknown_docs.empty?

      snippets = data['snippets'] || {}
      unless snippets.is_a?(::Hash) && snippets.all? { |k, v| k.is_a?(String) && v.is_a?(String) }
        raise ArgumentError, "#{path}: 'snippets' must be an object of strings"
      end

      Config.new(
        docs_include: string_array(docs['include'], 'docs.include', path),
        docs_exclude: string_array(docs['exclude'], 'docs.exclude', path),
        steps: string_array(data['steps'], 'steps', path),
        snippets: snippets,
        groups: parse_groups(data['groups'], path),
        diagnostics: parse_diagnostics(data['diagnostics'], path)
      )
    end

    # `diagnostics` maps a configurable diagnostic's code to its level. A code
    # that is not configurable, or a level that is not one of the three, fails:
    # a typo here would otherwise leave the default in force unnoticed.
    def parse_diagnostics(value, path)
      return {}.freeze if value.nil?
      raise ArgumentError, "#{path}: \"diagnostics\" must be an object" unless value.is_a?(::Hash)

      known = CONFIGURABLE_DIAGNOSTICS
      value.each do |code, level|
        unless known.include?(code)
          raise ArgumentError, "#{path}: unknown key \"diagnostics.#{code}\" (known: #{known.join(', ')})"
        end
        next if DIAGNOSTIC_LEVELS.include?(level)

        raise ArgumentError,
              "#{path}: \"diagnostics.#{code}\" must be one of #{DIAGNOSTIC_LEVELS.join(', ')}"
      end
      value.dup.freeze
    end

    def parse_groups(value, path)
      return {}.freeze if value.nil?
      raise ArgumentError, "#{path}: 'groups' must be an object" unless value.is_a?(::Hash)

      value.to_h { |name, raw| [name, parse_selector(name, raw, path)] }.freeze
    end

    def parse_selector(name, raw, path)
      where = "groups.#{name}"
      raise ArgumentError, "#{path}: group name \"#{name}\" #{NAME_RULE}" unless NAME_RE.match?(name)
      raise ArgumentError, "#{path}: '#{where}' must be an object" unless raw.is_a?(::Hash)

      select = raw['select']
      known = SELECTOR_KEYS[select] if select.is_a?(String)
      raise ArgumentError, "#{path}: '#{where}.select' must be one of glob, file, tag" if known.nil?

      unknown = raw.keys - known
      unless unknown.empty?
        raise ArgumentError, "#{path}: unknown #{where} key(s): #{unknown.sort.join(', ')} " \
                             "(known for #{select}: #{known.drop(1).join(', ')})"
      end

      case select
      when 'glob' then glob_selector(raw, where, path)
      when 'file' then file_selector(raw, where, path)
      else tag_selector(raw, where, path)
      end
    end

    def glob_selector(raw, where, path)
      raise ArgumentError, "#{path}: '#{where}.include' is required" if raw['include'].nil?

      GlobSelector.new(
        include: string_array(raw['include'], "#{where}.include", path),
        exclude: string_array(raw['exclude'], "#{where}.exclude", path)
      )
    end

    def file_selector(raw, where, path)
      file = raw['path']
      unless file.is_a?(String) && !file.empty?
        raise ArgumentError, "#{path}: '#{where}.path' must be a non-empty string"
      end

      FileSelector.new(path: file)
    end

    def tag_selector(raw, where, path)
      raise ArgumentError, "#{path}: '#{where}.tags' is required" if raw['tags'].nil?

      tags = string_array(raw['tags'], "#{where}.tags", path)
      bad = tags.find { |tag| !NAME_RE.match?(tag) }
      raise ArgumentError, "#{path}: tag \"#{bad}\" in '#{where}.tags' #{NAME_RULE}" if bad

      TagSelector.new(tags: tags)
    end

    def string_array(value, key, path)
      return [] if value.nil?
      unless value.is_a?(Array) && value.all?(String)
        raise ArgumentError, "#{path}: '#{key}' must be an array of strings"
      end

      value
    end
  end
end
