# frozen_string_literal: true

module Varar
  module Core
    # Errors raised while releasing an example's state (ADR 0021). A release
    # error is reported IN ADDITION to what happened in the example, never
    # instead of it:
    #
    # - the example failed: its failure is raised as before, carrying the
    #   release errors beside it (Release.attach / Release.read);
    # - the example passed: a ReleaseError is raised, holding every release
    #   error. It has no step and no source span — the example's steps passed.
    #
    # Port of release.ts.
    class ReleaseError < StandardError
      attr_reader :errors

      def initialize(errors)
        @errors = errors.dup.freeze
        super(
          if errors.length == 1
            "releasing the example's state failed: #{errors.first.message}"
          else
            "releasing the example's state failed #{errors.length} times:\n" +
              errors.map { |e| "  - #{e.message}" }.join("\n")
          end
        )
      end
    end

    module Release
      module_function

      # Travels on the example's own failure, like the failure anchor: an
      # instance variable on the exception, so it never shows in `inspect`.
      RELEASE_FAILURES_IVAR = :@varar_release_failures

      def attach(error, errors)
        return if error.frozen?

        error.instance_variable_set(RELEASE_FAILURES_IVAR, errors.dup.freeze)
      end

      # The release errors an example reported: those riding on its failure, or
      # the ones a ReleaseError holds when the example itself passed. Empty when
      # release raised nothing.
      def read(error)
        return error.errors if error.is_a?(ReleaseError)
        return [] unless error.respond_to?(:instance_variable_get)

        error.instance_variable_get(RELEASE_FAILURES_IVAR) || []
      end
    end
  end
end
