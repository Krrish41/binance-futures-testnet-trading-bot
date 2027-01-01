"""Write what the command line answers to many orders. The page has to give the same answers.

The checks exist twice, in Python for the command line and in TypeScript for the page. This list keeps them
equal: the tests of both sides read it. Run it from the main folder: python -m scripts.write_order_cases
"""

import json
from pathlib import Path
import random
from typing import Any
from urllib.parse import urlencode

from trading_bot.bot.client import BinanceFuturesClient
from trading_bot.bot.exceptions import ValidationError
from trading_bot.bot.orders import OrderRequest
from trading_bot.bot.validators import validate_symbol_rules


ROOT = Path(__file__).parents[1]
TARGET = ROOT / "tests" / "shared" / "order-cases.json"
RULES = ROOT / "tests" / "shared" / "rules.json"
CLIENT_ORDER_ID = "cli-0123456789abcdef0123456789abcdef"
# Made up, like the key of the exchange in tests/fake_exchange.py.
SECRET = "made-up-secret-of-the-shared-cases"
TIMESTAMP = 1_798_777_200_000

WRITTEN_BY_HAND: list[dict[str, str | None]] = [
    {},
    {"symbol": " btcusdt ", "side": "sell", "order_type": "limit"},
    {"symbol": "BTC/USDT"},
    {"symbol": "BT"},
    {"symbol": ""},
    {"symbol": "BTCUSDT_260327"},
    {"symbol": "it's"},
    {"symbol": "OLDUSDT"},
    {"side": "HOLD"},
    {"side": ""},
    {"order_type": "STOP_MARKET"},
    *({"quantity": text} for text in (
        "0", "-1", "-0", "+1", "abc", "", " ", " 1 ", "0,001", "1 000", "1_000", "1e-3", "1E2", "1e", ".5", "5.", ".", "1.2.3",
        "NaN", "-nan", "sNaN", "Infinity", "inf", "0x10", "1/2", "0.0010000", "00.5", "0.00055", "0.00005", "1000", "1000.0001",
        "1" + "0" * 28, "0." + "0" * 27 + "1", "0." + "0" * 28 + "1", "0.1234567890123456789012345678", "0.12345678901234567890123456789",
        "1e400", "1e-400", "'", '"', "it's", "1\\2", "1\t", "½", "0.002 BTC",
    )),
    *({"price": text} for text in ("95000.1", "95000.10", "95000.15", "95000.05", "261.1", "261", "261.05", "809484", "809484.1", "abc", "0")),
    {"price": None},
    {"stop_price": "95500"},
    {"time_in_force": "DAY"},
    {"time_in_force": "gtx"},
    {"time_in_force": "IOC"},
    {"quantity": "0.0005", "price": "100000"},
    {"quantity": "0.0005", "price": "99999.9"},
    {"order_type": "MARKET"},
    {"order_type": "MARKET", "price": None},
    {"order_type": "MARKET", "price": None, "time_in_force": "GTC"},
    {"order_type": "MARKET", "price": None, "quantity": "120"},
    {"order_type": "MARKET", "price": None, "quantity": "120.0001"},
    {"order_type": "MARKET", "price": None, "stop_price": "95500"},
    {"order_type": "STOP"},
    {"order_type": "STOP", "price": None, "stop_price": "95500"},
    {"order_type": "STOP", "stop_price": "95500.3"},
    {"order_type": "STOP", "stop_price": "95500.35"},
    {"order_type": "STOP", "stop_price": "95500.3", "time_in_force": "FOK"},
]


def random_orders(rules: dict[str, dict], count: int) -> list[dict[str, str | None]]:
    """Orders around the limits of each contract, half of them with a digit too many."""

    chance = random.Random(41)
    orders = []
    for _ in range(count):
        symbol = chance.choice([name for name in rules if name != "OLDUSDT"])
        filters = {item["filterType"]: item for item in rules[symbol]["filters"]}
        kind = chance.choice(("MARKET", "LIMIT", "LIMIT", "STOP"))

        def number(least: str, step: str, steps: int) -> str:
            places = len(step.rstrip("0").partition(".")[2])
            value = float(least) + float(step) * chance.randrange(steps)
            return f"{value:.{places + chance.choice((0, 0, 1, 2))}f}"

        lot, price = filters["LOT_SIZE"], filters["PRICE_FILTER"]
        order: dict[str, str | None] = {
            "symbol": symbol,
            "side": chance.choice(("BUY", "SELL")),
            "order_type": kind,
            "quantity": number(lot["minQty"], lot["stepSize"], chance.choice((3, 200, 20_000))),
            "price": None,
        }
        if kind != "MARKET":
            order["price"] = number(price["minPrice"], price["tickSize"], chance.choice((50, 1_000_000)))
            order["time_in_force"] = chance.choice((None, "GTC", "IOC", "FOK", "GTX"))
        if kind == "STOP":
            order["stop_price"] = number(price["minPrice"], price["tickSize"], 1_000_000)
        orders.append(order)
    return orders


def answer(order: dict[str, str | None], rules: dict[str, dict]) -> dict[str, Any]:
    """What the command line says to this order: an error, or the order as it is signed and sent."""

    try:
        request = OrderRequest.from_raw(**order)
        if request.symbol not in rules:
            return {"unknownSymbol": True}
        validate_symbol_rules(
            order_type=request.order_type,
            quantity=request.quantity,
            price=request.price,
            stop_price=request.stop_price,
            symbol_info=rules[request.symbol],
        )
    except ValidationError as error:
        return {"error": str(error)}
    payload = request.to_api_payload(CLIENT_ORDER_ID)
    text = urlencode({**payload, "recvWindow": 5000, "timestamp": TIMESTAMP})
    return {"payload": payload, "path": request.path, "signature": BinanceFuturesClient(api_secret=SECRET).sign(text)}


def build() -> str:
    rules = {item["symbol"]: item for item in json.loads(RULES.read_text(encoding="utf-8"))}
    usual = {"symbol": "BTCUSDT", "side": "BUY", "order_type": "LIMIT", "quantity": "0.001", "price": "95000"}
    orders = [{**usual, **changes} for changes in WRITTEN_BY_HAND] + random_orders(rules, 400)
    cases = [{"order": order, **answer(order, rules)} for order in orders]
    head = {"clientOrderId": CLIENT_ORDER_ID, "secret": SECRET, "timestamp": TIMESTAMP, "recvWindow": 5000}
    lines = ",\n".join(json.dumps(case, ensure_ascii=True) for case in cases)
    return f'{json.dumps(head)[:-1]}, "cases": [\n{lines}\n]}}\n'


if __name__ == "__main__":
    TARGET.write_text(build(), encoding="utf-8", newline="\n")
    print(f"Written to {TARGET}")
