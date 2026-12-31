# Binance Futures Testnet Order Tool

A command-line tool in Python that places market, limit and stop-limit orders on the Binance USD-M Futures **testnet**, the practice exchange with play money. It accepts no other address.

I wrote the signed REST calls directly with `requests` instead of using a ready-made library, so that the code shows how an exchange checks who sent an order. It places single orders. It has no trading strategy and doesn't run by itself.

```
> python cli.py --symbol BTCUSDT --side SELL --order-type LIMIT --quantity 0.001 --price 95000 --dry-run
LIMIT SELL 0.001 BTCUSDT at 95000
Dry run: the order fits the rules of the symbol and was not sent.
Log: logs\trading_bot.log

> python cli.py --symbol BTCUSDT --side BUY --order-type LIMIT --quantity 0.001 --price 95000.15 --dry-run
price 95000.15 is not a multiple of 0.1. The nearest are 95000.1 and 95000.2.
Log: logs\trading_bot.log
```

## Install

You need Python 3.11 or later.

```
pip install -r requirements.txt
```

That is enough for `--dry-run`. To send orders, create an API key on the [futures testnet](https://testnet.binancefuture.com), copy `.env.example` to `.env` and enter the key and the secret there.

## Place an order

```
python cli.py --symbol BTCUSDT --side BUY --order-type MARKET --quantity 0.001
python cli.py --symbol BTCUSDT --side SELL --order-type LIMIT --quantity 0.001 --price 95000
python cli.py --symbol BTCUSDT --side BUY --order-type STOP --quantity 0.001 --price 96000 --stop-price 95500
```

A `STOP` order waits until the price reaches the stop price and then becomes a limit order at `--price`.

| Option | What it does |
| :--- | :--- |
| `--dry-run` | Checks the order against the live rules of the symbol and stops there. Needs no keys |
| `--json` | Prints the order and the answer as JSON, errors as JSON on stderr |
| `--time-in-force` | `GTC` (default), `IOC`, `FOK` or `GTX`, for limit and stop orders |
| `--base-url` | One of the two testnet addresses, `https://testnet.binancefuture.com` or `https://demo-fapi.binance.com` |
| `--recv-window`, `--timeout`, `--log-dir` | How long a request stays valid, how long to wait for an answer, where the log goes |

The exit code is 0 if the order was accepted or fits the rules, 1 if it failed, and 2 for a mistake in the options.

## What it takes care of

- **Rules of the symbol.** Before sending, it reads the filters that Binance publishes and checks the smallest and largest quantity and price, the step size, the tick size and the least value of an order. It calculates with `Decimal`, and names the nearest allowed values.
- **Signature.** Each request is signed with HMAC-SHA256. A test compares the result with the example in the Binance documentation.
- **Clock.** The timestamp comes from the exchange, so a wrong clock on your computer does no harm.
- **Lost answers.** If the connection breaks after an order was sent, the order may exist. The tool never sends it a second time. It searches for it by its own order ID and tells you the ID if it can't find it.
- **Conditional orders.** Since 9 December 2025, Binance takes stop orders only at a separate address, `/fapi/v1/algoOrder`. `STOP` orders go there.
- **Keys.** They are read from the environment or `.env`, never from the command line, where they would stay in the shell history. Neither the keys nor the signatures are written to the log, and redirects to other addresses are not followed.

## Tests

```
pip install -r requirements-dev.txt
python -m pytest
```

The tests need no keys and no internet. They run the tool against a small exchange in `tests/fake_exchange.py`, which checks key, signature and time on its own and can hang up, answer with errors or have a clock that is hours off.

## Limits

- On 31 December 2026 the tool was run against the real testnet with `--dry-run` for all three order types. Sending with a real testnet key was not tried in that check, only against the fake exchange.
- It can't cancel orders or show balances and positions.
- It assumes one-way position mode, which is the default of an account.
- The value of a market order is checked only by the exchange, because the price isn't known before.

## License

[MIT](LICENSE)
