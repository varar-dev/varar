# frozen_string_literal: true

require 'spec_helper'
require 'tmpdir'
require 'fileutils'
require 'varar/minitest'

module Varar
  ::RSpec.describe Minitest do
    def corpus_dir
      dir = __dir__
      dir = File.dirname(dir) until File.directory?(File.join(dir, 'conformance', 'bundles')) || dir == '/'
      File.join(dir, 'conformance', 'bundles')
    end

    # Build a throwaway project from a conformance bundle (its example.md +
    # *.steps.rb) with a matching varar.config.json.
    def project_from_bundle(tmp, bundle, oath_name)
      src = File.join(corpus_dir, bundle)
      FileUtils.mkdir_p(File.join(tmp, 'steps'))
      FileUtils.cp(File.join(src, 'example.md'), File.join(tmp, oath_name))
      FileUtils.cp(Dir.glob(File.join(src, '*.steps.rb')).first, File.join(tmp, 'steps'))
      File.write(File.join(tmp, 'varar.config.json'),
                 '{"docs":{"include":["*.md"]},"steps":["steps/*.steps.rb"]}')
    end

    it 'generates one Test subclass per oath with a passing method for a passing example' do
      Dir.mktmpdir do |tmp|
        project_from_bundle(tmp, '01-roman-numerals', 'pass.md')
        namespace = Module.new
        described_class.generate_tests(namespace, root: tmp)

        klass = namespace.constants.map { |c| namespace.const_get(c) }.first
        expect(klass.ancestors).to include(::Minitest::Test)
        methods = klass.instance_methods(false).grep(/^test_/)
        expect(methods).not_to be_empty
        methods.each do |m|
          expect { klass.new(m.to_s).public_send(m) }.not_to raise_error
        end
      end
    end

    it 'a doc-string mismatch surfaces as a Minitest::Assertion (a failure)' do
      Dir.mktmpdir do |tmp|
        project_from_bundle(tmp, '06-doc-string-mismatch', 'fail.md')
        namespace = Module.new
        described_class.generate_tests(namespace, root: tmp)

        klass = namespace.constants.map { |c| namespace.const_get(c) }.first
        method = klass.instance_methods(false).grep(/^test_/).first
        expect { klass.new(method.to_s).public_send(method) }.to raise_error(::Minitest::Assertion)
      end
    end

    # The drift gate (ADR 0002). Having the drift machinery available is not the
    # same as calling it — an adapter can be fully conformance-green and reconcile
    # nothing (issue #69). The end-to-end counterpart is the adapter smoke
    # contract, which runs the real `rake test` against a drifted baseline; see
    # conformance/adapter/README.md.
    describe 'the drift gate' do
      # A prose paragraph the plan never turns into an example, followed by one it
      # does. Recording the prose in the baseline is what a renamed or deleted step
      # definition leaves behind — the same probe conformance/adapter/smoke.sh uses.
      let(:prose) { "You're really not going to like it" }

      def drift_project(tmp, prose)
        FileUtils.mkdir_p(File.join(tmp, 'steps'))
        File.write(File.join(tmp, 'varar.config.json'),
                   '{"docs":{"include":["*.md"]},"steps":["steps/*.steps.rb"]}')
        File.write(File.join(tmp, 'w.md'), "#{prose}.\n\nlife, the universe and everything is 42.\n")
        File.write(File.join(tmp, 'steps', 'w.steps.rb'), <<~RUBY)
          # frozen_string_literal: true
          require 'varar'
          steps do
            sensor('life, the universe and everything is {int}') { 42 }
          end
        RUBY
      end

      def drifted_baseline(tmp, prose)
        File.write(File.join(tmp, 'varar.lock'), "#{Core::Drifts::LOCK_HEADER}\nw.md\t#{prose}\n")
      end

      # A version 2 lock, as written before ADR 0017.
      def legacy_baseline(tmp, prose)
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
          drift_project(tmp, prose)
          legacy_baseline(tmp, prose)
          namespace = Module.new
          described_class.generate_tests(namespace, root: tmp)
          klass = namespace.constants.map { |c| namespace.const_get(c) }.first
          # The legacy baseline is read: its prose paragraph drifts.
          expect(klass.instance_methods(false).grep(/^test_var_drift_/)).not_to be_empty

          ENV['VARAR_UPDATE'] = '1'
          begin
            described_class.generate_tests(Module.new, root: tmp)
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
          drift_project(tmp, prose)
          described_class.generate_tests(Module.new, root: tmp)
          expect(File.read(File.join(tmp, 'varar.lock'))).to include('w.md')
        end
      end

      it 'defines a failing test method per drift, and preserves the baseline' do
        Dir.mktmpdir do |tmp|
          drift_project(tmp, prose)
          drifted_baseline(tmp, prose)
          before = File.read(File.join(tmp, 'varar.lock'))

          namespace = Module.new
          described_class.generate_tests(namespace, root: tmp)
          klass = namespace.constants.map { |c| namespace.const_get(c) }.first
          drift_methods = klass.instance_methods(false).grep(/^test_var_drift_/)

          expect(drift_methods).not_to be_empty
          drift_methods.each do |m|
            expect { klass.new(m.to_s).public_send(m) }
              .to raise_error(::Minitest::Assertion, /no longer matches any step/)
          end
          # The baseline is preserved, not silently re-recorded, while drift stands.
          expect(File.read(File.join(tmp, 'varar.lock'))).to eq(before)
        end
      end

      it 'accepts the drift and re-records with VARAR_UPDATE=1' do
        Dir.mktmpdir do |tmp|
          drift_project(tmp, prose)
          drifted_baseline(tmp, prose)
          namespace = Module.new
          ENV['VARAR_UPDATE'] = '1'
          begin
            described_class.generate_tests(namespace, root: tmp)
          ensure
            ENV.delete('VARAR_UPDATE')
          end

          klass = namespace.constants.map { |c| namespace.const_get(c) }.first
          expect(klass.instance_methods(false).grep(/^test_var_drift_/)).to be_empty
          expect(File.read(File.join(tmp, 'varar.lock'))).not_to include(prose)
        end
      end

      it 'names a paragraph that became an example on stderr when it rewrites the baseline (#120)' do
        Dir.mktmpdir do |tmp|
          drift_project(tmp, prose)
          drifted_baseline(tmp, prose)
          ENV['VARAR_UPDATE'] = '1'
          begin
            expect { described_class.generate_tests(Module.new, root: tmp) }
              .to output(/varar: w\.md:3 became an example: "life, the universe and everything is 42"/).to_stderr
          ensure
            ENV.delete('VARAR_UPDATE')
          end
        end
      end
    end

    # Plan diagnostics are authoring mistakes and fail the run (ADR 0016): one
    # failing test per diagnostic, in the oath's own class, named
    # varar:diagnostic:<code> and failing with a located message. The end-to-end
    # counterpart is the smoke contract's diagnostic-fails check.
    describe 'plan diagnostics' do
      # The oath's generated class: each test method paired with its failure
      # message (nil when it passed).
      def outcomes(tmp, oath, diagnostics: '{}')
        FileUtils.mkdir_p(File.join(tmp, 'steps'))
        File.write(File.join(tmp, 'varar.config.json'),
                   %({"docs":{"include":["*.md"]},"steps":["steps/*.steps.rb"],"diagnostics":#{diagnostics}}))
        File.write(File.join(tmp, 'd.md'), oath)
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
        namespace = Module.new
        described_class.generate_tests(namespace, root: tmp)
        klass = namespace.constants.map { |c| namespace.const_get(c) }.first
        klass.instance_methods(false).grep(/^test_/).to_h do |m|
          klass.new(m.to_s).public_send(m)
          [m.to_s, nil]
        rescue ::Minitest::Assertion => e
          [m.to_s, e.message]
        end
      end

      it 'fails a dangling reference block as varar:diagnostic:reference-not-found' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp, "# Probe\n\n[Nowhere](./nowhere.md)\n")
          expect(result.keys).to eq(['test_varar:diagnostic:reference-not-found_3'])
          expect(result.values.first).to start_with('d.md:3:1: Reference to "Nowhere"')
        end
      end

      it 'fails an ambiguous step as varar:diagnostic:ambiguous-match' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp, "the answer is ambiguous.\n")
          expect(result).to include('test_varar:diagnostic:ambiguous-match_1' => start_with('d.md:1:1: Ambiguous step'))
        end
      end

      it 'fails an oath in which nothing matches a step as varar:diagnostic:oath-without-examples (#220)' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp, "# Notes\n\nJust prose.\n")
          expect(result.keys).to eq(['test_varar:diagnostic:oath-without-examples_1'])
          expect(result.values.first).to start_with('d.md:1:1: This oath has no example')
        end
      end

      # The level in varar.config.json's `diagnostics` decides (#220): `error`
      # fails the run, the default (`warn`) does not.
      it 'fails an example without a sensor as varar:diagnostic:example-without-sensor at the error level' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp, "# Probe\n\nI press the button.\n",
                            diagnostics: '{"example-without-sensor":"error"}')
          expect(result.keys.grep(/varar:diagnostic:/)).to eq(['test_varar:diagnostic:example-without-sensor_3'])
          expect(result['test_varar:diagnostic:example-without-sensor_3']).to eq(
            "d.md:3:1: This example has no sensor, so it checks nothing but that its steps don't throw. " \
            'Write a sensor for the outcome it describes.'
          )
          expect(result.except('test_varar:diagnostic:example-without-sensor_3').values).to eq([nil])
        end
      end

      it 'passes an example without a sensor at the default level' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp, "# Probe\n\nI press the button.\n")
          expect(result.values).to eq([nil])
        end
      end

      it 'defines no diagnostic test for an oath without diagnostics' do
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
        FileUtils.mkdir_p(File.join(tmp, 'steps'))
        File.write(File.join(tmp, 'varar.config.json'),
                   '{"docs":{"include":["*.md"]},"steps":["steps/*.steps.rb"]}')
        File.write(File.join(tmp, 'r.md'), oath)
        File.write(File.join(tmp, 'steps', 'r.steps.rb'), step_file)
        namespace = Module.new
        described_class.generate_tests(namespace, root: tmp)
        klass = namespace.constants.map { |c| namespace.const_get(c) }.first
        klass.instance_methods(false).grep(/^test_/).to_h do |m|
          klass.new(m.to_s).public_send(m)
          [m.to_s, nil]
        rescue StandardError, ::Minitest::Assertion => e
          [m.to_s, e.message]
        end
      end

      it 'fails a passing example whose release raised, and appends release errors to a failure' do
        Dir.mktmpdir do |tmp|
          result = outcomes(tmp)
          expect(result['test_passes']).to eq("releasing the example's state failed: the door jammed")
          expect(result['test_fails']).to eq(
            "the roof fell in\n\nReleasing the example's state also failed:\n  - the door jammed"
          )
          expect(result['test_mismatches']).to end_with(
            "\n\nReleasing the example's state also failed:\n  - the door jammed"
          )
        end
      end
    end

    # ADR 0020: VARAR_GROUP picks a group; examples outside it are skipped
    # with Minitest's own skip, and the factory sees the group.
    describe 'groups' do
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

      it 'runs the selected examples and skips the others' do
        Dir.mktmpdir do |tmp|
          project(tmp, 'smoke')
          namespace = Module.new
          described_class.generate_tests(namespace, root: tmp)
          klass = namespace.constants.map { |c| namespace.const_get(c) }.first
          expect { klass.new('test_tagged').test_tagged }.not_to raise_error
          expect { klass.new('test_untagged').test_untagged }.to raise_error(::Minitest::Skip, /VARAR_GROUP=smoke/)
          expect($varar_groups_seen).to eq(['smoke']) # rubocop:disable Style/GlobalVars
        end
      end

      it 'fails an undeclared group before any example runs' do
        Dir.mktmpdir do |tmp|
          project(tmp, 'nope')
          expect { described_class.generate_tests(Module.new, root: tmp) }
            .to raise_error(ArgumentError, /\AVARAR_GROUP=nope names no group in varar.config.json/)
        end
      end
    end
  end
end
