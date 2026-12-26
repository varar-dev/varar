"""Port of typescript/packages/core/tests/sentences.test.ts (plus the
astral-offset case the Java/Rust ports added)."""

import pytest

from varar_core.sentences import (
    Sentence,
    SentenceOffset,
    _build_cp_to_u16,
    _is_hard_break,
    _is_inside_number_or_abbrev,
    _push_segment,
    block_offset,
    split_sentences,
)


def _texts(sentences):
    return [s.text for s in sentences]


def test_splits_a_paragraph_on_periods_question_marks_exclamation_marks():
    result = split_sentences("First sentence. Second one? Third one!")
    assert _texts(result) == ["First sentence.", "Second one?", "Third one!"]


def test_keeps_offsets_relative_to_the_input_text():
    result = split_sentences("Alpha. Beta.")
    assert result == (
        Sentence(
            text="Alpha.",
            start_offset=0,
            end_offset=6,
            offsets=(SentenceOffset(text_offset=0, block_offset=0),),
        ),
        Sentence(
            text="Beta.",
            start_offset=7,
            end_offset=12,
            offsets=(SentenceOffset(text_offset=0, block_offset=7),),
        ),
    )


def test_does_not_split_inside_numeric_literals():
    result = split_sentences("The price is $1.50 today.")
    assert _texts(result) == ["The price is $1.50 today."]


def test_does_not_split_on_common_abbreviations():
    result = split_sentences("Use e.g. coffee. It works.")
    assert _texts(result) == ["Use e.g. coffee.", "It works."]


def test_treats_a_blank_line_as_a_sentence_boundary():
    result = split_sentences("First.\n\nSecond.")
    assert _texts(result) == ["First.", "Second."]


def test_treats_a_backtick_code_span_as_a_single_token():
    result = split_sentences("Run `npm test` first. Then `git push`.")
    assert _texts(result) == ["Run `npm test` first.", "Then `git push`."]


def test_the_final_sentence_does_not_require_a_terminator():
    result = split_sentences("Alpha. Beta")
    assert _texts(result) == ["Alpha.", "Beta"]


def test_does_not_split_on_terminators_inside_a_double_quoted_string():
    result = split_sentences('Alpha "with . and ? inside" beta. Gamma.')
    assert _texts(result) == ['Alpha "with . and ? inside" beta.', "Gamma."]


def test_a_soft_line_break_is_a_space_not_a_boundary():
    result = split_sentences("Anne's second agent\njoins with the agent link.")
    assert _texts(result) == ["Anne's second agent joins with the agent link."]


def test_the_spaces_around_a_soft_line_break_collapse_with_it():
    result = split_sentences("A list item that\n   wraps here")
    assert _texts(result) == ["A list item that wraps here"]


def test_maps_sentence_offsets_past_a_soft_line_break_back_to_the_block_text():
    text = "Alpha beta\n  gamma."
    [sentence] = split_sentences(text)
    assert sentence.text == "Alpha beta gamma."
    gamma = sentence.text.index("gamma")
    assert text[block_offset(sentence, gamma) : block_offset(sentence, gamma + 5)] == "gamma"
    # The space a line break became maps to where the line break starts.
    assert block_offset(sentence, sentence.text.index(" gamma")) == text.index("\n")
    assert sentence.end_offset == len(text)


def test_a_line_ending_in_two_spaces_is_a_hard_break_and_a_boundary():
    result = split_sentences('Given I greet "world"  \nThen the greeting is "Hello, world!"')
    assert _texts(result) == [
        'Given I greet "world"',
        'Then the greeting is "Hello, world!"',
    ]


def test_a_line_ending_in_a_backslash_is_a_hard_break_the_backslash_is_not_text():
    text = "First line\\\nSecond line"
    result = split_sentences(text)
    assert _texts(result) == ["First line", "Second line"]
    assert result[1].start_offset == text.index("Second")


def test_soft_break_offsets_count_utf16_units_past_an_astral_character():
    text = "Party 🎉 time\nnow."
    [sentence] = split_sentences(text)
    assert sentence.text == "Party 🎉 time now."
    # "now" is at code point 13 / UTF-16 unit 14 in both text and block.
    assert block_offset(sentence, 14) == 14


def test_splits_between_terminators_outside_quoted_strings_ignoring_those_inside():
    result = split_sentences('Alpha "with ! inside". Beta "and ? inside"!')
    assert _texts(result) == ['Alpha "with ! inside".', 'Beta "and ? inside"!']


def test_astral_character_keeps_utf16_offsets_correct():
    # 🎉 is one code point but two UTF-16 code units, so the first sentence's
    # end offset is 14 (11 + 2 + 1), matching the sibling ports.
    text = "Party time 🎉! Next one."
    result = split_sentences(text)
    assert _texts(result) == ["Party time 🎉!", "Next one."]
    assert result[0].start_offset == 0
    assert result[0].end_offset == 14


# The splitter as it was before it learned to jump between terminators
# (varar-dev/varar#130): visit every character. The fast one must agree with it
# on every input.
def _char_by_char_split_sentences(text):
    cp_to_u16 = _build_cp_to_u16(text)
    n = len(text)
    out = []
    skip = [False] * n
    j = 0
    while j < n:
        c = text[j]
        if c in ("`", '"'):
            close = text.find(c, j + 1)
            if close == -1:
                break
            for k in range(j, close + 1):
                skip[k] = True
            j = close + 1
            continue
        j += 1
    i = 0
    segment_start = 0
    while i < n:
        if skip[i]:
            i += 1
            continue
        ch = text[i]
        terminator = ch in (".", "!", "?")
        if (terminator and not (ch == "." and _is_inside_number_or_abbrev(text, i))) or (
            ch == "\n" and _is_hard_break(text, i)
        ):
            if terminator:
                end = i + 1
                i = end
            else:
                end = i - 1 if i >= 1 and text[i - 1] == "\\" else i
            _push_segment(out, text, segment_start, end, cp_to_u16)
            while i < n and text[i] in (" ", "\t", "\n"):
                i += 1
            segment_start = i
            continue
        i += 1
    _push_segment(out, text, segment_start, n, cp_to_u16)
    return tuple(out)


@pytest.mark.parametrize(
    "text",
    [
        "",
        "   ",
        "One sentence without a terminator",
        "One. Two! Three? Four",
        "Line one\nline two\n\nline four.\n",
        "Soft\n  break  \nhard\\\nback\tslash\n \t\nblank.",
        'A "quoted\n\nzone" and `tick\\\nzone` end.',
        "Pi is 3.14 and e.g. this, i.e. that, etc. and cf. this vs. that.",
        "A dot.lowercase continues. A dot.Upper splits.",
        'I greet "Hello, world! How are you?" twice. Then stop.',
        "Run `make check. now` then rest. Done!",
        'An "unclosed quote. With dots. Everywhere.',
        'Closed "a." then `unclosed tick. More. Text.',
        'Mixed "q1." and `t1.` and "q2!" end.',
        "Trailing spaces.   \n  Next line?   ",
        '😀 starts. Then 😀😀 middle. "Quoted 😀." End 😀',
        "Café crêpes à la carte. Ünïcödé! Fine.",
        "...",
        ". . .",
        '"""',
    ],
)
def test_splits_as_the_character_by_character_splitter_does(text):
    assert split_sentences(text) == _char_by_char_split_sentences(text)
