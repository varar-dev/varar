# frozen_string_literal: true

module Varar
  # What a state factory receives: the run context of one example (ADR 0021).
  #
  # A factory that acquires something — a server, a browser page, a database
  # connection — hands it to +use+ with a block that releases it. +use+ returns
  # the resource. When the example ends, whatever happened, Varar runs the
  # release blocks, last registered first. Ruby has no disposal protocol, so
  # the block IS the release; it is registered when the resource is acquired,
  # so it does not depend on what later stimuli make of the state.
  #
  #   steps(lambda do |run|
  #     server = run.use(Server.start) { |s| s.stop }
  #     { server: server }
  #   end) do
  #     ...
  #   end
  #
  # +failure+ is what failed the example — the raised error, or the mismatch
  # error for a sensor. nil while the example runs and when it passed; set
  # before any release runs, so a release can capture evidence (a screenshot, a
  # server log). Read-only: looking cannot change the verdict.
  #
  # +group+ is the group picked for this run with VARAR_GROUP (ADR 0020), or
  # nil when none was: every example runs. One switch can then drive both which
  # examples run and which driver the state is assembled from.
  class RunContext
    def initialize(run)
      @run = run
      freeze
    end

    # Remember +resource+'s release block for when the example ends, and
    # return +resource+.
    def use(resource, &release)
      @run.register(resource, release)
      resource
    end

    def failure
      @run.failure
    end

    def group
      @run.group
    end
  end

  # The shell's side of one example's run context for one step file.
  class ExampleRun
    attr_reader :context, :failure, :group

    def initialize(group = nil)
      @group = group&.dup&.freeze
      @releases = []
      @released = false
      @failure = nil
      @context = RunContext.new(self)
    end

    def register(resource, release)
      raise "use() was called after the example's state was released" if @released
      if release.nil?
        raise ArgumentError,
              'use() takes a block that releases the resource: use(resource) { |r| r.close }'
      end

      @releases << [resource, release]
    end

    # Run every release block, last registered first. One that raises does not
    # stop the others; every error is returned.
    def release(failure)
      @failure = failure
      @released = true
      errors = []
      @releases.reverse_each do |resource, release|
        release.call(resource)
      rescue StandardError => e
        errors << e
      end
      @releases.clear
      errors
    end
  end
end
