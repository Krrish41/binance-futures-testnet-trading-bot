"""Checks of the input, and of the filters that the exchange publishes for a symbol."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation
import re
from typing import Any

from trading_bot.bot.exceptions import ValidationError


SIDES = ("BUY", "SELL")
ORDER_TYPES = ("MARKET", "LIMIT", "STOP")
TIMES_IN_FORCE = ("GTC", "IOC", "FOK", "GTX")
# Contracts with a delivery date have it in their name: BTCUSDT_260327.
SYMBOL_PATTERN = re.compile(r"[A-Z0-9]{3,20}(_[0-9]{6})?")
# Decimal calculates with 28 digits. Longer numbers would be rounded without a word.
MOST_DIGITS = 28


def parse_positive_decimal(text: str, name: str) -> Decimal:
    try:
        value = Decimal(text.strip())
    except InvalidOperation:
        raise ValidationError(f"{name} {text!r} is not a number.") from None
    # Decimal also reads "NaN" and "Infinity".
    if not value.is_finite() or value <= 0:
        raise ValidationError(f"{name} {text!r} is not greater than 0.")
    if len(value.as_tuple().digits) > MOST_DIGITS or abs(value.adjusted()) > MOST_DIGITS:
        raise ValidationError(f"{name} {text!r} has more than {MOST_DIGITS} digits.")
    return value


def format_decimal(value: Decimal) -> str:
    """Write 0.00100 as 0.001 and 1E+2 as 100."""

    return format(value.normalize(), "f")


def validate_order_inputs(
    *,
    symbol: str,
    side: str,
    order_type: str,
    quantity: str,
    price: str | None = None,
    stop_price: str | None = None,
    time_in_force: str | None = None,
) -> dict[str, Any]:
    symbol = symbol.strip().upper()
    if not SYMBOL_PATTERN.fullmatch(symbol):
        raise ValidationError(f"symbol {symbol!r} does not look like BTCUSDT.")
    side = _one_of(SIDES, side, "side")
    order_type = _one_of(ORDER_TYPES, order_type, "order type")

    needs_price = order_type in ("LIMIT", "STOP")
    needs_stop_price = order_type == "STOP"
    for name, text, needed in (("price", price, needs_price), ("stop price", stop_price, needs_stop_price)):
        if needed and text is None:
            raise ValidationError(f"{order_type} orders need a {name}.")
        if not needed and text is not None:
            raise ValidationError(f"{order_type} orders take no {name}.")
    if order_type == "MARKET" and time_in_force is not None:
        raise ValidationError("MARKET orders take no time in force.")

    return {
        "symbol": symbol,
        "side": side,
        "order_type": order_type,
        "quantity": parse_positive_decimal(quantity, "quantity"),
        "price": parse_positive_decimal(price, "price") if needs_price else None,
        "stop_price": parse_positive_decimal(stop_price, "stop price") if needs_stop_price else None,
        "time_in_force": _one_of(TIMES_IN_FORCE, time_in_force or "GTC", "time in force") if needs_price else None,
    }


def _one_of(allowed: tuple[str, ...], text: str, name: str) -> str:
    value = text.strip().upper()
    if value not in allowed:
        raise ValidationError(f"{name} {text!r} is not one of {', '.join(allowed)}.")
    return value


def validate_symbol_rules(
    *,
    order_type: str,
    quantity: Decimal,
    price: Decimal | None,
    stop_price: Decimal | None,
    symbol_info: dict[str, Any],
) -> None:
    if symbol_info["status"] != "TRADING":
        raise ValidationError(f"symbol {symbol_info['symbol']} is not open for trading: {symbol_info['status']}.")

    filters = {item["filterType"]: item for item in symbol_info["filters"]}
    lot = filters["MARKET_LOT_SIZE" if order_type == "MARKET" else "LOT_SIZE"]
    _check_range_and_step("quantity", quantity, lot["minQty"], lot["maxQty"], lot["stepSize"])

    limits = filters["PRICE_FILTER"]
    for name, value in (("price", price), ("stop price", stop_price)):
        if value is not None:
            _check_range_and_step(name, value, limits["minPrice"], limits["maxPrice"], limits["tickSize"])

    # A MARKET order has no price here, so only the exchange can check its value.
    if price is not None:
        least = Decimal(filters["MIN_NOTIONAL"]["notional"])
        if quantity * price < least:
            raise ValidationError(
                f"quantity times price is {format_decimal(quantity * price)}, "
                f"but {symbol_info['symbol']} needs at least {format_decimal(least)}."
            )


def _check_range_and_step(name: str, value: Decimal, least: str, most: str, step_text: str) -> None:
    if value < Decimal(least):
        raise ValidationError(f"{name} {format_decimal(value)} is below the minimum of {least}.")
    if value > Decimal(most):
        raise ValidationError(f"{name} {format_decimal(value)} is above the maximum of {most}.")

    step = Decimal(step_text)
    rest = value % step
    if rest:
        below = value - rest
        raise ValidationError(
            f"{name} {format_decimal(value)} is not a multiple of {format_decimal(step)}. "
            f"The nearest are {format_decimal(below)} and {format_decimal(below + step)}."
        )
