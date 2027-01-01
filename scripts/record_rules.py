"""Save the rules and prices of a few contracts, so that the page can answer before the exchange does.

Run it from the main folder: python -m scripts.record_rules
"""

from datetime import datetime, timezone
import json
from pathlib import Path

import requests

from trading_bot.bot.client import TESTNET_URLS


TARGET = Path(__file__).parents[1] / "web" / "src" / "exchange" / "recorded-rules.json"
SYMBOLS = ("BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT")
FILTERS = ("PRICE_FILTER", "LOT_SIZE", "MARKET_LOT_SIZE", "MIN_NOTIONAL", "PERCENT_PRICE")


def get(path: str) -> dict | list:
    response = requests.get(TESTNET_URLS[0] + path, timeout=30)
    response.raise_for_status()
    return response.json()


def main() -> None:
    rules = {item["symbol"]: item for item in get("/fapi/v1/exchangeInfo")["symbols"]}
    books = {item["symbol"]: item for item in get("/fapi/v1/ticker/bookTicker")}
    recorded = {
        "recorded": datetime.now(timezone.utc).strftime("%Y-%m-%d"),
        "symbols": [
            {
                "symbol": symbol,
                "status": rules[symbol]["status"],
                "baseAsset": rules[symbol]["baseAsset"],
                "quoteAsset": rules[symbol]["quoteAsset"],
                "filters": [item for item in rules[symbol]["filters"] if item["filterType"] in FILTERS],
                "bid": books[symbol]["bidPrice"],
                "ask": books[symbol]["askPrice"],
            }
            for symbol in SYMBOLS
        ],
    }
    TARGET.write_text(json.dumps(recorded, indent=1) + "\n", encoding="utf-8", newline="\n")
    print(f"{len(SYMBOLS)} contracts written to {TARGET}")


if __name__ == "__main__":
    main()
