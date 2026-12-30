# frozen_string_literal: true

module Varar
  module Core
    # Run-result records — port of result.ts / result.rb's siblings in every
    # other port. The persisted .varar/<oath_path>.json file is a serialized
    # OathResults, read by the language server to place run diagnostics in the
    # editor (ADR 0014).

    # One mismatched CELL as a source-offset range plus the runtime value.
    # `from`/`to` are absolute UTF-16 source offsets; `to` is exclusive.
    # `media_type` is set when the actual side is a file (ADR 0023): `actual`
    # is then its path, relative to the directory the oath path is relative
    # to. `difference` is how the two sides differ. `replacement` is the exact
    # text to put between `from` and `to` for the cell to pass (ADR 0024); nil
    # when the producer cannot say it in the oath's notation, and for a file.
    CellFailure = Data.define(:from, :to, :actual, :replacement, :media_type, :difference) do
      def initialize(from:, to:, actual:, replacement: nil, media_type: nil, difference: nil)
        super
      end
    end

    # How a cell's two sides differ: in words, and optionally as a file (a
    # picture of the difference between two images).
    CellDifference = Data.define(:summary, :path, :media_type) do
      def initialize(summary:, path: nil, media_type: nil)
        super
      end
    end

    # Where a failure points in the source: an offset range, `to` exclusive.
    # The failing step's match span, or the first mismatched cell's span (the
    # failure_anchor rule) — what lets a renderer underline the step that
    # failed rather than the whole line it sits on.
    AnchorRange = Data.define(:from, :to)

    # The failure payload of a failed ExampleResult — also of a release error
    # (ADR 0021), which has no step, so no `cells`, `anchor` or `doc_path`. `cells` and `anchor` are
    # nil when they do not apply, and serialize as absent (not null), so a
    # reader that predates them still parses the file. `stack` is deliberately
    # runtime-shaped — no consumer parses it.
    # `doc_path` is the document `line`, `cells` and `anchor` are offsets INTO.
    # nil — the overwhelming majority — means the oath itself; set only for a
    # step a reference block spliced in from another oath (ADR 0016).
    ExampleFailure = Data.define(:line, :message, :stack, :cells, :anchor, :doc_path) do
      def initialize(line:, message:, stack:, cells: nil, anchor: nil, doc_path: nil)
        super
      end
    end

    # The run result for one BDD example. `lines` are the 1-based source lines
    # of its steps (the editor's line-wash anchors). `failure` is what failed in
    # its steps — nil when they passed, also when only releasing the state
    # failed. `release_failures` are the errors raised while releasing its state
    # (ADR 0021), reported in addition to `failure`, never instead of it; empty
    # when there were none, and then absent on the wire. `status` is `failed`
    # when the example has a `failure` or any `release_failures`, and `skipped`
    # when the run picked a group the example is not in (ADR 0020): it did not
    # run, and has neither.
    ExampleResult = Data.define(:name, :status, :lines, :failure, :release_failures) do
      def initialize(name:, status:, lines:, failure: nil, release_failures: [])
        super(name: name, status: status, lines: lines, failure: failure,
              release_failures: release_failures.dup.freeze)
      end
    end

    # The persisted run result for one oath file. `oath_path` uses POSIX
    # separators and is relative to the workspace root; `source_hash` is
    # Hashing.hash_source over the oath as it was run, so a reader can tell
    # whether the offsets still apply to the buffer in front of it.
    # An oath other than this one that contributed steps to the run, with its
    # source hash as run (ADR 0016).
    ReferencedDocument = Data.define(:path, :source_hash)

    # `group` is the group the run picked with VARAR_GROUP (ADR 0020); nil when
    # it ran every example, and then absent on the wire.
    OathResults = Data.define(:version, :oath_path, :source_hash, :examples, :documents, :group) do
      def initialize(version:, oath_path:, source_hash:, examples:, documents: [], group: nil)
        super
      end
    end

    # Projection of OathResults onto the JSON shape of .varar/<oath_path>.json.
    #
    # The wire format is the TypeScript one (ADR 0014): camelCase names,
    # declaration order, and the optional members absent rather than null so a
    # reader that predates them still parses the file. Pure — writing the file
    # is the shell's job.
    module Results
      module_function

      def to_wire(results)
        out = { 'version' => results.version }
        out['group'] = results.group unless results.group.nil?
        out['oathPath'] = results.oath_path
        out['sourceHash'] = results.source_hash
        unless results.documents.empty?
          out['documents'] = results.documents.map { |d| { 'path' => d.path, 'sourceHash' => d.source_hash } }
        end
        out['examples'] = results.examples.map { |e| example_to_wire(e) }
        out
      end

      def example_to_wire(example)
        out = { 'name' => example.name, 'status' => example.status, 'lines' => example.lines.to_a }
        out['failure'] = failure_to_wire(example.failure) if example.failure
        unless example.release_failures.empty?
          out['releaseFailures'] = example.release_failures.map { |f| failure_to_wire(f) }
        end
        out
      end

      def failure_to_wire(failure)
        out = { 'line' => failure.line, 'message' => failure.message, 'stack' => failure.stack }
        out['cells'] = failure.cells.map { |c| cell_to_wire(c) } if failure.cells && !failure.cells.empty?
        out['anchor'] = { 'from' => failure.anchor.from, 'to' => failure.anchor.to } if failure.anchor
        out['docPath'] = failure.doc_path if failure.doc_path
        out
      end

      def cell_to_wire(cell)
        out = { 'from' => cell.from, 'to' => cell.to, 'actual' => cell.actual }
        out['replacement'] = cell.replacement unless cell.replacement.nil?
        out['mediaType'] = cell.media_type if cell.media_type
        if cell.difference
          how = { 'summary' => cell.difference.summary }
          how['path'] = cell.difference.path if cell.difference.path
          how['mediaType'] = cell.difference.media_type if cell.difference.media_type
          out['difference'] = how
        end
        out
      end
    end
  end
end
