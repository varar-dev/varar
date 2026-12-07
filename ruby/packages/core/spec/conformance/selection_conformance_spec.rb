# frozen_string_literal: true

require 'json'

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # The selection conformance corpus (conformance/selection/README.md): the
    # pure selectors of ADR 0020. For every case, run Select.select_examples on
    # the case's selector and examples. When `error` is null the selected
    # examples, written `oathPath<TAB>key`, must equal `selected` in order;
    # otherwise it must fail with exactly that message.
    ::RSpec.describe 'selection conformance' do
      def self.cases_dir
        dir = __dir__
        dir = File.dirname(dir) until File.directory?(File.join(dir, 'conformance', 'selection')) || dir == '/'
        File.join(dir, 'conformance', 'selection', 'cases')
      end

      def self.selector(raw)
        case raw['select']
        when 'glob' then GlobSelection.new(oath_paths: raw['oathPaths'])
        when 'file' then FileSelection.new(path: raw['path'], text: raw['text'])
        when 'tag' then TagSelection.new(tags: raw['tags'])
        else raise ArgumentError, "unknown selector #{raw['select'].inspect}"
        end
      end

      cases = Dir.glob(File.join(cases_dir, '*.json'))

      # Zero cases would pass by defining no example.
      it 'finds the corpus' do
        expect(cases).not_to be_empty
      end

      cases.sort.each do |file|
        kase = JSON.parse(File.read(file, encoding: 'UTF-8'))
        selector = self.selector(kase['selector'])
        examples = kase['examples'].map do |ex|
          SelectableExample.new(oath_path: ex['oathPath'], key: ex['key'], tags: ex['tags'])
        end

        it File.basename(file) do
          if kase['error'].nil?
            picked = Select.select_examples(selector, examples).map { |ex| "#{ex.oath_path}\t#{ex.key}" }
            expect(picked).to eq(kase['selected'])
          else
            expect { Select.select_examples(selector, examples) }
              .to raise_error(SelectionError) { |e| expect(e.message).to eq(kase['error']) }
          end
        end
      end
    end
  end
end
