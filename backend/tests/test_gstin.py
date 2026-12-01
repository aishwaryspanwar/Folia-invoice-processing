import pytest

from app import gstin as G


def test_known_valid_gstin():
    assert G.is_valid("27AAPFU0939F1ZV")


@pytest.mark.parametrize("bad", ["27AAPFU0939F1ZX", "27AAPFU0939F1Z", "", None, "XXAAPFU0939F1ZV", "27AAPFU0939F1AV"])
def test_invalid_gstins(bad):
    assert not G.is_valid(bad)


def test_make_roundtrip_and_state():
    g = G.make("07", "AAACZ4321D")
    assert G.is_valid(g) and g == "07AAACZ4321D1ZP"
    assert G.state_code(g) == "07"


def test_single_char_misread_is_caught():
    g = G.make("29", "AAKFC3390P")
    tampered = g[:5] + ("B" if g[5] != "B" else "C") + g[6:]
    assert not G.is_valid(tampered)
    assert "checksum" in G.explain_invalid(tampered)


def test_clean_handles_spaces_and_case():
    assert G.is_valid(" 27aapfu0939f1zv ")
