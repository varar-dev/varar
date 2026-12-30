"""results.py — what the collector writes beside the run results."""
from varar_runner.results import ResultsCollector


def test_the_files_a_failure_produced_are_written_with_the_results(tmp_path):
    """ADR 0023: a mismatched image's actual side, and the picture of its
    difference, are files the run result names by path."""
    from varar_core.cell_diff import (
        CellMismatch,
        CellMismatchError,
        Difference,
        FileContent,
        Side,
    )
    from varar_core.span import span_from_offsets

    actual = FileContent(".varar/artifacts/varar/a.md/3-actual.png", "image/png", b"got")
    picture = FileContent(".varar/artifacts/varar/a.md/3-difference.png", "image/png", b"diff")
    error = CellMismatchError(
        [
            CellMismatch(
                label="image",
                span=span_from_offsets("![a](a.png)", 5, 10),
                expected=Side(value=None, text="a.png"),
                actual=Side(value=actual, text=actual.path),
                difference=Difference(summary="differs", file=picture),
            )
        ]
    )
    collector = ResultsCollector()
    collector.produce(error)
    collector.produce(ValueError("not a mismatch: produces nothing"))
    collector.write_all(tmp_path)

    assert (tmp_path / actual.path).read_bytes() == b"got"
    assert (tmp_path / picture.path).read_bytes() == b"diff"
