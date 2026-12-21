import __MODULE_NAME__


def test_version_matches_pyproject():
    assert __MODULE_NAME__.__version__ == "0.1.0"


def test_hello():
    assert __MODULE_NAME__.hello("chart") == "Hello, chart"
