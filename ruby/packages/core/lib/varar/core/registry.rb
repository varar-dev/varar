# frozen_string_literal: true

require 'cucumber/cucumber_expressions/cucumber_expression'
require 'cucumber/cucumber_expressions/parameter_type'
require 'cucumber/cucumber_expressions/parameter_type_registry'
require 'varar/core/cell_diff'
require 'varar/core/step_index'
require 'varar/core/comparator'

module Varar
  module Core
    # One registered step definition. `compiled` is the CucumberExpression;
    # `scan` (a StepScan) is derived from it when the step is registered:
    # what the matcher scans sentences with.
    StepRegistration = Data.define(
      :expression, :expression_source_file, :expression_source_line,
      :handler, :compiled, :kind, :scan
    )

    # A registry of step definitions plus the shared cucumber ParameterTypeRegistry
    # and per-type display formatters (kept beside it because ParameterType
    # can't carry one). Port of registry.ts.
    # +comparators+ are the project's comparators (ADR 0023), in registration
    # order.
    Registry = Data.define(:steps, :parameter_types, :formats, :comparators) do
      def initialize(steps:, parameter_types:, formats:, comparators: [])
        super
      end
    end

    # A parameter type as a step file declared it: the type, plus where.
    ParameterTypeDefinition = Data.define(:name, :regexp, :parse, :format, :source_file, :source_line) do
      def initialize(name:, regexp:, parse: nil, format: nil, source_file: nil, source_line: nil)
        super
      end

      # Where it was declared, as error messages print it.
      def at
        source_file.nil? ? '<unknown>' : "#{source_file}:#{source_line || 0}"
      end
    end

    # A step as a step file declared it, before its expression is compiled.
    StepDefinition = Data.define(
      :expression, :expression_source_file, :expression_source_line, :handler, :kind
    ) do
      def initialize(expression:, expression_source_file:, expression_source_line:, handler:, kind: nil)
        super
      end
    end

    module Registries
      module_function

      # Markdown emphasis, as a built-in {emph} parameter type. Matches the
      # uniform emphasis notations (bold-italic, bold, italic; `*` and `_`
      # delimiters), ordered longest-delimiter-first so `**x**` isn't
      # half-eaten by the `*` branch. Each branch captures the inner text in
      # its own group, so only the outermost delimiter pair is stripped
      # (`**_x_**` -> `_x_`). Byte-identical to the TS port's EMPH_REGEXP.
      EMPH_REGEXP = '\*\*\*([^*]+)\*\*\*|___([^_]+)___|\*\*([^*]+)\*\*|__([^_]+)__|\*([^*]+)\*|_([^_]+)_'

      def create_registry
        seed_builtins(
          Registry.new(
            steps: [],
            parameter_types: Cucumber::CucumberExpressions::ParameterTypeRegistry.new,
            formats: BUILTIN_FORMATS
          )
        )
      end

      # How a {string} is written: in double quotes, in single quotes when the
      # text has a double quote and no single one, and with the double quotes
      # escaped when it has both.
      def format_string(value)
        text = value.to_s
        return "\"#{text}\"" unless text.include?('"')
        return "'#{text}'" unless text.include?("'")

        "\"#{text.gsub('"', '\\\\"')}\""
      end

      # cucumber-expressions' own types have no formatter; these write a value
      # the way the oath does, so a mismatch on one can be accepted (ADR 0024).
      BUILTIN_FORMATS = {
        'int' => ->(value) { CellDiffs.render_cell_value(value) },
        'float' => ->(value) { CellDiffs.render_cell_value(value) },
        'word' => ->(value) { CellDiffs.render_cell_value(value) },
        'string' => ->(value) { Registries.format_string(value) }
      }.freeze

      # Seed Varar's own built-in parameter types (beyond cucumber-expressions'
      # int/float/string/word). Shared by every port so oaths match
      # identically. Built-ins are NOT tracked as custom parameter types, so
      # they never appear in the conformance registry.json projection.
      def seed_builtins(registry)
        define_parameter_type(
          registry,
          name: 'emph',
          regexp: EMPH_REGEXP,
          # Exactly one alternation branch matches, so exactly one group is set.
          parse: ->(*groups) { groups.find { |g| !g.nil? } || '' },
          # Emphasis is distinctive notation; don't auto-suggest it in snippets.
          use_for_snippets: false,
          # Mismatch display renders the value back in single-asterisk emphasis.
          format: ->(value) { "*#{value}*" }
        )
      end

      # Compile +expression+ and append it. Returns a new Registry (the
      # ParameterTypeRegistry is shared by reference but never mutated here).
      # Raises on duplicate expressions, mirroring the TS message, and on an
      # expression naming a parameter type nobody declared — naming the type,
      # the step and where the step was defined.
      def add_step(registry, expression:, expression_source_file:, expression_source_line:, handler:, kind: nil)
        duplicate = registry.steps.find { |s| s.expression == expression }
        if duplicate
          raise "duplicate step definition for \"#{expression}\" at " \
                "#{duplicate.expression_source_file}:#{duplicate.expression_source_line} and " \
                "#{expression_source_file}:#{expression_source_line}"
        end

        compiled = compile(expression, registry, "#{expression_source_file}:#{expression_source_line}")
        reg = StepRegistration.new(
          expression: expression,
          expression_source_file: expression_source_file,
          expression_source_line: expression_source_line,
          handler: handler,
          compiled: compiled,
          kind: kind,
          scan: StepIndex.step_scan(expression, compiled)
        )
        registry.with(steps: registry.steps + [reg])
      end

      # Compile +expression+ against the registry's parameter types. +at+ is
      # the step's "file:line", for the error when it names an undeclared type.
      def compile(expression, registry, at)
        Cucumber::CucumberExpressions::CucumberExpression.new(expression, registry.parameter_types)
      rescue Cucumber::CucumberExpressions::UndefinedParameterTypeError => e
        raise "Undefined parameter type {#{e.undefined_parameter_type_name}} in step \"#{expression}\" " \
              "at #{at}: no step file declares it"
      end

      # Build a registry from everything a project's step files declared:
      # +parameter_types+ (ParameterTypeDefinition) are defined FIRST, then
      # every one of +steps+ (StepDefinition) is compiled against all of them,
      # so a type is usable by any step whatever order the files loaded in —
      # the cross-port contract conformance bundle 29 pins. add_step and
      # define_parameter_type are the order-dependent folds this is made of.
      #
      # A project has one set of parameter types, so three declarations are
      # errors here rather than surprises later (worded as conformance/registry
      # pins): a name declared twice, a name that redeclares a built-in, and a
      # step naming a type nobody declared. Parameter-type errors are reported
      # before step errors.
      #
      # A media type has one comparator for the whole project too (ADR 0023): a
      # registration that is no media type (`image/png`) or whole type
      # (`image/*`), and a media type registered twice, are errors — reported
      # after parameter-type errors and before step errors.
      def build_registry(parameter_types:, steps:, comparators: [])
        registry = create_registry
        declared = {}
        parameter_types.each do |type|
          check_declaration(type, declared[type.name], registry)
          declared[type.name] = type
          registry = define_parameter_type(
            registry, name: type.name, regexp: type.regexp, parse: type.parse, format: type.format
          )
        end
        registered = {}
        comparators.each do |comparator|
          check_comparator(comparator, registered[comparator.media_type])
          registered[comparator.media_type] = comparator
        end
        registry = registry.with(comparators: comparators.dup.freeze)
        steps.reduce(registry) do |acc, step|
          add_step(
            acc,
            expression: step.expression,
            expression_source_file: step.expression_source_file,
            expression_source_line: step.expression_source_line,
            handler: step.handler,
            kind: step.kind
          )
        end
      end

      def check_comparator(comparator, earlier)
        unless Comparators.media_type_pattern?(comparator.media_type)
          raise "comparator for \"#{comparator.media_type}\" at #{comparator.at}: a comparator is " \
                'registered for a media type (image/png) or a whole type (image/*)'
        end
        return unless earlier

        raise "duplicate comparator for #{comparator.media_type} at #{earlier.at} and #{comparator.at}: " \
              'a media type has one comparator for the whole project'
      end

      # A parameter type's name is declared once for the whole project
      # (+earlier+ is the declaration that already took it, if any) and never
      # redeclares a built-in. +registry+ holds every type defined so far, so a
      # name it knows that nobody declared is a built-in: the expression
      # library's own ({int}, {word}, …) or Varar's {emph}.
      def check_declaration(type, earlier, registry)
        if earlier
          raise "duplicate parameter type {#{type.name}} at #{earlier.at} and #{type.at}: " \
                'a parameter type is declared once for the whole project'
        end
        return unless registry.parameter_types.lookup_by_type_name(type.name)

        raise "parameter type {#{type.name}} at #{type.at} redeclares a built-in parameter type"
      end

      # Register a custom parameter type with the shared ParameterTypeRegistry
      # (mutated in place, same as TS, so previously compiled expressions gain
      # the new type). Returns the same Registry unless a +format+ is given.
      def define_parameter_type(registry, name:, regexp:, parse: nil, use_for_snippets: true,
                                prefer_for_regexp_match: false, format: nil)
        regexps = regexp.is_a?(Array) ? regexp : [regexp]
        transformer = parse || ->(*groups) { groups[0] }
        # `type` is return-type metadata only (used by snippet generation, never
        # by matching, transformation, or any conformance artifact). The Ruby
        # gem rejects a nil type (Python's accepts None), so pass Object.
        pt = Cucumber::CucumberExpressions::ParameterType.new(
          name, regexps, Object, transformer, use_for_snippets, prefer_for_regexp_match
        )
        registry.parameter_types.define_parameter_type(pt)
        return registry if format.nil?

        registry.with(formats: registry.formats.merge(name => format))
      end
    end
  end
end
