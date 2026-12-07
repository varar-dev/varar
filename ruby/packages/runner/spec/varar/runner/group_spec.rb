# frozen_string_literal: true

require 'spec_helper'
require 'fileutils'
require 'tmpdir'
require 'varar/runner'

# ADR 0020's shell half: which group a run picked, and its selector resolved
# against the project. Translated from group.test.ts.
module Varar
  ::RSpec.describe Runner do
    def config(groups)
      Config::Config.new(groups: groups)
    end

    it 'picks no group when VARAR_GROUP is unset or empty' do
      expect(described_class.group_from_env({})).to be_nil
      expect(described_class.group_from_env({ 'VARAR_GROUP' => '' })).to be_nil
      expect(described_class.group_from_env({ 'VARAR_GROUP' => 'browser' })).to eq('browser')
    end

    it 'names the declared groups when the picked one is undeclared' do
      expect { described_class.resolve_group('/x', config({}), 'nope', []) }.to raise_error(
        'VARAR_GROUP=nope names no group in varar.config.json (it declares no groups)'
      )
      groups = { 'sql' => Config::TagSelector.new(tags: ['a']), 'browser' => Config::TagSelector.new(tags: ['b']) }
      expect { described_class.resolve_group('/x', config(groups), 'nope', []) }.to raise_error(
        'VARAR_GROUP=nope names no group in varar.config.json (declared: browser, sql)'
      )
    end

    it 'selects, for a glob group, only the discovered oaths its globs match' do
      Dir.mktmpdir('varar-group-') do |root|
        FileUtils.mkdir_p(File.join(root, 'varar', 'sql'))
        %w[varar/sql/a.md varar/sql/wip.md varar/b.md].each { |p| File.write(File.join(root, p), '') }
        groups = { 'sql' => Config::GlobSelector.new(include: ['varar/sql/**'], exclude: []) }
        selector = described_class.resolve_group(root, config(groups), 'sql', ['varar/sql/a.md', 'varar/b.md'])
        expect(selector).to eq(Core::GlobSelection.new(oath_paths: ['varar/sql/a.md']))
      end
    end

    it 'reads the selection file of a file group, and a missing one is an error' do
      Dir.mktmpdir('varar-group-') do |root|
        File.write(File.join(root, 'b.select'), "varar/a.md\n")
        groups = { 'browser' => Config::FileSelector.new(path: 'b.select'), 'x' => Config::FileSelector.new(path: 'gone.select') }
        expect(described_class.resolve_group(root, config(groups), 'browser', []))
          .to eq(Core::FileSelection.new(path: 'b.select', text: "varar/a.md\n"))
        expect { described_class.resolve_group(root, config(groups), 'x', []) }
          .to raise_error('gone.select: the selection file of group "x" does not exist')
      end
    end

    it 'selects over every planned oath at once, and fails on a line that selects nothing' do
      plan = Struct.new(:examples)
      example = Struct.new(:key, :tags)
      plans = [
        Runner::PlannedOath.new(path: 'varar/a.md', source: '',
                                plan: plan.new([example.new('A', ['smoke']), example.new('B', [])])),
        Runner::PlannedOath.new(path: 'varar/b.md', source: '', plan: plan.new([example.new('C', [])]))
      ]
      expect(described_class.selected_keys(nil, plans)).to be_nil
      expect(described_class.selected_keys(Core::TagSelection.new(tags: ['smoke']), plans))
        .to eq(Set[%w[varar/a.md A]])
      expect(described_class.selected_keys(Core::FileSelection.new(path: 's', text: "varar/b.md\n"), plans))
        .to eq(Set[%w[varar/b.md C]])
      expect do
        described_class.selected_keys(Core::FileSelection.new(path: 's', text: "varar/gone.md\n"), plans)
      end.to raise_error(Core::SelectionError, 's:1: no example is in varar/gone.md')
    end

    it 'writes a group run under .varar/<group>/' do
      expect(Runner::Results.result_file_path('/p', 'varar/a.md', 'browser')).to eq('/p/.varar/browser/varar/a.md.json')
      expect(Runner::Results.result_file_path('/p', 'varar/a.md')).to eq('/p/.varar/varar/a.md.json')
    end
  end
end
