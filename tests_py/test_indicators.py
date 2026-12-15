"""Fase 1 · prueba 4: SMA 20/50/200 y RSI 14 coinciden con valores calculados a mano."""
import pytest

from tradinglab.indicators import clean, rsi, sma


def test_sma_small_hand_example():
    closes = [10, 11, 10.5, 11.5, 11, 12]
    # (10+11+10.5)/3=10.5, (11+10.5+11.5)/3=11, (10.5+11.5+11)/3=11, (11.5+11+12)/3=11.5
    assert sma(closes, 3) == [None, None, 10.5, 11.0, 11.0, 11.5]


def test_sma_20_50_200_on_1_to_250():
    closes = list(range(1, 251))
    s20, s50, s200 = sma(closes, 20), sma(closes, 50), sma(closes, 200)
    assert s20[18] is None and s20[19] == 10.5  # mean(1..20)
    assert s20[249] == 240.5  # mean(231..250)
    assert s50[48] is None and s50[49] == 25.5  # mean(1..50)
    assert s200[198] is None and s200[199] == 100.5  # mean(1..200)
    assert s200[249] == 150.5  # mean(51..250)


def test_rsi_small_hand_example_wilder():
    closes = [10, 11, 10.5, 11.5, 11, 12]
    # changes: +1, -0.5, +1, -0.5, +1  (period 3)
    # i=3: avg_g=(1+0+1)/3=2/3, avg_l=0.5/3=1/6 -> RS=4 -> RSI=80
    # i=4: avg_g=(2/3*2+0)/3=4/9, avg_l=(1/6*2+0.5)/3=5/18 -> RS=1.6 -> RSI=61.538
    # i=5: avg_g=(4/9*2+1)/3=17/27, avg_l=(5/18*2+0)/3=5/27 -> RS=3.4 -> RSI=77.273
    out = rsi(closes, 3)
    assert out[:3] == [None, None, None]
    assert out[3] == pytest.approx(80.0)
    assert out[4] == pytest.approx(100 - 100 / 2.6)
    assert out[5] == pytest.approx(100 - 100 / 4.4)


def test_rsi_14_classic_series():
    closes = [44.34, 44.09, 44.15, 43.61, 44.33, 44.83, 45.10, 45.42, 45.84, 46.08, 45.89, 46.03, 45.61, 46.28, 46.28]
    # gains: .06+.72+.50+.27+.32+.42+.24+.14+.67 = 3.34 -> /14 = 0.238571
    # losses: .25+.54+.19+.42 = 1.40 -> /14 = 0.1
    # RS = 2.385714 -> RSI = 100 - 100/3.385714 = 70.464
    out = rsi(closes, 14)
    assert out[13] is None
    assert out[14] == pytest.approx(70.464, abs=0.001)


def test_rsi_edge_cases():
    assert rsi([1, 2, 3, 4], 3)[3] == 100.0  # only gains
    assert rsi([5, 5, 5, 5], 3)[3] == 50.0  # flat
    assert rsi([4, 3, 2, 1], 3)[3] == 0.0  # only losses
    assert rsi([1, 2], 14) == [None, None]


def test_no_look_ahead_prefix_equals_full():
    closes = [100 + ((i * 37) % 11) - 5 + i * 0.1 for i in range(260)]
    full_sma, full_rsi = sma(closes, 20), rsi(closes, 14)
    for k in (30, 100, 259):
        assert sma(closes[: k + 1], 20)[k] == full_sma[k]
        assert rsi(closes[: k + 1], 14)[k] == full_rsi[k]


def test_clean_is_json_safe():
    assert clean([None, float("nan"), float("inf"), 1.234567], 2) == [None, None, None, 1.23]
