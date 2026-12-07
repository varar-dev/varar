# frozen_string_literal: true

require 'varar'
require 'varar/registry'

module Varar
  module Runner
    # The registry + the per-file context ports (create and release, ADR 0021)
    # built from loaded step files.
    LoadedSteps = Data.define(:registry, :contexts)

    module_function

    # Reset the accumulator, load (execute) every step file matching
    # +step_globs+ under +root+, and build the registry + context factory.
    # +group+ is the group the run picked (ADR 0020): every factory receives
    # it on its run context.
    def load_steps(step_globs, root, group: nil)
      RegistryGlue.reset_builder
      files = []
      step_globs.each do |g|
        files.concat(Dir.glob(g, base: root).map { |rel| File.join(root, rel) })
      end
      files.select { |p| File.file?(p) }.uniq.sort.each { |path| load path }
      LoadedSteps.new(registry: RegistryGlue.build_registry, contexts: RegistryGlue.context_factory(group))
    end
  end
end
