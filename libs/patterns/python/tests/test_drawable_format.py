"""The shared, drawable format: to_drawable(), scan(), the JSON schema and the sample files."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

import quantqbit_patterns as qp
from helpers import BASE_TS, DAY, piecewise_series, random_walk, sample_series
from quantqbit_patterns import ChartPatternDetector, scan, to_drawable

SPEC = Path(__file__).resolve().parents[2] / "spec"


def test_to_drawable_swaps_bar_numbers_for_times():
    data = piecewise_series([(0, 110), (5, 100.0), (13, 200.0), (21, 138.2), (29, 176.4), (37, 121.4), (43, 145.0)])
    raw = ChartPatternDetector().detect_all(data)
    gartley = next(p for p in raw if p.name == "harmonic_gartley_bullish")
    drawn = next(p for p in to_drawable(raw, data) if p["name"] == "harmonic_gartley_bullish")

    assert drawn["start_time"] == BASE_TS + gartley.start_index * DAY
    assert drawn["end_time"] == BASE_TS + gartley.end_index * DAY
    assert drawn["geometry"]["unit"] == "time"
    # Every pivot keeps its price and gets the time of its bar.
    for (bar, price), (time, drawn_price) in zip(gartley.geometry["pivots"], drawn["geometry"]["pivots"]):
        assert time == BASE_TS + bar * DAY
        assert drawn_price == pytest.approx(price)
    # Non-point values pass through untouched.
    assert drawn["geometry"]["labels"] == ["X", "A", "B", "C", "D"]
    # The detector's own result is not changed.
    assert "unit" not in gartley.geometry


def test_to_drawable_accepts_dicts_timestamps_and_is_idempotent():
    candles = random_walk(n=200, seed=3)
    raw = [p.to_dict() for p in ChartPatternDetector().detect_all(qp.CandleData.from_dict_list(candles))]
    assert raw, "the seeded walk should contain at least one pattern"
    once = to_drawable(raw, candles)
    from_times = to_drawable(raw, [c["time"] for c in candles])
    assert once == from_times
    assert to_drawable(once, candles) == once


def test_to_drawable_clamps_out_of_range_bars():
    pattern = {"name": "x", "start_index": -5, "end_index": 99, "breakout_index": None,
               "geometry": {"kind": "channel", "upper": [[0, 1.0], [99, 2.0]], "lower": [[0, 0.5], [2, 0.7]]}}
    out = to_drawable([pattern], [10, 20, 30])[0]
    assert (out["start_time"], out["end_time"], out["breakout_time"]) == (10, 30, None)
    assert out["geometry"]["upper"] == [[10, 1.0], [30, 2.0]]


def test_scan_reports_what_was_scanned():
    candles = random_walk(n=120, seed=11)
    report = scan(candles, structure=True)
    assert report["format"] == qp.FORMAT == "quantqbit-patterns/1"
    assert report["candles_count"] == 120
    assert report["first_time"] == candles[0]["time"]
    assert report["last_time"] == candles[-1]["time"]
    assert "trendlines" in report["market_structure"]
    assert scan(candles, chart=False)["chart_patterns"] == []
    assert scan(candles, candlestick=False)["candle_patterns"] == []
    assert scan([])["candles_count"] == 0


def test_scan_output_is_plain_json():
    report = scan(random_walk(n=300, seed=5), structure=True)
    assert json.loads(json.dumps(report)) == report


@pytest.mark.parametrize("name", sorted(sample_series()))
def test_each_shape_kind_is_found(name):
    kind, candles = sample_series()[name]
    kinds = {p["geometry"]["kind"] for p in scan(candles)["chart_patterns"] if p.get("geometry")}
    assert kind in kinds


def test_reports_match_the_schema():
    jsonschema = pytest.importorskip("jsonschema")
    schema = json.loads((SPEC / "pattern-format.schema.json").read_text(encoding="utf-8"))
    validator = jsonschema.Draft202012Validator(schema)
    reports = [scan(candles) for _, candles in sample_series().values()]
    reports.append(scan(random_walk(n=400, seed=7), structure=True))
    for report in reports:
        errors = sorted(validator.iter_errors(report), key=str)
        assert not errors, errors[0].message


def test_sample_files_are_current():
    """The committed sample files are what the finder produces today."""
    result = subprocess.run(
        [sys.executable, str(SPEC / "make_samples.py"), "--check"], capture_output=True, text=True
    )
    assert result.returncode == 0, result.stdout + result.stderr


def test_core_import_does_not_need_pandas():
    code = "import sys, quantqbit_patterns; sys.exit(1 if 'pandas' in sys.modules else 0)"
    src = str(Path(qp.__file__).resolve().parents[1])
    result = subprocess.run([sys.executable, "-c", code], env={**__import__("os").environ, "PYTHONPATH": src})
    assert result.returncode == 0
