"""The timer of Vercel asks /api/daily once a day, see vercel.json."""

from trading_bot.server.web import app_from_environment

app = app_from_environment()
