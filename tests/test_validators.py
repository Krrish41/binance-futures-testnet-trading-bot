from decimal import Decimal

import pytest

from tests.fake_exchange import BTCUSDT
from trading_bot.bot.exceptions import ValidationError
from trading_bot.bot.validators import format_decimal, validate_order_inputs, validate_symbol_rules


def order(**changes):
    return {"symbol": "BTCUSDT", "side": "BUY", "order_type": "LIMIT", "quantity": "0.001", "price": "95000", **changes}


def check(order_type="LIMIT", quantity="0.001", price="95000", stop_price=None, symbol_info=BTCUSDT):
    validate_symbol_rules(
        order_type=order_type,
        quantity=Decimal(quantity),
        price=price and Decimal(price),
        stop_price=stop_price and Decimal(stop_price),
        symbol_info=symbol_info,
    )


def test_input_is_cleaned_and_gets_the_default_time_in_force():
    assert validate_order_inputs(**order(symbol=" btcusdt ", side="buy", order_type="limit")) == {
        "symbol": "BTCUSDT", "side": "BUY", "order_type": "LIMIT", "quantity": Decimal("0.001"),
        "price": Decimal("95000"), "stop_price": None, "time_in_force": "GTC",
    }


def test_contracts_with_a_delivery_date_are_accepted():
    assert validate_order_inputs(**order(symbol="btcusdt_260327"))["symbol"] == "BTCUSDT_260327"


@pytest.mark.parametrize("changes", [
    {"symbol": "BTC/USDT"},
    {"side": "HOLD"},
    {"order_type": "STOP_MARKET"},
    {"quantity": "0"},
    {"quantity": "-1"},
    {"quantity": "NaN"},
    {"quantity": "Infinity"},
    {"quantity": "0,001"},
    {"price": None},
    {"stop_price": "95500"},
    {"time_in_force": "DAY"},
    {"order_type": "MARKET"},
    {"order_type": "MARKET", "price": None, "time_in_force": "GTC"},
    {"order_type": "STOP"},
    {"order_type": "STOP", "price": None, "stop_price": "95500"},
])
def test_incomplete_or_impossible_input_is_rejected(changes):
    with pytest.raises(ValidationError):
        validate_order_inputs(**order(**changes))


@pytest.mark.parametrize("values", [
    {"quantity": "0.0005", "price": "100000"},
    {"quantity": "1000", "price": "809484"},
    {"quantity": "1000", "price": "261.1"},
    {"order_type": "MARKET", "quantity": "120", "price": None},
    {"order_type": "STOP", "price": "96000", "stop_price": "95500.3"},
])
def test_orders_at_the_edge_of_the_rules_pass(values):
    check(**values)


@pytest.mark.parametrize("values, message", [
    ({"quantity": "0.00255"}, "The nearest are 0.0025 and 0.0026"),
    ({"price": "95000.15"}, "The nearest are 95000.1 and 95000.2"),
    ({"order_type": "STOP", "stop_price": "95500.05"}, "stop price 95500.05 is not a multiple"),
    ({"quantity": "0.00005"}, "below the minimum of 0.0001"),
    ({"quantity": "1000.0001"}, "above the maximum of 1000"),
    ({"order_type": "MARKET", "quantity": "120.0001", "price": None}, "above the maximum of 120"),
    ({"price": "261"}, "below the minimum of 261.10"),
    ({"quantity": "0.0005", "price": "99999.9"}, "needs at least 50"),
])
def test_orders_outside_the_rules_are_rejected_with_the_reason(values, message):
    with pytest.raises(ValidationError, match=message):
        check(**values)


def test_a_symbol_that_is_not_trading_is_rejected():
    with pytest.raises(ValidationError, match="SETTLING"):
        check(symbol_info={**BTCUSDT, "status": "SETTLING"})


@pytest.mark.parametrize("text, written", [("0.00100", "0.001"), ("1E+2", "100"), ("100", "100"), ("1E-8", "0.00000001")])
def test_numbers_are_written_without_exponent_or_extra_zeros(text, written):
    assert format_decimal(Decimal(text)) == written
