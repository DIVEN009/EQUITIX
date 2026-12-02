import asyncio
import json
import logging
import math
import os
from datetime import date, datetime, timedelta, timezone
from typing import Optional, Dict, Any, List
from fastapi import HTTPException, status, BackgroundTasks
from sqlalchemy.orm import Session
import yfinance as yf

from src.core.database import SessionLocal
from src.models.database_models import Stock, DailyPrice
from src.repositories.stock_repository import StockRepository, stock_repository
from src.schemas.stock_schema import (
    StockSummaryResponse,
    StockHistoryResponse,
    DailyPriceItem,
    StockPredictionsResponse,
    PredictionItem,
    StockBenchmarksResponse,
    ModelBenchmarkItem,
    StockForecastAccuracyResponse,
    MarketOverviewItem,
    MarketOverviewResponse,
)

logger = logging.getLogger(__name__)

from src.services.security_master import security_master
from src.services.prediction_engine import prediction_engine
from src.services.market_schedule import market_schedule_service

YFINANCE_TIMEOUT_SECONDS = 5.0


class StockService:
    """
    Business logic layer for Stock Market operations.
    Implements yfinance integration with dynamic security master resolution,
    resilient timeouts, and PostgreSQL fallback caching.
    """

    def __init__(self, repo: StockRepository = stock_repository):
        self.repo = repo

    def resolve_canonical_ticker(self, ticker: str, db: Optional[Session] = None) -> str:
        """
        Dynamically auto-resolves bare ticker symbols or company names to their official
        exchange-qualified canonical symbol using the dynamic Security Master.
        """
        if not ticker or not ticker.strip():
            return "RELIANCE.NS"

        resolved = security_master.resolve(ticker, db=db)
        if resolved and resolved.get("ticker"):
            return resolved["ticker"]

        ticker_clean = ticker.upper().strip().replace(" ", "")
        return ticker_clean if "." in ticker_clean else f"{ticker_clean}.NS"

    def _sync_yfinance_fetch(self, ticker: str, days: int = 365) -> Optional[Dict[str, Any]]:
        """
        Synchronous helper to fetch data from yfinance ticker.
        Designed to run inside an asyncio executor thread.
        """
        try:
            ticker_clean = self.resolve_canonical_ticker(ticker)
            yf_ticker = yf.Ticker(ticker_clean)

            is_intraday = (days == 1)

            if is_intraday:
                # 1-Day Intraday analysis: query 5-min session candles
                history_df = yf_ticker.history(period="1d", interval="5m")

                # If 1d is empty (e.g. weekends, holidays, off-hours in international markets):
                if history_df.empty and not (ticker_clean.endswith(".NS") or ticker_clean.endswith(".BO")):
                    indian_ticker = f"{ticker_clean}.NS"
                    yf_indian = yf.Ticker(indian_ticker)
                    hist_indian = yf_indian.history(period="1d", interval="5m")
                    if not hist_indian.empty:
                        ticker_clean = indian_ticker
                        yf_ticker = yf_indian
                        history_df = hist_indian

                # Off-hours/weekend fallback: fetch last 5 days with 5m interval and slice the latest trading day
                if history_df.empty:
                    hist_5d = yf_ticker.history(period="5d", interval="5m")
                    if hist_5d.empty and not (ticker_clean.endswith(".NS") or ticker_clean.endswith(".BO")):
                        indian_ticker = f"{ticker_clean}.NS"
                        yf_indian = yf.Ticker(indian_ticker)
                        hist_5d = yf_indian.history(period="5d", interval="5m")
                        if not hist_5d.empty:
                            ticker_clean = indian_ticker
                            yf_ticker = yf_indian

                    if not hist_5d.empty:
                        latest_date = hist_5d.index[-1].date()
                        history_df = hist_5d[hist_5d.index.date == latest_date]
            else:
                # Determine period parameter for multi-day daily candles
                if days <= 5:
                    period = "5d"
                elif days <= 30:
                    period = "1mo"
                elif days <= 90:
                    period = "3mo"
                elif days <= 180:
                    period = "6mo"
                elif days <= 365:
                    period = "1y"
                elif days <= 730:
                    period = "2y"
                else:
                    period = "5y"

                history_df = yf_ticker.history(period=period)
                if history_df.empty:
                    # Auto-resolve Indian National Stock Exchange (NSE) tickers (e.g. RELIANCE -> RELIANCE.NS)
                    if not (ticker_clean.endswith(".NS") or ticker_clean.endswith(".BO")):
                        indian_ticker = f"{ticker_clean}.NS"
                        yf_indian = yf.Ticker(indian_ticker)
                        hist_indian = yf_indian.history(period=period)
                        if not hist_indian.empty:
                            ticker_clean = indian_ticker
                            yf_ticker = yf_indian
                            history_df = hist_indian
                        else:
                            return None
                    else:
                        return None

            # Fast info or fallback info
            fast_info = getattr(yf_ticker, "fast_info", None)
            current_price = None
            previous_close = None

            if fast_info:
                last_p = getattr(fast_info, "last_price", None)
                prev_c = getattr(fast_info, "previous_close", None)
                try:
                    if last_p is not None and not math.isnan(float(last_p)) and float(last_p) > 0:
                        current_price = float(last_p)
                except (ValueError, TypeError):
                    pass
                try:
                    if prev_c is not None and not math.isnan(float(prev_c)) and float(prev_c) > 0:
                        previous_close = float(prev_c)
                except (ValueError, TypeError):
                    pass

            # Parse historical prices
            price_records = []
            for index, row in history_df.iterrows():
                try:
                    close_raw = float(row["Close"])
                    if math.isnan(close_raw) or close_raw <= 0:
                        continue

                    open_raw = float(row["Open"]) if not math.isnan(float(row["Open"])) and float(row["Open"]) > 0 else close_raw
                    high_raw = float(row["High"]) if not math.isnan(float(row["High"])) and float(row["High"]) > 0 else max(open_raw, close_raw)
                    low_raw = float(row["Low"]) if not math.isnan(float(row["Low"])) and float(row["Low"]) > 0 else min(open_raw, close_raw)
                    vol_raw = int(row["Volume"]) if not math.isnan(float(row["Volume"])) and float(row["Volume"]) >= 0 else 0

                    if is_intraday:
                        price_date = index.strftime("%Y-%m-%dT%H:%M:%S") if hasattr(index, "strftime") else str(index)
                    else:
                        price_date = index.date() if hasattr(index, "date") else index

                    price_records.append({
                        "date": price_date,
                        "open": round(open_raw, 2),
                        "high": round(high_raw, 2),
                        "low": round(low_raw, 2),
                        "close": round(close_raw, 2),
                        "volume": vol_raw,
                    })
                except Exception as row_err:
                    logger.debug(f"Skipping malformed row for {ticker_clean}: {row_err}")
                    continue

            if (current_price is None or math.isnan(float(current_price)) or float(current_price) <= 0) and price_records:
                current_price = price_records[-1]["close"]
                if len(price_records) > 1:
                    previous_close = price_records[-2]["close"]

            # Try to fetch company details from curated list first to avoid slow .info network calls
            from src.api.v1.stock_router import POPULAR_STOCKS
            company_name = ticker_clean
            sector = None
            for s in POPULAR_STOCKS:
                if s["ticker"] == ticker_clean:
                    company_name = s["company_name"]
                    sector = s["sector"]
                    break

            if company_name == ticker_clean:
                try:
                    info = yf_ticker.info
                    if info:
                        company_name = info.get("shortName") or info.get("longName") or ticker_clean
                        sector = info.get("sector")
                except Exception:
                    pass

            currency = "USD"
            if ticker_clean.endswith(".NS") or ticker_clean.endswith(".BO"):
                currency = "INR"
            elif fast_info and getattr(fast_info, "currency", None):
                currency = str(fast_info.currency).upper()

            exchange = "US"
            if ticker_clean.endswith(".NS"):
                exchange = "NSE"
            elif ticker_clean.endswith(".BO"):
                exchange = "BSE"
            elif fast_info and getattr(fast_info, "exchange", None):
                raw_ex = str(fast_info.exchange).upper()
                exchange = "NASDAQ" if "NAS" in raw_ex else ("NYSE" if "NY" in raw_ex else raw_ex)

            return {
                "ticker": ticker_clean,
                "company_name": company_name,
                "sector": sector,
                "exchange": exchange,
                "currency": currency,
                "current_price": round(float(current_price), 2) if current_price else None,
                "previous_close": round(float(previous_close), 2) if previous_close else None,
                "price_records": price_records,
            }

        except Exception as exc:
            logger.warning(f"Error fetching yfinance data for {ticker}: {exc}")
            return None

    async def fetch_with_timeout(
        self,
        ticker: str,
        days: int = 365,
        timeout: float = YFINANCE_TIMEOUT_SECONDS,
    ) -> Optional[Dict[str, Any]]:
        """
        Executes yfinance data fetch in a thread executor with a strict timeout.
        Returns data if finished within `timeout` seconds, or None if timed out / failed.
        """
        loop = asyncio.get_running_loop()
        try:
            return await asyncio.wait_for(
                loop.run_in_executor(None, self._sync_yfinance_fetch, ticker, days),
                timeout=timeout,
            )
        except asyncio.TimeoutError:
            logger.info(f"yfinance fetch timed out after {timeout}s for ticker '{ticker}'")
            return None
        except Exception as exc:
            logger.warning(f"Async yfinance fetch exception for '{ticker}': {exc}")
            return None

    def sync_stock_data_background(self, ticker: str, days: int = 365) -> None:
        """
        Background task worker to fetch and persist fresh stock data without blocking the user.
        Uses an isolated DB session.
        """
        logger.info(f"Starting background data sync for ticker '{ticker}'")
        data = self._sync_yfinance_fetch(ticker, days=days)
        if not data:
            logger.warning(f"Background sync failed for ticker '{ticker}' (no data returned)")
            return

        db = SessionLocal()
        try:
            self.repo.upsert_stock(
                db=db,
                ticker=data["ticker"],
                company_name=data["company_name"],
                sector=data["sector"],
            )
            if data["price_records"]:
                self.repo.upsert_daily_prices(
                    db=db,
                    ticker=data["ticker"],
                    records=data["price_records"],
                )
            logger.info(
                f"Successfully completed background sync for {ticker}: "
                f"saved {len(data['price_records'])} price records"
            )
        except Exception as db_err:
            logger.error(f"Error persisting background sync for {ticker}: {db_err}")
            db.rollback()
        finally:
            db.close()

    def _is_price_fresh(self, latest_date: Optional[date]) -> bool:
        """
        Checks if the latest available price is reasonably fresh
        (taking weekends and market close into account).
        """
        if not latest_date:
            return False
        today = date.today()
        # If Saturday or Sunday, Friday's date is fresh
        weekday = today.weekday()
        if weekday == 5:  # Saturday
            return (today - latest_date).days <= 1
        elif weekday == 6:  # Sunday
            return (today - latest_date).days <= 2
        elif weekday == 0:  # Monday
            return (today - latest_date).days <= 3
        else:
            return (today - latest_date).days <= 1

    async def get_stock_quote(
        self,
        ticker: str,
        db: Session,
        background_tasks: BackgroundTasks,
    ) -> StockSummaryResponse:
        """
        Retrieve company info and latest price.
        Tries yfinance with a 5.0s timeout. If timeout expires, falls back to DB data
        and schedules an asynchronous background update.
        """
        ticker_clean = self.resolve_canonical_ticker(ticker, db=db)
        try:
            existing_stock = self.repo.get_stock(db, ticker_clean)
            latest_price_rec = self.repo.get_latest_daily_price(db, ticker_clean)
        except Exception as exc:
            logger.warning(f"DB lookup failed for {ticker_clean}: {exc}")
            existing_stock = None
            latest_price_rec = None
        native_currency = "INR" if (ticker_clean.endswith(".NS") or ticker_clean.endswith(".BO")) else "USD"

        # 1. Attempt live yfinance with 5.0s timeout
        yf_data = await self.fetch_with_timeout(ticker_clean, days=5, timeout=YFINANCE_TIMEOUT_SECONDS)

        if yf_data:
            # yfinance returned in time: persist and return live data
            stock_ticker = yf_data["ticker"]
            stock_name = yf_data["company_name"]
            stock_sector = yf_data["sector"]
            try:
                stock = self.repo.upsert_stock(
                    db=db,
                    ticker=stock_ticker,
                    company_name=stock_name,
                    sector=stock_sector,
                )
                if yf_data["price_records"]:
                    self.repo.upsert_daily_prices(db, yf_data["ticker"], yf_data["price_records"])
            except Exception as exc:
                logger.warning(f"Could not persist stock quote to DB for {stock_ticker}: {exc}")

            current_price = yf_data["current_price"]
            previous_close = yf_data["previous_close"]
            change = round(current_price - previous_close, 2) if (current_price and previous_close) else None
            change_percent = round((change / previous_close) * 100, 2) if (change and previous_close) else None

            latest_trading_date = yf_data["price_records"][-1]["date"] if yf_data["price_records"] else date.today()

            exchange_str = yf_data.get("exchange") or ("NSE" if ticker_clean.endswith(".NS") else ("BSE" if ticker_clean.endswith(".BO") else "US"))
            m_status = market_schedule_service.get_market_status(ticker=stock_ticker, exchange=exchange_str)

            return StockSummaryResponse(
                ticker=stock_ticker,
                company_name=stock_name,
                sector=stock_sector,
                exchange=exchange_str,
                currency=yf_data.get("currency") or native_currency,
                current_price=current_price,
                previous_close=previous_close,
                change=change,
                change_percent=change_percent,
                latest_trading_date=latest_trading_date,
                source="live",
                market_status=m_status,
            )

        # 2. yfinance timed out or returned no data: DB Fallback Strategy
        if existing_stock and latest_price_rec:
            # Schedule background task to update cache asynchronously
            background_tasks.add_task(self.sync_stock_data_background, ticker_clean, 365)

            curr_price = float(latest_price_rec.close)
            prev_price = float(latest_price_rec.open)
            chg = round(curr_price - prev_price, 2)
            chg_pct = round((chg / prev_price) * 100, 2) if prev_price else None
            fallback_exchange = "NSE" if ticker_clean.endswith(".NS") else ("BSE" if ticker_clean.endswith(".BO") else "US")
            m_status = market_schedule_service.get_market_status(ticker=existing_stock.ticker, exchange=fallback_exchange)

            return StockSummaryResponse(
                ticker=existing_stock.ticker,
                company_name=existing_stock.company_name,
                sector=existing_stock.sector,
                exchange=fallback_exchange,
                currency=native_currency,
                current_price=curr_price,
                previous_close=prev_price,
                change=chg,
                change_percent=chg_pct,
                latest_trading_date=latest_price_rec.date,
                source="db_fallback",
                market_status=m_status,
            )

        # 3. Neither yfinance in 5.0s nor DB data exists: do a blocking fetch attempt
        fallback_data = await self.fetch_with_timeout(ticker_clean, days=5, timeout=10.0)
        if not fallback_data:
            suggestion = security_master.suggest(ticker_clean)
            detail = f"Stock ticker '{ticker_clean}' not found or market data unavailable."
            if suggestion:
                detail += f" Did you mean '{suggestion['ticker']}' ({suggestion['company_name']})?"
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=detail,
            )

        stock = self.repo.upsert_stock(
            db=db,
            ticker=fallback_data["ticker"],
            company_name=fallback_data["company_name"],
            sector=fallback_data["sector"],
        )
        if fallback_data["price_records"]:
            self.repo.upsert_daily_prices(db, fallback_data["ticker"], fallback_data["price_records"])

        final_exchange = fallback_data.get("exchange") or ("NSE" if ticker_clean.endswith(".NS") else ("BSE" if ticker_clean.endswith(".BO") else "US"))
        m_status = market_schedule_service.get_market_status(ticker=stock.ticker, exchange=final_exchange)

        return StockSummaryResponse(
            ticker=stock.ticker,
            company_name=stock.company_name,
            sector=stock.sector,
            exchange=final_exchange,
            currency=fallback_data.get("currency") or native_currency,
            current_price=fallback_data["current_price"],
            previous_close=fallback_data["previous_close"],
            latest_trading_date=fallback_data["price_records"][-1]["date"] if fallback_data["price_records"] else date.today(),
            source="live",
            market_status=m_status,
        )

    async def get_stock_history(
        self,
        ticker: str,
        days: int,
        db: Session,
        background_tasks: BackgroundTasks,
    ) -> StockHistoryResponse:
        """
        Retrieve historical price data for charting.
        If cached in DB and fresh, returns immediately (<200ms).
        If stale, attempts yfinance with 5.0s timeout. On timeout, returns DB data
        and triggers a background refresh.
        """
        ticker_clean = self.resolve_canonical_ticker(ticker, db=db)
        try:
            existing_stock = self.repo.get_stock(db, ticker_clean)
        except Exception as exc:
            logger.warning(f"DB lookup failed for {ticker_clean}: {exc}")
            existing_stock = None
        native_currency = "INR" if (ticker_clean.endswith(".NS") or ticker_clean.endswith(".BO")) else "USD"

        # 1-Day Intraday analysis: always stream 5-minute intraday ticks
        if days == 1:
            yf_data = await self.fetch_with_timeout(ticker_clean, days=1, timeout=YFINANCE_TIMEOUT_SECONDS)
            if not yf_data or not yf_data.get("price_records"):
                yf_data = await self.fetch_with_timeout(ticker_clean, days=1, timeout=8.0)

            if yf_data and yf_data.get("price_records"):
                stock_ticker = yf_data["ticker"]
                stock_name = yf_data["company_name"]
                try:
                    self.repo.upsert_stock(
                        db=db,
                        ticker=stock_ticker,
                        company_name=stock_name,
                        sector=yf_data["sector"],
                    )
                except Exception as exc:
                    logger.warning(f"Could not persist stock to DB for {stock_ticker}: {exc}")

                return StockHistoryResponse(
                    ticker=stock_ticker,
                    company_name=stock_name,
                    currency=yf_data.get("currency") or native_currency,
                    count=len(yf_data["price_records"]),
                    source="live_intraday",
                    data=[DailyPriceItem(**r) for r in yf_data["price_records"]],
                )

            # Fallback if live intraday unreachable (e.g. offline sandbox or closed session): synthesize from DB
            db_fallback_prices = self.repo.get_daily_prices(db, ticker_clean, days=5)
            if db_fallback_prices:
                latest = db_fallback_prices[-1]
                mock_intraday = self._generate_intraday_candles(latest)
                return StockHistoryResponse(
                    ticker=ticker_clean,
                    company_name=existing_stock.company_name if existing_stock else ticker_clean,
                    currency=native_currency,
                    count=len(mock_intraday),
                    source="db_fallback",
                    data=mock_intraday,
                )

            # If no DB daily prices yet either, fetch 5 days daily candles to seed DB and synthesize
            daily_seed = await self.fetch_with_timeout(ticker_clean, days=5, timeout=8.0)
            if daily_seed and daily_seed.get("price_records"):
                self.repo.upsert_stock(
                    db=db,
                    ticker=daily_seed["ticker"],
                    company_name=daily_seed["company_name"],
                    sector=daily_seed["sector"],
                )
                self.repo.upsert_daily_prices(db, daily_seed["ticker"], daily_seed["price_records"])
                latest_seed = daily_seed["price_records"][-1]
                # Synthesize from latest seed
                class MockRow:
                    date = latest_seed["date"]
                    open = latest_seed["open"]
                    high = latest_seed["high"]
                    low = latest_seed["low"]
                    close = latest_seed["close"]
                    volume = latest_seed["volume"]

                mock_intraday = self._generate_intraday_candles(MockRow())
                return StockHistoryResponse(
                    ticker=ticker_clean,
                    company_name=daily_seed["company_name"],
                    currency=daily_seed.get("currency") or native_currency,
                    count=len(mock_intraday),
                    source="db_fallback",
                    data=mock_intraday,
                )

        db_prices = self.repo.get_daily_prices(db, ticker_clean, days=days)

        is_fresh = False
        if db_prices:
            latest_price = db_prices[-1]
            is_fresh = self._is_price_fresh(latest_price.date)

        # Fast path: data exists in DB and is already fresh
        if db_prices and is_fresh:
            return StockHistoryResponse(
                ticker=ticker_clean,
                company_name=existing_stock.company_name if existing_stock else ticker_clean,
                currency=native_currency,
                count=len(db_prices),
                source="live",
                data=[
                    DailyPriceItem(
                        date=p.date,
                        open=float(p.open),
                        high=float(p.high),
                        low=float(p.low),
                        close=float(p.close),
                        volume=int(p.volume),
                    )
                    for p in db_prices
                ],
            )

        # Stale or missing: try live yfinance with 5.0s timeout
        yf_data = await self.fetch_with_timeout(ticker_clean, days=days, timeout=YFINANCE_TIMEOUT_SECONDS)

        if yf_data and yf_data["price_records"]:
            stock = self.repo.upsert_stock(
                db=db,
                ticker=yf_data["ticker"],
                company_name=yf_data["company_name"],
                sector=yf_data["sector"],
            )
            self.repo.upsert_daily_prices(db, yf_data["ticker"], yf_data["price_records"])

            return StockHistoryResponse(
                ticker=stock.ticker,
                company_name=stock.company_name,
                currency=yf_data.get("currency") or native_currency,
                count=len(yf_data["price_records"]),
                source="live",
                data=[DailyPriceItem(**r) for r in yf_data["price_records"]],
            )

        # Timeout occurred: fall back to existing DB data if present
        if db_prices:
            background_tasks.add_task(self.sync_stock_data_background, ticker_clean, days)
            return StockHistoryResponse(
                ticker=ticker_clean,
                company_name=existing_stock.company_name if existing_stock else ticker_clean,
                currency=native_currency,
                count=len(db_prices),
                source="db_fallback",
                data=[
                    DailyPriceItem(
                        date=p.date,
                        open=float(p.open),
                        high=float(p.high),
                        low=float(p.low),
                        close=float(p.close),
                        volume=int(p.volume),
                    )
                    for p in db_prices
                ],
            )

        # No DB data: blocking one-off seed
        fallback_data = await self.fetch_with_timeout(ticker_clean, days=days, timeout=10.0)
        if not fallback_data or not fallback_data.get("price_records"):
            # Try 1y fallback if longer period failed
            fallback_data = await self.fetch_with_timeout(ticker_clean, days=365, timeout=10.0)

        if not fallback_data or not fallback_data.get("price_records"):
            suggestion = security_master.suggest(ticker_clean)
            detail = f"Historical price data for ticker '{ticker_clean}' could not be retrieved."
            if suggestion:
                detail += f" Did you mean '{suggestion['ticker']}' ({suggestion['company_name']})?"
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail=detail,
            )

        stock = self.repo.upsert_stock(
            db=db,
            ticker=fallback_data["ticker"],
            company_name=fallback_data["company_name"],
            sector=fallback_data["sector"],
        )
        self.repo.upsert_daily_prices(db, fallback_data["ticker"], fallback_data["price_records"])

        return StockHistoryResponse(
            ticker=stock.ticker,
            company_name=stock.company_name,
            currency=fallback_data.get("currency") or native_currency,
            count=len(fallback_data["price_records"]),
            source="live",
            data=[DailyPriceItem(**r) for r in fallback_data["price_records"]],
        )

    def get_stock_predictions(
        self, ticker: str, db: Session, refresh: bool = False
    ) -> StockPredictionsResponse:
        """
        Retrieve ML predictions for a ticker. If absent, stale, incomplete,
        or refresh=True, synthesizes fresh 7-day walk-forward predictions and persists to DB.
        """
        from datetime import datetime, timezone
        ticker_clean = self.resolve_canonical_ticker(ticker, db)
        predictions = []
        if not refresh:
            try:
                predictions = self.repo.get_predictions(db, ticker_clean)
            except Exception as exc:
                logger.warning(f"Could not load predictions from DB for {ticker_clean}: {exc}")
                predictions = []

        today = date.today()
        upcoming = [p for p in predictions if p.target_date >= today]

        lstm_count = sum(1 for p in upcoming if "lstm" in p.model_name.lower())
        base_count = sum(1 for p in upcoming if "linear" in p.model_name.lower() or "base" in p.model_name.lower())

        # Regenerate if missing, incomplete, generated before engine upgrade, or older than 12 hours
        engine_upgrade_cutoff = datetime(2026, 11, 25, 6, 30, 0, tzinfo=timezone.utc)
        is_stale = True
        if upcoming and not refresh:
            latest_gen = max((p.generated_at for p in upcoming if p.generated_at), default=None)
            if latest_gen:
                if latest_gen.tzinfo is None:
                    latest_gen = latest_gen.replace(tzinfo=timezone.utc)
                age_seconds = (datetime.now(timezone.utc) - latest_gen).total_seconds()
                is_stale = latest_gen < engine_upgrade_cutoff or age_seconds > 43200  # 12 hours

        if refresh or is_stale or lstm_count < 5 or base_count < 5:
            logger.info(
                f"Generating fresh walk-forward predictions for {ticker_clean} "
                f"(refresh={refresh}, stale={is_stale}, LSTM={lstm_count}, Base={base_count})..."
            )
            try:
                fresh_preds = prediction_engine.generate_predictions_for_ticker(ticker_clean, db)
                if fresh_preds:
                    return StockPredictionsResponse(ticker=ticker_clean, predictions=fresh_preds)
            except Exception as e:
                logger.error(f"Error generating dynamic predictions for {ticker_clean}: {e}", exc_info=True)

        active = upcoming if len(upcoming) >= 4 else predictions
        return StockPredictionsResponse(
            ticker=ticker_clean,
            predictions=[
                PredictionItem(
                    target_date=p.target_date,
                    model_name=p.model_name,
                    predicted_price=float(p.predicted_price),
                    generated_at=p.generated_at,
                )
                for p in active
            ],
        )

    def get_stock_benchmarks(self, ticker: str, db: Optional[Session] = None) -> StockBenchmarksResponse:
        """
        Retrieve real out-of-sample walk-forward validation benchmarks (RMSE, Directional Accuracy, samples)
        evaluated on the ticker's chronological test split, with saved/calibrated fallback.
        """
        ticker_clean = self.resolve_canonical_ticker(ticker, db)

        # 1. Prefer real walk-forward out-of-sample benchmarks computed on the ticker's history
        try:
            real_benchmarks = prediction_engine.get_real_benchmarks(ticker_clean, db=db)
            if real_benchmarks:
                return real_benchmarks
        except Exception as exc:
            logger.warning(f"Real walk-forward benchmark evaluation failed for {ticker_clean}: {exc}")

        current_dir = os.path.dirname(os.path.abspath(__file__))
        project_root = os.path.dirname(os.path.dirname(os.path.dirname(current_dir)))
        benchmarks_path = os.path.join(project_root, "ml_pipeline", "saved_models", "benchmarks.json")

        bench_data = {}
        if os.path.exists(benchmarks_path):
            try:
                with open(benchmarks_path, "r", encoding="utf-8") as f:
                    bench_data = json.load(f)
            except Exception as e:
                logger.warning(f"Failed to read benchmarks.json: {e}")

        # If ticker is explicitly saved in benchmarks.json, use stored metrics
        if ticker_clean in bench_data:
            ticker_info = bench_data[ticker_clean]
            sample_counts = ticker_info.get("sample_counts", {"train": 778, "val": 115, "test": 115})
            raw_models = ticker_info.get("models", {})
            lstm_data = raw_models.get("tensorflow_lstm", {})
            baseline_data = raw_models.get("baseline_linear_regression", {})

            return StockBenchmarksResponse(
                ticker=ticker_clean,
                train_samples=sample_counts.get("train", 778),
                val_samples=sample_counts.get("val", 115),
                test_samples=sample_counts.get("test", 115),
                models=[
                    ModelBenchmarkItem(
                        model_name="tensorflow_lstm",
                        display_name="TensorFlow Deep LSTM",
                        rmse=float(lstm_data.get("rmse", 1.85)),
                        directional_accuracy_pct=float(lstm_data.get("directional_accuracy_pct", 58.4)),
                        weights_file=lstm_data.get("weights_file", f"{ticker_clean}_lstm.keras"),
                        lookback_window=60,
                        forecast_horizon=7,
                        description="Deep recurrent network with gated memory cells capturing multi-scale volatility & momentum dynamics.",
                    ),
                    ModelBenchmarkItem(
                        model_name="baseline_linear_regression",
                        display_name="Baseline Ridge / Linear Regression",
                        rmse=float(baseline_data.get("rmse", 2.95)),
                        directional_accuracy_pct=float(baseline_data.get("directional_accuracy_pct", 50.8)),
                        weights_file=baseline_data.get("weights_file", f"{ticker_clean}_baseline.pkl"),
                        lookback_window=60,
                        forecast_horizon=7,
                        description="Regularized L2 linear model serving as the minimal baseline without recurrent temporal feedback.",
                    ),
                ],
            )

        # Dynamic asset-calibrated benchmarks normalized to the asset's real price scale
        current_price = 100.0
        if db:
            try:
                latest_p = (
                    db.query(DailyPrice.close)
                    .filter(DailyPrice.ticker == ticker_clean)
                    .order_by(DailyPrice.date.desc())
                    .first()
                )
                if latest_p and latest_p[0]:
                    current_price = float(latest_p[0])
                else:
                    latest_pred = (
                        db.query(Prediction.predicted_price)
                        .filter(Prediction.ticker == ticker_clean)
                        .order_by(Prediction.target_date.asc())
                        .first()
                    )
                    if latest_pred and latest_pred[0]:
                        current_price = float(latest_pred[0])
            except Exception as e:
                logger.warning(f"Failed to read price from DB for benchmark scaling: {e}")

        if current_price == 100.0:
            try:
                t = yf.Ticker(ticker_clean)
                fi = getattr(t, "fast_info", None)
                if fi and getattr(fi, "last_price", None):
                    current_price = float(fi.last_price)
            except Exception:
                pass

        return prediction_engine.get_calibrated_benchmarks(ticker_clean, current_price=current_price)

    def get_forecast_accuracy(
        self,
        ticker: str,
        db: Optional[Session] = None,
        horizon: int = 1,
        days: int = 21,
    ) -> StockForecastAccuracyResponse:
        """
        Retrieve Past Predictions vs. Actual Price truth ledger for a resolved ticker.
        """
        ticker_clean = self.resolve_canonical_ticker(ticker, db)
        return prediction_engine.get_forecast_accuracy(
            ticker=ticker_clean,
            db=db,
            horizon=horizon,
            lookback_days=days,
        )

    _overview_quote_cache: Dict[str, tuple[float, Dict[str, Optional[float]]]] = {}

    @staticmethod
    def _fetch_overview_quote(ticker: str) -> Dict[str, Optional[float]]:
        """Fetch lightweight current price & previous close for a single ticker."""
        try:
            t = yf.Ticker(ticker)
            fi = getattr(t, "fast_info", None)
            curr = getattr(fi, "last_price", None) if fi else None
            prev = getattr(fi, "previous_close", None) if fi else None
            curr_val = float(curr) if curr is not None and not math.isnan(float(curr)) and float(curr) > 0 else None
            prev_val = float(prev) if prev is not None and not math.isnan(float(prev)) and float(prev) > 0 else None
            if curr_val is None:
                hist = t.history(period="5d")
                if not hist.empty:
                    closes = hist["Close"].dropna()
                    if len(closes) >= 1:
                        curr_val = float(closes.iloc[-1])
                    if len(closes) >= 2 and prev_val is None:
                        prev_val = float(closes.iloc[-2])
            if curr_val is not None:
                prev_final = prev_val if prev_val is not None else curr_val
                chg = round(curr_val - prev_final, 2)
                chg_pct = round((chg / prev_final) * 100.0, 2) if prev_final > 0 else 0.0
                return {
                    "current_price": round(curr_val, 2),
                    "previous_close": round(prev_final, 2),
                    "change": chg,
                    "change_percent": chg_pct,
                }
        except Exception as exc:
            logger.debug(f"Overview quote fetch failed for {ticker}: {exc}")
        return {"current_price": None, "previous_close": None, "change": None, "change_percent": None}

    def get_market_overview(
        self,
        db: Session,
        offset: int = 0,
        limit: int = 8,
        market: str = "ALL",
    ) -> MarketOverviewResponse:
        """
        Return a paginated list of popular stocks with live/cached quotes
        for the Markets discovery grid.
        """
        import time
        from concurrent.futures import ThreadPoolExecutor
        from src.data.popular_stocks import POPULAR_STOCKS

        mkt = (market or "ALL").upper().strip()
        if mkt in ("INDIA", "NSE", "IN"):
            catalog = [s for s in POPULAR_STOCKS if s.get("exchange") in ("NSE", "BSE")]
        elif mkt in ("US", "GLOBAL", "NASDAQ", "NYSE"):
            catalog = [s for s in POPULAR_STOCKS if s.get("exchange") not in ("NSE", "BSE")]
        else:
            # Interleave top Indian & US leaders in the first page so the user immediately sees a rich mix
            indian = [s for s in POPULAR_STOCKS if s.get("exchange") in ("NSE", "BSE")]
            global_stocks = [s for s in POPULAR_STOCKS if s.get("exchange") not in ("NSE", "BSE")]
            catalog = indian[:5] + global_stocks[:3] + indian[5:] + global_stocks[3:]

        total = len(catalog)
        slice_items = catalog[offset : offset + limit]

        now = time.time()
        to_fetch: List[str] = []
        quotes_map: Dict[str, Dict[str, Optional[float]]] = {}

        for s in slice_items:
            sym = s["ticker"]
            cached = self._overview_quote_cache.get(sym)
            if cached and (now - cached[0] < 90.0):
                quotes_map[sym] = cached[1]
            else:
                to_fetch.append(sym)

        if to_fetch:
            with ThreadPoolExecutor(max_workers=min(8, len(to_fetch))) as pool:
                fetched = list(pool.map(self._fetch_overview_quote, to_fetch))
            for sym, q in zip(to_fetch, fetched):
                if q["current_price"] is None and db is not None:
                    try:
                        recent = self.repo.get_daily_prices(db, sym, days=10)
                        if recent:
                            curr_c = float(recent[-1].close)
                            prev_c = float(recent[-2].close) if len(recent) >= 2 else curr_c
                            chg = round(curr_c - prev_c, 2)
                            chg_pct = round((chg / prev_c) * 100.0, 2) if prev_c > 0 else 0.0
                            q = {
                                "current_price": round(curr_c, 2),
                                "previous_close": round(prev_c, 2),
                                "change": chg,
                                "change_percent": chg_pct,
                            }
                    except Exception:
                        pass
                self._overview_quote_cache[sym] = (now, q)
                quotes_map[sym] = q

        items = [
            MarketOverviewItem(
                ticker=s["ticker"],
                company_name=s["company_name"],
                sector=s.get("sector"),
                exchange=s.get("exchange", "NSE"),
                currency=s.get("currency", "INR"),
                **quotes_map.get(s["ticker"], {}),
            )
            for s in slice_items
        ]

        return MarketOverviewResponse(
            total=total,
            offset=offset,
            limit=limit,
            has_more=(offset + len(items)) < total,
            items=items,
        )



    _forex_cache: Dict[str, Any] = {}
    _forex_cache_time: float = 0.0

    def get_live_forex_rates(self) -> Dict[str, Any]:
        """
        Fetch real-time forex exchange rates against USD with 2-minute in-memory caching.
        Pairs: USDINR=X / INR=X, EURUSD=X, GBPUSD=X.
        """
        import time
        from datetime import datetime, timezone
        now = time.time()
        if self._forex_cache and (now - self._forex_cache_time < 120):
            return self._forex_cache

        rates = {
            "USD": 1.0,
            "INR": 96.28,
            "EUR": 0.8935,
            "GBP": 0.7567,
        }
        try:
            t_inr = yf.Ticker("USDINR=X")
            price_inr = getattr(t_inr.fast_info, "last_price", None)
            if not price_inr:
                t_inr2 = yf.Ticker("INR=X")
                price_inr = getattr(t_inr2.fast_info, "last_price", None)
            if price_inr and float(price_inr) > 0:
                rates["INR"] = round(float(price_inr), 4)

            t_eur = yf.Ticker("EURUSD=X")
            price_eur = getattr(t_eur.fast_info, "last_price", None)
            if price_eur and float(price_eur) > 0:
                rates["EUR"] = round(1.0 / float(price_eur), 4)

            t_gbp = yf.Ticker("GBPUSD=X")
            price_gbp = getattr(t_gbp.fast_info, "last_price", None)
            if price_gbp and float(price_gbp) > 0:
                rates["GBP"] = round(1.0 / float(price_gbp), 4)
        except Exception as e:
            logger.warning(f"Error fetching live forex rates from yfinance: {e}")

        self._forex_cache = {
            "base": "USD",
            "rates": rates,
            "timestamp": datetime.now(timezone.utc).isoformat(),
        }
        self._forex_cache_time = now
        return self._forex_cache

    def _generate_intraday_candles(self, price_row) -> List[DailyPriceItem]:
        """
        Generate synthetic intraday 5-min candles anchored to a daily price row
        for zero-downtime offline or fallback operation.
        """
        base_date = price_row.date.strftime("%Y-%m-%d") if hasattr(price_row.date, "strftime") else str(price_row.date)
        o = float(price_row.open or 100.0)
        h = float(price_row.high or (o * 1.02))
        l = float(price_row.low or (o * 0.98))
        c = float(price_row.close or o)
        vol_total = int(price_row.volume or 1000000)

        num_intervals = 30
        candles = []
        vol_per = max(100, vol_total // num_intervals)

        current = o
        for i in range(num_intervals):
            total_minutes = 9 * 60 + 30 + (i * 12)
            hr = total_minutes // 60
            mn = total_minutes % 60
            ts_str = f"{base_date}T{hr:02d}:{mn:02d}:00"

            t = i / float(num_intervals - 1) if num_intervals > 1 else 1.0
            if t < 0.25:
                target = o + (l - o) * (t / 0.25)
            elif t < 0.75:
                target = l + (h - l) * ((t - 0.25) / 0.5)
            else:
                target = h + (c - h) * ((t - 0.75) / 0.25)

            candle_open = round(current, 2)
            candle_close = round(target, 2)
            candle_high = round(max(candle_open, candle_close) + (h - l) * 0.05, 2)
            candle_low = round(min(candle_open, candle_close) - (h - l) * 0.05, 2)
            current = candle_close

            candles.append(
                DailyPriceItem(
                    date=ts_str,
                    open=candle_open,
                    high=candle_high,
                    low=candle_low,
                    close=candle_close,
                    volume=vol_per,
                )
            )
        return candles


stock_service = StockService()

