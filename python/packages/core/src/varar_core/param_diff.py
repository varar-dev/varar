"""param_diff.py — port of typescript/packages/core/src/param-diff.ts.

Compare a sensor's returned inline actuals against captured document values.
"""
from __future__ import annotations

from typing import Any, Optional, Sequence

from varar_core.cell_diff import CellMismatch, Side, render_cell_value
from varar_core.registry import ParameterFormat
from varar_core.span import Span


def _param_side(value: Any, format: Optional[ParameterFormat]) -> Side:
    """One side of a parameter mismatch.

    The parameter type's ``format`` wins when it has one (document notation —
    the only rendering conformance can pin), then the shared
    string/primitive/repr chain, marked as a fallback.  A raising formatter
    falls through rather than masking the real mismatch.
    """
    if format is not None:
        try:
            return Side(value=value, text=format(value))
        except Exception:
            pass
    return Side(value=value, text=render_cell_value(value), fallback=True)


def compare_params(
    returned: Sequence[Any],
    expected: Sequence[Any],
    param_spans: Sequence[Span],
    source_texts: Sequence[str],
    formats: Optional[Sequence[Optional[ParameterFormat]]] = None,
) -> tuple[CellMismatch, ...]:
    """Compare returned actuals against expected values captured from the
    document, answering the cells that differ.

    ``expected``, ``param_spans``, and ``source_texts`` align 1:1 with ``returned``;
    the caller validates length first.  Structural equality (Python ``==``) is used
    so objects compare by value across references.  ``formats`` carries each
    parameter type's display formatter (or None), used only to render displays.
    """
    mismatches: list[CellMismatch] = []
    for i in range(len(expected)):
        if returned[i] == expected[i]:
            continue
        format = formats[i] if formats is not None and i < len(formats) else None
        actual = _param_side(returned[i], format)
        mismatches.append(
            CellMismatch(
                label=f"cell {i + 1}",
                span=param_spans[i],
                expected=(
                    Side(value=expected[i], text=source_texts[i])
                    if i < len(source_texts)
                    else _param_side(expected[i], format)
                ),
                actual=actual,
                # A text the type's format wrote is in the oath's notation
                # (ADR 0024).
                replacement=None if actual.fallback else actual.text,
            )
        )
    return tuple(mismatches)
