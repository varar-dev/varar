# frozen_string_literal: true

require 'spec_helper'
require 'tmpdir'
require 'varar/config'

module Varar
  # read_config is the filesystem edge over parse_config (issue #11).
  # These pin the pure half directly: a caller holding the text — an editor
  # buffer, the LSP, an in-memory fixture — must be able to validate it without
  # inventing a file. The byte-for-byte behaviour of both is gated by the shared
  # corpus in config_conformance_spec.rb.
  ::RSpec.describe Config do
    describe '.parse_config' do
      it 'reads every key without touching the filesystem' do
        cfg = described_class.parse_config(
          '{"docs": {"include": ["a/**/*.md"], "exclude": ["a/wip/**"]}, ' \
          '"steps": ["spec/**/*.steps.rb"], "snippets": {"ruby": "R"}}',
          '<memory>'
        )

        expect(cfg.docs_include).to eq(['a/**/*.md'])
        expect(cfg.docs_exclude).to eq(['a/wip/**'])
        expect(cfg.steps).to eq(['spec/**/*.steps.rb'])
        expect(cfg.snippets).to eq({ 'ruby' => 'R' })
      end

      it 'labels errors with the given source' do
        expect { described_class.parse_config('{oops', 'buffer://untitled') }
          .to raise_error(ArgumentError, %r{buffer://untitled})
      end

      it 'parses an empty object as the empty config' do
        expect(described_class.parse_config('{}', '<memory>')).to eq(Config::Config.new)
      end

      def read_diagnostics(diagnostics)
        described_class.parse_config(%({ "diagnostics": #{diagnostics} }), 'varar.config.json').diagnostics
      end

      it 'reads a level per configurable diagnostic, sparsely' do
        expect(read_diagnostics('{ "example-without-sensor": "error" }')).to eq({ 'example-without-sensor' => 'error' })
        expect(read_diagnostics('{}')).to eq({})
        expect(read_diagnostics('null')).to eq({})
      end

      it 'fails on an unknown diagnostic code or level' do
        expect { read_diagnostics('{ "example-without-sensors": "error" }') }.to raise_error(
          ArgumentError,
          /varar\.config\.json: unknown key "diagnostics\.example-without-sensors" \(known: example-without-sensor\)/
        )
        expect { read_diagnostics('{ "example-without-sensor": "strict" }') }.to raise_error(
          ArgumentError, /"diagnostics\.example-without-sensor" must be one of off, warn, error/
        )
        expect { read_diagnostics('["example-without-sensor"]') }
          .to raise_error(ArgumentError, /"diagnostics" must be an object/)
      end

      # The config gem depends on nothing, so it names the configurable codes
      # itself; the core holds their defaults. The two must list the same codes.
      it 'knows exactly the diagnostics the core has a default level for' do
        require 'varar/core'
        expect(Config::CONFIGURABLE_DIAGNOSTICS).to eq(Core::DEFAULT_DIAGNOSTIC_LEVELS.keys)
      end
    end

    describe '.read_config' do
      it 'returns the empty config when there is no file' do
        Dir.mktmpdir { |tmp| expect(described_class.read_config(tmp)).to eq(Config::Config.new) }
      end

      it 'delegates to parse_config, labelling errors with the path' do
        Dir.mktmpdir do |tmp|
          File.write(File.join(tmp, 'varar.config.json'), '{oops')
          expect { described_class.read_config(tmp) }
            .to raise_error(ArgumentError, /varar\.config\.json/)
        end
      end
    end
  end
end
