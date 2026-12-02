from datetime import date, timedelta
from typing import List, Optional, Dict, Any
from sqlalchemy import text
from sqlalchemy.orm import Session
from sqlalchemy.dialects.postgresql import insert as pg_insert

from src.models.database_models import Stock, DailyPrice, Prediction


class StockRepository:
    """
    Repository layer handling database CRUD operations for Stocks,
    DailyPrices, and Predictions.
    """

    def get_stock(self, db: Session, ticker: str) -> Optional[Stock]:
        ticker_clean = ticker.upper().strip()
        stock = db.query(Stock).filter(Stock.ticker == ticker_clean).first()
        if not stock and "." not in ticker_clean:
            stock = db.query(Stock).filter(Stock.ticker == f"{ticker_clean}.NS").first()
            if not stock:
                stock = db.query(Stock).filter(Stock.ticker == f"{ticker_clean}.BO").first()
        return stock

    def upsert_stock(
        self,
        db: Session,
        ticker: str,
        company_name: str,
        sector: Optional[str] = None,
    ) -> Stock:
        ticker_clean = ticker.upper().strip()
        dialect_name = getattr(db.bind.dialect, "name", "") if db.bind else ""
        if dialect_name == "postgresql":
            stmt = pg_insert(Stock).values(
                ticker=ticker_clean,
                company_name=company_name,
                sector=sector,
            )
            update_dict = {"company_name": company_name}
            if sector is not None:
                update_dict["sector"] = sector

            stmt = stmt.on_conflict_do_update(
                index_elements=["ticker"],
                set_=update_dict,
            )
            db.execute(stmt)
            db.commit()
        else:
            stock = db.query(Stock).filter(Stock.ticker == ticker_clean).first()
            if stock:
                stock.company_name = company_name
                if sector is not None:
                    stock.sector = sector
            else:
                stock = Stock(ticker=ticker_clean, company_name=company_name, sector=sector)
                db.add(stock)
            db.commit()
        return self.get_stock(db, ticker_clean)

    def search_stocks(self, db: Session, query: str, limit: int = 10) -> List[Stock]:
        q = f"%{query.strip()}%"
        return (
            db.query(Stock)
            .filter((Stock.ticker.ilike(q)) | (Stock.company_name.ilike(q)))
            .limit(limit)
            .all()
        )

    def get_latest_daily_price(self, db: Session, ticker: str) -> Optional[DailyPrice]:
        ticker_clean = ticker.upper().strip()
        stock = self.get_stock(db, ticker_clean)
        actual_ticker = stock.ticker if stock else ticker_clean
        from sqlalchemy import cast, String
        return (
            db.query(DailyPrice)
            .filter(
                DailyPrice.ticker == actual_ticker,
                DailyPrice.close.isnot(None),
                DailyPrice.close > 0,
                cast(DailyPrice.close, String) != 'NaN'
            )
            .order_by(DailyPrice.date.desc())
            .first()
        )

    def get_daily_prices(
        self,
        db: Session,
        ticker: str,
        days: int = 365,
    ) -> List[DailyPrice]:
        ticker_clean = ticker.upper().strip()
        stock = self.get_stock(db, ticker_clean)
        actual_ticker = stock.ticker if stock else ticker_clean
        cutoff_date = date.today() - timedelta(days=days)
        from sqlalchemy import cast, String
        return (
            db.query(DailyPrice)
            .filter(
                DailyPrice.ticker == actual_ticker,
                DailyPrice.date >= cutoff_date,
                DailyPrice.close.isnot(None),
                DailyPrice.close > 0,
                cast(DailyPrice.close, String) != 'NaN'
            )
            .order_by(DailyPrice.date.asc())
            .all()
        )

    def upsert_daily_prices(
        self,
        db: Session,
        ticker: str,
        records: List[Dict[str, Any]],
    ) -> int:
        if not records:
            return 0

        import math
        ticker_clean = ticker.upper().strip()
        prepared_records = []
        for r in records:
            close_val = r.get("close")
            if close_val is None:
                continue
            try:
                cf = float(close_val)
                if math.isnan(cf) or math.isinf(cf) or cf <= 0:
                    continue
            except (ValueError, TypeError):
                continue

            open_val = r.get("open")
            try:
                of = float(open_val) if open_val is not None else cf
                if math.isnan(of) or math.isinf(of) or of <= 0:
                    of = cf
            except (ValueError, TypeError):
                of = cf

            high_val = r.get("high")
            try:
                hf = float(high_val) if high_val is not None else max(of, cf)
                if math.isnan(hf) or math.isinf(hf) or hf <= 0:
                    hf = max(of, cf)
            except (ValueError, TypeError):
                hf = max(of, cf)

            low_val = r.get("low")
            try:
                lf = float(low_val) if low_val is not None else min(of, cf)
                if math.isnan(lf) or math.isinf(lf) or lf <= 0:
                    lf = min(of, cf)
            except (ValueError, TypeError):
                lf = min(of, cf)

            vol_val = r.get("volume", 0)
            try:
                vf = int(vol_val) if vol_val is not None and not math.isnan(float(vol_val)) else 0
            except (ValueError, TypeError):
                vf = 0

            prepared_records.append({
                "ticker": ticker_clean,
                "date": r["date"],
                "open": round(of, 2),
                "high": round(hf, 2),
                "low": round(lf, 2),
                "close": round(cf, 2),
                "volume": vf,
            })

        if not prepared_records:
            return 0

        dialect_name = getattr(db.bind.dialect, "name", "") if db.bind else ""
        if dialect_name == "postgresql":
            stmt = pg_insert(DailyPrice).values(prepared_records)
            stmt = stmt.on_conflict_do_update(
                index_elements=["ticker", "date"],
                set_={
                    "open": stmt.excluded.open,
                    "high": stmt.excluded.high,
                    "low": stmt.excluded.low,
                    "close": stmt.excluded.close,
                    "volume": stmt.excluded.volume,
                },
            )
            db.execute(stmt)
            db.commit()
        else:
            for r in prepared_records:
                existing = (
                    db.query(DailyPrice)
                    .filter(DailyPrice.ticker == r["ticker"], DailyPrice.date == r["date"])
                    .first()
                )
                if existing:
                    existing.open = r["open"]
                    existing.high = r["high"]
                    existing.low = r["low"]
                    existing.close = r["close"]
                    existing.volume = r["volume"]
                else:
                    db.add(DailyPrice(**r))
            db.commit()
        return len(prepared_records)

    def get_predictions(self, db: Session, ticker: str) -> List[Prediction]:
        """
        Retrieve offline-generated ML predictions for a ticker.
        Uses native PostgreSQL DISTINCT ON (model_name, target_date) ordered by generated_at DESC
        when running on PostgreSQL, and deduplication via set for SQLite compatibility.
        """
        ticker_clean = ticker.upper().strip()
        dialect_name = getattr(db.bind.dialect, "name", "") if db.bind else ""
        if dialect_name == "postgresql":
            stmt = text("""
                SELECT DISTINCT ON (model_name, target_date)
                    id, ticker, model_name, target_date, predicted_price, generated_at
                FROM predictions
                WHERE ticker = :ticker
                ORDER BY model_name, target_date, generated_at DESC
            """)
            records = db.query(Prediction).from_statement(stmt).params(ticker=ticker_clean).all()
        else:
            all_records = (
                db.query(Prediction)
                .filter(Prediction.ticker == ticker_clean)
                .order_by(Prediction.generated_at.desc())
                .all()
            )
            seen = set()
            records = []
            for p in all_records:
                key = (p.model_name, p.target_date)
                if key not in seen:
                    seen.add(key)
                    records.append(p)

        today = date.today()
        upcoming = [p for p in records if p.target_date >= today]
        active_records = upcoming if upcoming else records
        return sorted(active_records, key=lambda p: (p.target_date, p.model_name))

    def get_past_predictions(
        self,
        db: Session,
        ticker: str,
        before_or_on: Optional[date] = None,
        lookback_days: int = 60,
    ) -> List[Prediction]:
        """
        Retrieve settled historical predictions (latest per model_name + target_date)
        whose target_date falls on or before `before_or_on`.
        """
        ticker_clean = ticker.upper().strip()
        cutoff_end = before_or_on or date.today()
        cutoff_start = cutoff_end - timedelta(days=lookback_days)

        all_records = (
            db.query(Prediction)
            .filter(
                Prediction.ticker == ticker_clean,
                Prediction.target_date >= cutoff_start,
                Prediction.target_date <= cutoff_end,
            )
            .order_by(Prediction.generated_at.desc())
            .all()
        )
        seen = set()
        records: List[Prediction] = []
        for p in all_records:
            key = (p.model_name, p.target_date)
            if key not in seen:
                seen.add(key)
                records.append(p)
        return sorted(records, key=lambda p: (p.target_date, p.model_name))


stock_repository = StockRepository()
