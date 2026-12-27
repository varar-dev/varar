# frozen_string_literal: true

require 'spec_helper'
require 'json'
require 'tmpdir'
require 'varar/rspec'

module Varar
  # The RSpec adapter is exercised end-to-end by examples/ruby-rspec (run via
  # the real `rspec` binary). Here we unit-test the failure classification and
  # that generate no-ops cleanly on a project with no oaths.
  ::RSpec.describe RSpec do
    describe '.var_diff_error?' do
      it 'classifies var diff/shape errors as failures' do
        expect(described_class.var_diff_error?(Core::ReturnShapeError.new('x'))).to be(true)
        expect(described_class.var_diff_error?(Core::UnexpectedPassError.new)).to be(true)
        expect(described_class.var_diff_error?(Core::CellMismatchError.new([]))).to be(true)
      end

      it 'does not classify arbitrary errors as failures' do
        expect(described_class.var_diff_error?(RuntimeError.new('boom'))).to be(false)
      end
    end

    it 'generate no-ops when the project has no specs' do
      Dir.mktmpdir do |tmp|
        File.write(File.join(tmp, 'varar.config.json'),
                   '{"docs":{"include":["*.md"]},"steps":["steps/*.steps.rb"]}')
        expect { described_class.generate(root: tmp) }.not_to raise_error
      end
    end

    # The drift gate (ADR 0002). `generate` reconciling at all is the thing worth
    # pinning here — an adapter can have every drift function available and never
    # call one (see conformance/adapter/README.md and issue #69). The reported
    # failure itself is gated end-to-end by the adapter smoke contract, which runs
    # the real `rspec` binary against a drifted baseline.
    describe 'the drift gate' do
      # `generate` registers example groups in the global RSpec world. Restore it,
      # so these specs cannot perturb the suite that is running them.
      around do |example|
        registered = ::RSpec.world.example_groups.dup
        example.run
        ::RSpec.world.example_groups.replace(registered)
      end

      # A prose paragraph the plan never turns into an example, followed by one it
      # does. Recording the prose in the baseline is what a renamed or deleted step
      # definition leaves behind — the same probe conformance/adapter/smoke.sh uses.
      let(:prose) { "You're really not going to like it" }
      let(:oath) { "#{prose}.\n\nlife, the universe and everything is 42.\n" }

      def project(tmp)
        File.write(File.join(tmp, 'varar.config.json'),
                   '{"docs":{"include":["*.md"]},"steps":["steps/*.steps.rb"]}')
        File.write(File.join(tmp, 'w.md'), oath)
        Dir.mkdir(File.join(tmp, 'steps'))
        File.write(File.join(tmp, 'steps', 'w.steps.rb'), <<~RUBY)
          # frozen_string_literal: true
          require 'varar'
          steps do
            sensor('life, the universe and everything is {int}') { 42 }
          end
        RUBY
      end

      def drifted_baseline(tmp)
        File.write(File.join(tmp, 'varar.lock'), "#{Core::Drifts::LOCK_HEADER}\nw.md\t#{prose}\n")
      end

      # A version 2 lock, as written before ADR 0017.
      def legacy_baseline(tmp)
        File.write(File.join(tmp, 'varar.lock.json'), <<~JSON)
          {
            "version": 2,
            "oaths": {
              "w.md": {
                "sourceHash": "fnv1a:00000000",
                "examples": [{ "name": #{prose.inspect}, "line": 1 }]
              }
            }
          }
        JSON
      end

      it 'reads a version 2 varar.lock.json, and a clean run replaces it with varar.lock' do
        Dir.mktmpdir do |tmp|
          project(tmp)
          legacy_baseline(tmp)
          existing = ::RSpec.world.example_groups.dup
          described_class.generate(root: tmp)
          defined_now = (::RSpec.world.example_groups - existing)
                        .flat_map { |group| group.examples.map(&:description) }
          # The legacy baseline is read: its prose paragraph drifts.
          expect(defined_now).to include(a_string_matching(/drift/))

          ENV['VARAR_UPDATE'] = '1'
          begin
            described_class.generate(root: tmp)
          ensure
            ENV.delete('VARAR_UPDATE')
          end
          expect(File.exist?(File.join(tmp, 'varar.lock.json'))).to be(false)
          expect(File.read(File.join(tmp, 'varar.lock')))
            .to eq("#{Core::Drifts::LOCK_HEADER}\nw.md\tlife, the universe and everything is 42\n")
        end
      end

      it 'records the baseline on a clean run' do
        Dir.mktmpdir do |tmp|
          project(tmp)
          described_class.generate(root: tmp)
          expect(File.read(File.join(tmp, 'varar.lock'))).to include('w.md')
        end
      end

      it 'defines a failing example per drift, and preserves the baseline' do
        Dir.mktmpdir do |tmp|
          project(tmp)
          drifted_baseline(tmp)
          before = File.read(File.join(tmp, 'varar.lock'))

          existing = ::RSpec.world.example_groups.dup
          described_class.generate(root: tmp)
          defined_now = (::RSpec.world.example_groups - existing)
                        .flat_map { |group| group.examples.map(&:description) }

          expect(defined_now).to include(a_string_matching(/drift/))
          # The baseline is preserved, not silently re-recorded, while drift stands.
          expect(File.read(File.join(tmp, 'varar.lock'))).to eq(before)
        end
      end

      it 'accepts the drift and re-records with VARAR_UPDATE=1' do
        Dir.mktmpdir do |tmp|
          project(tmp)
          drifted_baseline(tmp)
          ENV['VARAR_UPDATE'] = '1'
          begin
            described_class.generate(root: tmp)
          ensure
            ENV.delete('VARAR_UPDATE')
          end
          expect(File.read(File.join(tmp, 'varar.lock'))).not_to include(prose)
        end
      end

      it 'names a paragraph that became an example on stderr when it rewrites the baseline (#120)' do
        Dir.mktmpdir do |tmp|
          project(tmp)
          drifted_baseline(tmp)
          ENV['VARAR_UPDATE'] = '1'
          begin
            expect { described_class.generate(root: tmp) }
              .to output(/varar: w\.md:3 became an example: "life, the universe and everything is 42"/).to_stderr
          ensure
            ENV.delete('VARAR_UPDATE')
          end
        end
      end
    end

    # Plan diagnostics are authoring mistakes and fail the run (ADR 0016): one
    # failing example per diagnostic, in the oath's own group, named
    # varar:diagnostic:<code> and failing with a located message. The end-to-end
    # counterpart is the smoke contract's diagnostic-fails check.
    describe 'plan diagnostics' do
      around do |example|
        registered = ::RSpec.world.example_groups.dup
        example.run
        ::RSpec.world.example_groups.replace(registered)
      end

      def project(tmp, oath, diagnostics)
        File.write(File.join(tmp, 'varar.config.json'),
                   %({"docs":{"include":["*.md"]},"steps":["steps/*.steps.rb"],"diagnostics":#{diagnostics}}))
        File.write(File.join(tmp, 'd.md'), oath)
        Dir.mkdir(File.join(tmp, 'steps'))
        File.write(File.join(tmp, 'steps', 'd.steps.rb'), <<~RUBY)
          # frozen_string_literal: true
          require 'varar'
          steps do
            stimulus('the {word} is ambiguous') { |_s, _w| nil }
            stimulus('{word} answer is ambiguous') { |_s, _w| nil }
            sensor('the answer is {int}') { 42 }
            stimulus('I press the button') { |_s| nil }
          end
        RUBY
      end

      # The oath's group as generate defines it, run in isolation; each example's
      # description paired with its failure message (nil when it passed).
      def outcomes(tmp, oath, diagnostics: '{}')
        project(tmp, oath, diagnostics)
        existing = ::RSpec.world.example_groups.dup
        described_class.generate(root: tmp)
        group = (::RSpec.world.example_groups - existing).find { |g| g.description == 'd.md' }
        group.run(::RSpec::Core::NullReporter)
        group.examples.to_h { |ex| [ex.description, ex.execution_result.exception&.message] }
      end

      it 'fails a dangling reference block as varar:diagnostic:reference-not-found' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp, "# Probe\n\n[Nowhere](./nowhere.md)\n")
          expect(result.keys).to eq(['varar:diagnostic:reference-not-found at line 3'])
          expect(result.values.first).to start_with('d.md:3:1: Reference to "Nowhere"')
        end
      end

      it 'fails an ambiguous step as varar:diagnostic:ambiguous-match' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp, "the answer is ambiguous.\n")
          name, message = result.find { |n, _| n.include?('varar:diagnostic:ambiguous-match') }
          expect(name).to eq('varar:diagnostic:ambiguous-match at line 1')
          expect(message).to start_with('d.md:1:1: Ambiguous step')
        end
      end

      it 'fails an oath in which nothing matches a step as varar:diagnostic:oath-without-examples (#220)' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp, "# Notes\n\nJust prose.\n")
          expect(result.keys).to eq(['varar:diagnostic:oath-without-examples at line 1'])
          expect(result.values.first).to start_with('d.md:1:1: This oath has no example')
        end
      end

      # The level in varar.config.json's `diagnostics` decides (#220): `error`
      # fails the run, the default (`warn`) does not.
      it 'fails an example without a sensor as varar:diagnostic:example-without-sensor at the error level' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp, "# Probe\n\nI press the button.\n",
                            diagnostics: '{"example-without-sensor":"error"}')
          expect(result.keys).to eq(['Probe', 'varar:diagnostic:example-without-sensor at line 3'])
          expect(result['Probe']).to be_nil
          expect(result.values.last).to eq(
            "d.md:3:1: This example has no sensor, so it checks nothing but that its steps don't throw. " \
            'Write a sensor for the outcome it describes.'
          )
        end
      end

      it 'passes an example without a sensor at the default level' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp, "# Probe\n\nI press the button.\n")
          expect(result).to eq({ 'Probe' => nil })
        end
      end

      it 'defines no diagnostic example for an oath without diagnostics' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp, "the answer is 42.\n")
          expect(result.keys.grep(/varar:diagnostic:/)).to be_empty
          expect(result.values).to all(be_nil)
        end
      end
    end

    # ADR 0021: a release error is reported beside the example's own failure,
    # never instead of it, and fails an example that passed.
    describe 'state release' do
      around do |example|
        registered = ::RSpec.world.example_groups.dup
        example.run
        ::RSpec.world.example_groups.replace(registered)
      end

      # Every example opens a door that jams on release.
      let(:oath) do
        "# R\n\n## passes\n\nI open a jammed door.\n\n" \
          "## fails\n\nI open a jammed door. The roof falls in.\n\n" \
          "## mismatches\n\nI open a jammed door. The answer is 41.\n"
      end

      let(:step_file) do
        <<~RUBY
          # frozen_string_literal: true
          require 'varar'
          steps(->(run) { { door: run.use({ jammed: false }) { |d| raise 'the door jammed' if d[:jammed] } } }) do
            stimulus('I open a jammed door') do |state|
              state[:door][:jammed] = true
              nil
            end
            stimulus('The roof falls in') { |_state| raise 'the roof fell in' }
            sensor('The answer is {int}') { |_state, _n| 42 }
          end
        RUBY
      end

      def outcomes(tmp)
        File.write(File.join(tmp, 'varar.config.json'),
                   '{"docs":{"include":["*.md"]},"steps":["steps/*.steps.rb"]}')
        File.write(File.join(tmp, 'r.md'), oath)
        Dir.mkdir(File.join(tmp, 'steps'))
        File.write(File.join(tmp, 'steps', 'r.steps.rb'), step_file)
        existing = ::RSpec.world.example_groups.dup
        described_class.generate(root: tmp)
        group = (::RSpec.world.example_groups - existing).find { |g| g.description == 'r.md' }
        group.run(::RSpec::Core::NullReporter)
        group.examples.to_h { |ex| [ex.description, ex.execution_result.exception&.message] }
      end

      it 'fails a passing example whose release raised, and appends release errors to a failure' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp)
          expect(result['passes']).to eq("releasing the example's state failed: the door jammed")
          expect(result['fails']).to eq(
            "the roof fell in\n\nReleasing the example's state also failed:\n  - the door jammed"
          )
          expect(result['mismatches']).to end_with(
            "\n\nReleasing the example's state also failed:\n  - the door jammed"
          )
        end
      end

      it 'writes releaseFailures in the run result, beside the failure' do
        Dir.mktmpdir do |tmp|
          outcomes(tmp)
          written = JSON.parse(File.read(File.join(tmp, '.varar', 'r.md.json')))
          expect(written['version']).to eq(3)
          by_name = written['examples'].to_h { |e| [e['name'], e] }
          expect(by_name['passes']).not_to have_key('failure')
          expect(by_name['passes']['status']).to eq('failed')
          expect(by_name['passes']['releaseFailures'].map { |f| [f['line'], f['message']] })
            .to eq([[5, 'the door jammed']])
          expect(by_name['fails']['failure']['message']).to eq('the roof fell in')
          expect(by_name['fails']['releaseFailures'].map { |f| f['message'] }).to eq(['the door jammed'])
        end
      end
    end

    # ADR 0020: VARAR_GROUP picks a group; examples outside it are skipped
    # with RSpec's own skip, and the factory sees the group.
    describe 'groups' do
      around do |example|
        registered = ::RSpec.world.example_groups.dup
        example.run
        ::RSpec.world.example_groups.replace(registered)
      end

      let(:oath) do
        "# G\n\n## tagged\n\n<!-- @smoke -->\nI note the group.\n\n## untagged\n\nI note the group again.\n"
      end

      let(:step_file) do
        <<~RUBY
          # frozen_string_literal: true
          require 'varar'
          steps(->(run) { { group: run.group } }) do
            stimulus('I note the group( again)') do |state|
              $varar_groups_seen << state[:group]
              nil
            end
          end
        RUBY
      end

      def project(tmp, group)
        FileUtils.mkdir_p(File.join(tmp, 'steps'))
        File.write(File.join(tmp, 'varar.config.json'),
                   '{"docs":{"include":["*.md"]},"steps":["steps/*.steps.rb"],' \
                   '"groups":{"smoke":{"select":"tag","tags":["smoke"]}}}')
        File.write(File.join(tmp, 'g.md'), oath)
        File.write(File.join(tmp, 'steps', 'g.steps.rb'), step_file)
        ENV['VARAR_GROUP'] = group
      end

      around do |example|
        $varar_groups_seen = [] # rubocop:disable Style/GlobalVars
        example.run
      ensure
        ENV.delete('VARAR_GROUP')
      end

      def run_group(tmp)
        existing = ::RSpec.world.example_groups.dup
        described_class.generate(root: tmp)
        group = (::RSpec.world.example_groups - existing).find { |g| g.description == 'g.md' }
        group.run(::RSpec::Core::NullReporter)
        group.examples.to_h { |ex| [ex.description, ex.execution_result.status] }
      end

      it 'runs the selected examples, skips the others, and writes under .varar/<group>/' do
        Dir.mktmpdir do |tmp|
          project(tmp, 'smoke')
          expect(run_group(tmp)).to eq({ 'tagged' => :passed, 'untagged' => :pending })
          expect($varar_groups_seen).to eq(['smoke']) # rubocop:disable Style/GlobalVars
          written = JSON.parse(File.read(File.join(tmp, '.varar', 'smoke', 'g.md.json')))
          expect(written['group']).to eq('smoke')
          expect(written['examples'].map { |e| [e['name'], e['status']] })
            .to eq([%w[tagged passed], %w[untagged skipped]])
          expect(File).not_to exist(File.join(tmp, '.varar', 'g.md.json'))
        end
      end

      it 'fails an undeclared group before any example runs' do
        Dir.mktmpdir do |tmp|
          project(tmp, 'nope')
          expect { described_class.generate(root: tmp) }
            .to raise_error(ArgumentError, /\AVARAR_GROUP=nope names no group in varar.config.json/)
        end
      end
    end
  end
end
