# frozen_string_literal: true

require 'spec_helper'
require 'varar/core'

module Varar
  module Core
    # ADR 0020 §4: HTML comment blocks and tag comments. Mirrors
    # tag-comments.test.ts.
    ::RSpec.describe 'tag comments' do
      def parse(source)
        Parse.parse('x.md', source)
      end

      it 'reads a comment whose whole content is @name tokens as a tag comment' do
        expect(Structurer.tags_of(' @browser  @smoke ')).to eq(%w[browser smoke])
        expect(Structurer.tags_of('@a-1')).to eq(['a-1'])
      end

      it 'reads any other comment as no tags' do
        expect(Structurer.tags_of('')).to be_nil
        expect(Structurer.tags_of('@browser and more')).to be_nil
        expect(Structurer.tags_of('@Browser')).to be_nil
        expect(Structurer.tags_of('@-x')).to be_nil
        expect(Structurer.tags_of('a note')).to be_nil
      end

      it 'makes a comment its own block: it interrupts a paragraph and leaves the key' do
        doc = parse("# X\n\n<!-- @a -->\nI add 1.\nI add 2.\n")
        expect(doc.examples.length).to eq(1)
        expect(doc.examples[0].tags).to eq(['a'])
        expect(doc.examples[0].body[0].text).to eq("I add 1.\nI add 2.")
      end

      it 'ends a multi-line comment on the line holding -->' do
        doc = parse("<!--\n@a\n@b\n-->\nText.\n")
        expect(doc.tag_comments.length).to eq(1)
        expect(doc.tag_comments[0].tags).to eq(%w[a b])
        expect(doc.examples[0].tags).to eq(%w[a b])
      end

      it 'treats text after --> on its line as making the comment more than tags' do
        doc = parse("<!-- @a --> trailing\n\nText.\n")
        expect(doc.tag_comments).to eq([])
      end

      it 'tags candidates above and below the first heading with a comment above it' do
        doc = parse("Intro.\n\n<!-- @all -->\n## A\n\nOne.\n\n## B\n\nTwo.\n")
        expect(doc.tag_comments[0].target).to eq('oath')
        expect(doc.examples.map(&:tags)).to eq([['all'], ['all'], ['all']])
      end

      it 'ends a section tag where a heading of the same level starts' do
        doc = parse("# T\n\n<!-- @s -->\n## A\n\n### A1\n\nOne.\n\n## B\n\nTwo.\n")
        expect(doc.examples.map(&:tags)).to eq([['s'], []])
      end
    end
  end
end
