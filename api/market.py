"""Browsers that cannot reach the exchange ask /api/market."""

from trading_bot.server.web import app_from_environment

app = app_from_environment()
