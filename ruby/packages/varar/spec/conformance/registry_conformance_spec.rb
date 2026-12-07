# frozen_string_literal: true

require 'json'

require 'spec_helper'
require 'varar'
require 'varar/registry'

module Varar
  # Reproduces the shared conformance corpus' registry.json goldens
  # byte-for-byte (registration stage). Loads each bundle's *.steps.rb via the
  # facade, then projects the built registry. Mirrors var/tests/conformance.
  ::RSpec.describe 'registry conformance' do
    def self.corpus_dir
      dir = __dir__
      dir = File.dirname(dir) until File.directory?(File.join(dir, 'conformance', 'bundles')) || dir == '/'
      File.join(dir, 'conformance', 'bundles')
    end

    corpus = corpus_dir

    Dir.children(corpus).sort.each do |bundle|
      golden = File.join(corpus, bundle, 'golden', 'registry.json')
      # A bundle may carry several step files (29-shared-parameter-type); they
      # load in name order (Dir.glob sorts), as in every port's harness.
      steps_rbs = Dir.glob(File.join(corpus, bundle, '*.steps.rb'))

      it "#{bundle} — registry.json matches golden" do
        raise "no golden for bundle #{bundle}: #{golden}" unless File.exist?(golden)
        raise "no Ruby step fixture (*.steps.rb) for bundle #{bundle}" if steps_rbs.empty?

        RegistryGlue.reset_builder
        steps_rbs.each { |steps_rb| load steps_rb }
        registry = RegistryGlue.build_registry
        actual = Core::Conformance.to_registry_artifact(registry, RegistryGlue.custom_parameter_types)
        expect(actual).to eq(JSON.parse(File.read(golden, encoding: 'UTF-8')))
      end
    end
  end
end
