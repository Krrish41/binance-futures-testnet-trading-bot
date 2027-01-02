# Binance Futures Testnet Order Tool

Places orders on the Binance USD-M Futures **testnet**, a test exchange with play money. It is a command-line tool in Python for market, limit and stop-limit orders, and a page that shows what the tool does. Both refuse every other address. Neither is made, checked or supported by Binance.

The requests are signed without a ready-made library, so that the code shows how an exchange checks who sent an order. There is no trading strategy in it.

## Trial Strike, the page

**[trial-strike.vercel.app](https://trial-strike.vercel.app)**

[![The first screen: the live price, the buttons to buy and to sell, a gold coin with the words TRIAL STRIKE and below it a dark green relief between the words Buyers and Sellers](docs/market.jpg)](https://trial-strike.vercel.app)

The price is live, and the relief at the bottom is the live order book of the testnet. To the left of the price it rises with what buyers want, to the right with what sellers offer, added up from the price outwards and smoothed. It stays at the lower edge along the whole page, each part shows another piece of it, and a slow swell keeps it moving while the market stands still.

Press **Buy** or **Sell**, and your order is matched with the best live offers, one price after the other, as an exchange does it. The coin turns over and carries your order, and from then on the page shows what closing it would bring at this moment. This happens in your browser. The order is sent nowhere and needs no account.

### The real order of the day

![The daily order: 0.002 BTC sold at 49,436.7 on 1 January 2027, what closing it would bring, and the same order on the coin](docs/daily-order.jpg)

Further down the page stands an order that was really sent. Once a day the Python tool closes its position of the day before and opens a new one of 0.002 BTC. It buys on even days and sells on odd ones, whatever the market does. The page shows what was sent for it step by step, with the times of the exchange.

- **A timer starts it.** Vercel calls `/api/daily` between 6 and 7 o'clock UTC. Nobody else can, because the call needs a secret. A second call on the same day does nothing.
- **No database.** The ID of the order holds the millisecond in which it was written. Everything else is read back from the exchange, also the text that was signed.
- **The key stays on the server.** Of the signature the page gets 12 of 64 characters, of the key nothing.
- **The market** comes straight from the testnet. If a browser can't reach it, `/api/market` asks once a second for everybody.

### With your own key

[trial-strike.vercel.app/your-key](https://trial-strike.vercel.app/your-key) sends market, limit and stop-limit orders with a key of yours. Here the browser signs the order and sends it to the testnet itself. The key stays in the memory of the tab, and the [security rules](vercel.json) of the page let it connect to its own server and the testnet and to nothing else. Signed orders go over the WebSocket interface, because the REST API doesn't answer the CORS preflight request that a browser sends first.

The rules of an order are written once in Python and once in TypeScript. Both are tested with one shared list of 485 orders, `tests/shared/order-cases.json`, and have to give the same answer in the same words.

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

That is enough for `--dry-run`. To send orders, create an API key on [demo.binance.com](https://demo.binance.com), copy `.env.example` to `.env` and enter the key and the secret there.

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
- **Rules of the symbol.** Before sending, it reads the filters that Binance publishes and checks the smallest and largest quantity and price, the step size, the tick size and the minimum value of an order. It calculates with `Decimal`, and names the nearest allowed values.
- **Signature.** Each request is signed with HMAC-SHA256. A test compares the result with the example in the Binance documentation.
- **Clock.** The timestamp comes from the exchange, so a wrong clock on your computer does no harm.
- **The price.** The testnet says that a market order is filled, but leaves out at which price. The tool then reads the order back and names it.
- **Lost answers.** If the connection breaks after an order was sent, the order may exist. The tool never sends it a second time. It searches for it by its own order ID and tells you the ID if it can't find it.
- **Conditional orders.** Since 9 December 2025, Binance takes stop orders only at a separate address, `/fapi/v1/algoOrder`. `STOP` orders go there.
- **Keys.** They are read from the environment or `.env`, never from the command line, where they would stay in the shell history. Neither the keys nor the signatures are written to the log, and redirects to other addresses are not followed.

## Tests

```
pip install -r requirements-dev.txt
python -m pytest
```

The tests need no keys and no internet. They run the tool against a small exchange in `tests/fake_exchange.py`, which checks key, signature and time on its own and can hang up, answer with errors or have a clock that is hours off.

The page is in `web/` and needs Node.js 24:

```
cd web
npm ci
npm run dev            # http://localhost:5352
npm test               # the shared orders, the order book, the movements, the security rules
npm run test:browser   # both pages in Edge against a made-up exchange and a made-up server
```

The daily order and the page's view of it come from `python -m trading_bot.server`, which runs beside the page while you work on it. It reads three variables from the environment or `.env`, the same as on Vercel. Without them the page shows a recorded order with its date.

| Variable | What it holds |
| :--- | :--- |
| `BINANCE_DEMO_KEY`, `BINANCE_DEMO_SECRET` | A key from demo.binance.com that may trade futures. The daily order closes the whole BTCUSDT position of this account, so give it one of its own |
| `CRON_SECRET` | 16 or more random characters, with which the timer shows that it is the timer |

Three scripts renew what is recorded: `python -m scripts.write_order_cases` the shared list after a change to the rules, `python -m scripts.record_commands` the output of the tool that the page shows, and `node scripts/record-market.ts` in `web` the moment of the market that stands there until the live one arrives.

## Limits

- On 1 January 2027 seven market orders with a real key were sent to the testnet and filled: two with the Python code, four from `/your-key` and the first daily order. Limit and stop orders were only checked with `--dry-run` and sent to the made-up exchange of the tests.
- An order of a visitor is matched with the offers that are in the order book at that moment. It doesn't take them away from others, and there are no fees in the result.
- The page was tried on Windows in Edge, at desktop, tablet and phone sizes, not on a real phone. Where there is no graphics card, still pictures of the coin and the relief stand there.
- The prices of the testnet are its own and can be far from those of the real market.
- The command line can't cancel orders or show balances and positions.
- It assumes one-way position mode, which is the default of an account.
- The value of a market order is checked only by the exchange, because the price isn't known before.

## License

[MIT](LICENSE). The typeface of the page is [Besley](https://github.com/indestructible-type/Besley) under the [SIL Open Font License](web/public/fonts/OFL.txt), and the coin and the relief are drawn with [three.js](https://threejs.org) (MIT).
