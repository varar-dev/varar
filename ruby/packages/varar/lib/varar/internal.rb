# frozen_string_literal: true

require 'varar/core'
require 'varar/run_context'

module Varar
  # The module-scope step-registration accumulator behind the block DSL
  # `steps(...) do stimulus(...); sensor(...) end`. Mirrors @varar/varar's
  # internal.ts. A step file, when loaded, calls steps() once; the Builder its
  # block registers into these accumulators. The runner/harness then reads
  # them via build_registry / context_factory.
  module Internal
    # The two context ports the core's executor calls (ADR 0021): create a step
    # file's state for one example, and release what its factory `use`d once
    # the example ends.
    StateContexts = Data.define(:create_context, :release_context)

    @steps = []
    @context_factories_by_file = {}
    @custom_types = []

    class << self
      # Register a file's state factory and return a Builder whose
      # stimulus/sensor/param methods accumulate that file's steps. +factory+
      # is a callable (or nil for empty state); +source_file+ keys the
      # per-file context factory. Raises if called twice for one file.
      def register(factory, source_file)
        raise "steps() called more than once in #{source_file}" if @context_factories_by_file.key?(source_file)

        @context_factories_by_file[source_file] = factory || -> { {} }
        Builder.new
      end

      # Accumulate one step. The handler's source_location anchors it to the
      # line the block is written on.
      def add_step(expression, handler, kind)
        file, line = handler.source_location
        @steps << {
          expression: expression, source_file: file, source_line: line,
          handler: handler, kind: kind
        }
        nil
      end

      # Accumulate one custom parameter type. +source_file+/+source_line+ say
      # where it was declared — only so a duplicate-name or built-in-name
      # error can point at the declaration(s).
      def add_custom_type(name, regexp, parse, format, source_file = nil, source_line = nil)
        @custom_types << Core::ParameterTypeDefinition.new(
          name: name, regexp: regexp, parse: parse, format: format,
          source_file: source_file, source_line: source_line
        )
        nil
      end

      # The StateContexts for the core's executor. +create_context+ invokes the
      # file's factory ({} if none), handing it the example's RunContext when it
      # takes an argument — a factory written `-> { ... }` keeps working.
      # +release_context+ runs the release blocks that factory registered with
      # `use`. `scope` tells one example's run from another's. +group+ is the
      # group picked for the run (ADR 0020); every factory sees it on its run
      # context.
      def context_factory(group = nil)
        factories = @context_factories_by_file.dup
        runs = {}.compare_by_identity
        lock = Mutex.new
        create = lambda do |step_file, scope|
          run = ExampleRun.new(group)
          lock.synchronize { (runs[scope] ||= {})[step_file] = run }
          factory = factories[step_file]
          next {} unless factory

          factory.arity.zero? ? factory.call : factory.call(run.context)
        end
        release = lambda do |step_file, _state, failure, scope|
          run = lock.synchronize do
            by_file = runs[scope]
            found = by_file&.delete(step_file)
            runs.delete(scope) if by_file && by_file.empty?
            found
          end
          run ? run.release(failure) : []
        end
        StateContexts.new(create_context: create, release_context: release)
      end

      # Build a Core::Registry: custom parameter types first (so expressions
      # can reference them), then steps in registration order — so a step may
      # name a type declared after it, in its own file or in one loaded later.
      # Parameter types live in ONE registry for the whole project.
      #
      # This only hands the collected declarations to the pure core's
      # build_registry, which raises for author-wiring errors (worded as
      # conformance/registry pins): a parameter type declared twice or under a
      # built-in's name, a duplicate step expression, and a step naming a
      # parameter type nobody declares.
      def build_registry
        steps = @steps.map do |step|
          Core::StepDefinition.new(
            expression: step[:expression],
            expression_source_file: step[:source_file],
            expression_source_line: step[:source_line],
            handler: step[:handler],
            kind: step[:kind]
          )
        end
        Core::Registries.build_registry(parameter_types: @custom_types, steps: steps)
      end

      # Clear all accumulated state (between isolated runs / harness bundles).
      def reset_builder
        @steps = []
        @context_factories_by_file = {}
        @custom_types = []
      end

      # Conformance-harness accessor: custom parameter types projected to the
      # {"name","regexp"} wire shape. `regexp` is the bare source (Regexp#source
      # or the string as authored) — the cross-port convention.
      def custom_parameter_types
        @custom_types.map do |type|
          regexp = type.regexp
          regexp = regexp.source if regexp.is_a?(Regexp)
          unless regexp.is_a?(String)
            raise "parameter type #{type.name.inspect}: regexp arrays are not supported " \
                  'by the conformance projection yet'
          end
          { 'name' => type.name, 'regexp' => regexp }
        end
      end
    end

    # The block-scoped authoring DSL. A Builder is `instance_eval`-ed with the
    # `steps` block, so authors write bare `stimulus`/`sensor`/`param` calls;
    # each delegates to the accumulator above.
    class Builder
      def stimulus(expression, &handler)
        Internal.add_step(expression, handler, 'stimulus')
      end

      def sensor(expression, &handler)
        Internal.add_step(expression, handler, 'sensor')
      end

      def param(name, regexp, parse: nil, format: nil)
        site = caller_locations(1, 1).first
        Internal.add_custom_type(name, regexp, parse, format, site.path, site.lineno)
      end
    end
  end
end
