# frozen_string_literal: true

require 'fileutils'
require 'json'
require 'varar/core'

module Varar
  module Runner
    # Persists run results for the language server (ADR 0014) — the shell half of
    # the contract the core builds the payload for. Writes
    # `<root>/.varar/<oath_path>.json`, which the (language-neutral) LSP reads to
    # turn a failure into an editor diagnostic.
    #
    # Lives in the runner so both adapters — RSpec and Minitest — feed the same
    # collector and cannot drift from each other, or from the TypeScript
    # reporter this is a port of.
    class Results
      # +group+ is the group the run picked with VARAR_GROUP (ADR 0020), or nil
      # when it ran every example. It goes in every payload, and puts the files
      # under `.varar/<group>/`.
      def initialize(group: nil)
        @group = group
        @sources = {}
        @examples = {}
        # Per oath: the other documents its steps were spliced in from (ADR 0016).
        @documents = {}
        # The files failures produced (ADR 0023): each mismatched image as the
        # sensor returned it, and a picture of the difference.
        @produced = []
      end

      # `<root>/.varar/<oath_path>.json` — the file the LSP watches. A run that
      # picked a group (ADR 0020) writes under `.varar/<group>/`, so it never
      # overwrites the full run's result and each level's verdict can be read
      # side by side.
      def self.result_file_path(root, oath_path, group = nil)
        return File.join(root, '.varar', "#{oath_path}.json") if group.nil?

        File.join(root, '.varar', group, "#{oath_path}.json")
      end

      # Writes one oath's results: 2-space indent plus a trailing newline,
      # matching `JSON.stringify(results, null, 2)` in the TypeScript port.
      def self.write(root, results)
        out = result_file_path(root, results.oath_path, results.group)
        FileUtils.mkdir_p(File.dirname(out))
        File.write(out, "#{JSON.pretty_generate(Core::Results.to_wire(results))}\n", encoding: 'UTF-8')
        out
      end

      # Examples in document order.
      #
      # A test framework reports examples in ITS order — minitest randomises by
      # design — so the order they are recorded in is not the order they appear
      # in the oath. The file is a cross-port contract read by tools that diff
      # runs, so it is written in document order everywhere. Name breaks ties
      # for examples sharing a line.
      def self.document_order(examples)
        examples.sort_by { |r| [r.lines.first || 0, r.name] }
      end

      # Accumulates one example's outcome; the oath's file is written once its
      # examples are in.
      # `referenced_sources` carries the OTHER documents this oath's steps were
      # spliced in from (ADR 0016), as path => source; their hashes go in the
      # payload so a consumer can tell a stale failure from a live one.
      def record(oath_path, source, result, referenced_sources = nil)
        @sources[oath_path] = source
        (@examples[oath_path] ||= []) << result
        return if referenced_sources.nil? || referenced_sources.empty?

        (@documents[oath_path] ||= {}).merge!(referenced_sources)
      end

      # Keeps the files a failure produced (Core::Failures.produced_files), to
      # be written with the results: the run result names them by path,
      # relative to the root, so they are written beside it.
      def produce(error)
        @produced.concat(Core::Failures.produced_files(error))
      end

      def write_produced(root)
        @produced.shift(@produced.length).each do |file|
          out = File.join(root, file.path)
          FileUtils.mkdir_p(File.dirname(out))
          File.binwrite(out, file.bytes)
        end
      end

      # Writes what has been recorded for `oath_path` and forgets it. Passing
      # oaths are written too — a stale file would keep a diagnostic on screen
      # that the run has just cleared.
      def flush(root, oath_path)
        write_produced(root)
        recorded = @examples.delete(oath_path)
        return nil if recorded.nil? || recorded.empty?

        documents = (@documents.delete(oath_path) || {}).sort.map do |path, text|
          Core::ReferencedDocument.new(path: path, source_hash: Core::Hash32.hash_source(text))
        end
        self.class.write(root, Core::OathResults.new(
                                 version: 3,
                                 oath_path: oath_path,
                                 source_hash: Core::Hash32.hash_source(@sources[oath_path]),
                                 examples: self.class.document_order(recorded),
                                 documents: documents,
                                 group: @group
                               ))
      end

      # Writes every oath still held — for a runner with no per-file completion hook.
      def flush_all(root)
        @examples.keys.to_a.each { |oath_path| flush(root, oath_path) }
        write_produced(root)
      end
    end
  end
end
