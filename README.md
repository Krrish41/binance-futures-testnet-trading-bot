# Binance Futures Testnet Order Tool

Places market, limit and stop-limit orders on the Binance USD-M Futures **testnet**, the practice exchange with play money. There are two ways to use it: a page in the browser, where you need neither an installation nor a key, and a command-line tool in Python. Both accept no other address. Neither is made, checked or supported by Binance.

I wrote the signed requests myself instead of using a ready-made library, so that the code shows how an exchange checks who sent an order. It places single orders. It has no trading strategy and doesn't run by itself.

## Trial Strike, the page

**[trial-strike.vercel.app](https://trial-strike.vercel.app)**

[![An order as a sentence on the left, the same order struck into a gold coin on the right](docs/order.jpg)](https://trial-strike.vercel.app)

Your order becomes a coin. The faces are buy and sell. If the order breaks a rule of the exchange, you get a misprint: a price between two ticks sits askew, a quantity with a digit too many has a piece missing, an order that is worth too little is tiny. The page says what is wrong and offers the nearest value that fits.

![The edge of the coin unrolled to a bar with 64 notches, with the signature below](docs/signature.jpg)

The edge has 64 notches, one for each character of the signature. Change one digit of the order and most of them move.

- **Without a key,** a practice exchange inside the page answers. It checks the key, the time, the signature and the rules, and uses live prices of the testnet. It fills every size at the best price, which no real market does.
- **With a key of the testnet,** the order goes to the testnet itself. Your browser signs it and sends it there directly. The page has no server, keeps the key only in the memory of the tab, and its [security rules](vercel.json) let it connect to the testnet and to nothing else.
- **The same checks as the command line.** The rules are written once in Python and once in TypeScript. Both are tested with one shared list of 485 orders, `tests/shared/order-cases.json`, and have to give the same answer in the same words.

Signed orders go over the WebSocket interface of the testnet, because its REST addresses refuse the question that a browser asks before it sends a key.

## The command line

```
> python cli.py --symbol BTCUSDT --side SELL --order-type LIMIT --quantity 0.001 --price 95000 --dry-run
LIMIT SELL 0.001 BTCUSDT at 95000
Dry run: the order fits the rules of the symbol and was not sent.
Log: logs\trading_bot.log

> python cli.py --symbol BTCUSDT --side BUY --order-type LIMIT --quantity 0.001 --price 95000.15 --dry-run
price 95000.15 is not a multiple of 0.1. The nearest are 95000.1 and 95000.2.
Log: logs\trading_bot.log
```

### Install

You need Python 3.11 or later.

```
pip install -r requirements.txt
```

That is enough for `--dry-run`. To send orders, create an API key on the [futures testnet](https://testnet.binancefuture.com), copy `.env.example` to `.env` and enter the key and the secret there.

### Place an order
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

### What it takes care of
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

The page lies in `web/` and needs Node.js 24:

```
cd web
npm ci
npm run dev            # http://localhost:5352
npm test               # the shared orders, the practice exchange, the security rules
npm run test:browser   # the whole page in Edge against a made-up exchange
```

`python -m scripts.write_order_cases` writes the shared list again after a change to the rules, and `python -m scripts.record_rules` the rules and prices that the page shows until the live ones arrive.

## Limits

- On 31 December 2026 the command line was run against the real testnet with `--dry-run` for all three order types, and on 1 January 2027 the page with live rules and prices. Sending with a real testnet key has not been tried yet, neither here nor there. A made-up key is refused by the testnet as it should be.
- The page was tried on Windows, at desktop and phone sizes, in Edge, in Firefox and in WebKit, the engine of Safari. It was not tried on a real phone. Where there is no graphics card, a still picture stands in for the coin.
- It can't cancel orders or show balances and positions.
- It assumes one-way position mode, which is the default of an account.
- The value of a market order is checked only by the exchange, because the price isn't known before.

## License

[MIT](LICENSE). The typeface of the page is [Besley](https://github.com/indestructible-type/Besley) under the [SIL Open Font License](web/public/fonts/OFL.txt), and the coin is drawn with [three.js](https://threejs.org) (MIT).
