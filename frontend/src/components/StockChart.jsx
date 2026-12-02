import React, { useState, useMemo } from "react";
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Line,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
  ReferenceDot,
} from "recharts";
import {
  TrendingUp,
  TrendingDown,
  Layers,
  AlertCircle,
  RefreshCw,
} from "lucide-react";
import { useCurrency, getStockNativeCurrency } from "../utils/currency";
import { useSettingsStore } from "../store/settingsStore";
import { mapBuyPointsToChartBars } from "../utils/buyMarkers";

/**
 * Format raw numbers into compact readable volumes (e.g. 42.5M, 1.2B)
 */
const formatVolume = (vol) => {
  if (!vol || isNaN(vol)) return "0";
  if (vol >= 1_000_000_000) return `${(vol / 1_000_000_000).toFixed(2)}B`;
  if (vol >= 1_000_000) return `${(vol / 1_000_000).toFixed(1)}M`;
  if (vol >= 1_000) return `${(vol / 1_000).toFixed(0)}K`;
  return vol.toLocaleString();
};

/**
 * Format date string into human friendly format
 */
const formatDate = (dateStr, is1D = false) => {
  if (!dateStr) return "";
  try {
    const d = new Date(dateStr);
    if (is1D || String(dateStr).includes("T") || String(dateStr).includes(":")) {
      return `${d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true })} • ${d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })}`;
    }
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return dateStr;
  }
};

/**
 * Short tick formatter for X-Axis
 */
const formatTickDate = (dateStr, is1D = false) => {
  if (!dateStr) return "";
  try {
    const d = new Date(dateStr);
    if (is1D || String(dateStr).includes("T") || String(dateStr).includes(":")) {
      return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", hour12: true });
    }
    return d.toLocaleDateString("en-US", {
      month: "short",
      day: "numeric",
    });
  } catch {
    return dateStr;
  }
};

/**
 * Custom dark-glass tooltip matching Equitix institutional aesthetic
 */
const CustomTooltip = ({ active, payload, is1D = false, previousClose = null, buyPrice = null }) => {
  const { formatRaw } = useCurrency();
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    const refPrice = is1D && previousClose != null ? previousClose : data.open;
    const isBullish = refPrice != null ? data.close >= refPrice : data.close >= data.open;
    const change = refPrice != null ? data.close - refPrice : data.close - data.open;
    const changePct = refPrice ? (change / refPrice) * 100 : 0;
    const vsBuyPct = buyPrice && buyPrice > 0 ? ((data.close - buyPrice) / buyPrice) * 100 : null;

    return (
      <div className="bg-brand-surface/95 backdrop-blur-md border border-brand-border rounded-2xl p-3.5 shadow-2xl text-xs space-y-2.5 min-w-[210px] pointer-events-none text-brand-textPrimary">
        <div className="flex items-center justify-between border-b border-brand-border pb-2">
          <span className="text-brand-textMuted text-[11px] font-medium">
            {formatDate(data.date, is1D)}
          </span>
          <span
            className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
              isBullish
                ? "bg-emerald-500/10 text-brand-emerald border border-brand-emerald/20"
                : "bg-red-500/10 text-brand-red border border-brand-red/20"
            }`}
          >
            {isBullish ? "+Bullish" : "-Bearish"}
          </span>
        </div>

        <div>
          <div className="text-[10px] text-brand-textMuted uppercase font-semibold tracking-wider">
            {data.isSessionOpenAnchor ? "Session Open Tick" : "Price"}
          </div>
          <div className="text-lg font-black text-brand-textPrimary">
            {formatRaw(data.close)}
          </div>
          <div
            className={`text-[11px] font-semibold flex items-center gap-1 mt-0.5 ${
              isBullish ? "text-brand-emerald" : "text-brand-red"
            }`}
          >
            {isBullish ? (
              <TrendingUp className="w-3 h-3" />
            ) : (
              <TrendingDown className="w-3 h-3" />
            )}
            <span>
              {isBullish ? "+" : ""}
              {formatRaw(change)} ({isBullish ? "+" : ""}
              {changePct.toFixed(2)}%)
              {is1D && previousClose != null ? " vs Prev Close" : ""}
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] pt-1.5 border-t border-brand-border">
          <div>
            <span className="text-brand-textMuted">Open: </span>
            <span className="font-semibold text-brand-textPrimary">
              {formatRaw(data.open)}
            </span>
          </div>
          <div>
            <span className="text-brand-textMuted">High: </span>
            <span className="font-semibold text-brand-emerald">
              {formatRaw(data.high)}
            </span>
          </div>
          <div>
            <span className="text-brand-textMuted">Low: </span>
            <span className="font-semibold text-brand-red">
              {formatRaw(data.low)}
            </span>
          </div>
          <div>
            <span className="text-brand-textMuted">Vol: </span>
            <span className="font-semibold text-brand-textSecondary">
              {formatVolume(data.volume)}
            </span>
          </div>
        </div>

        {vsBuyPct !== null && (
          <div className="pt-1.5 border-t border-brand-border flex items-center justify-between text-[11px]">
            <span className="text-brand-textMuted">vs Your Buy ({formatRaw(buyPrice)}):</span>
            <span className={`font-bold font-mono ${vsBuyPct >= 0 ? "text-brand-emerald" : "text-brand-red"}`}>
              {vsBuyPct >= 0 ? "+" : ""}
              {vsBuyPct.toFixed(2)}%
            </span>
          </div>
        )}

        {Array.isArray(data.buyEvents) && data.buyEvents.length > 0 && (
          <div className="pt-1.5 border-t border-brand-border space-y-1">
            {data.buyEvents.map((ev, idx) => (
              <div key={ev.id || idx} className="flex items-center justify-between text-[11px]">
                <span className="text-amber-500 font-bold flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-amber-500" />
                  Bought {ev.shares} sh:
                </span>
                <span className="font-bold font-mono text-amber-500">
                  {formatRaw(ev.y)}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }
  return null;
};

/**
 * Custom Candlestick shape for Recharts Bar
 */
const CandlestickShape = (props) => {
  const { x, width, payload, yAxisMin, yAxisMax, chartHeight } = props;
  if (!payload || yAxisMin === undefined || yAxisMax === undefined || !chartHeight) return null;

  const { open, close, high, low } = payload;
  const isBullish = close >= open;
  const isDark = typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  const color = isBullish ? (isDark ? "#00E676" : "#00A854") : (isDark ? "#FF3D00" : "#E53935");

  // Linear projection from price to Y coordinate
  const range = yAxisMax - yAxisMin;
  if (range <= 0) return null;

  const toY = (val) => chartHeight - ((val - yAxisMin) / range) * chartHeight;

  const yOpen = toY(open);
  const yClose = toY(close);
  const yHigh = toY(high);
  const yLow = toY(low);

  const candleWidth = Math.max(3, Math.min(width * 0.7, 12));
  const candleX = x + (width - candleWidth) / 2;
  const bodyY = Math.min(yOpen, yClose);
  const bodyHeight = Math.max(2, Math.abs(yClose - yOpen));
  const wickX = x + width / 2;

  return (
    <g>
      {/* High-Low Wick */}
      <line
        x1={wickX}
        y1={yHigh}
        x2={wickX}
        y2={yLow}
        stroke={color}
        strokeWidth={1.5}
        strokeLinecap="round"
      />
      {/* Open-Close Body */}
      <rect
        x={candleX}
        y={bodyY}
        width={candleWidth}
        height={bodyHeight}
        fill={color}
        rx={1}
        opacity={0.9}
      />
    </g>
  );
};

export const StockChart = ({
  data = [],
  ticker = "",
  timeframe = "1M",
  previousClose = null,
  currentPrice = null,
  lastRefreshedAt = null,
  currency: stockCurrency = null,
  investedPosition = null,
  isLoading = false,
  error = null,
  onRetry = null,
  onSelectTicker = null,
}) => {
  const { convert, symbol, formatRaw } = useCurrency();
  const nativeCurrency = getStockNativeCurrency(ticker, stockCurrency);
  const conversionRate = convert(1, nativeCurrency);

  const convertedPrevClose =
    previousClose != null && !isNaN(previousClose) && Number(previousClose) > 0
      ? Number((Number(previousClose) * conversionRate).toFixed(2))
      : null;

  const convertedCurrentPrice =
    currentPrice != null && !isNaN(currentPrice) && Number(currentPrice) > 0
      ? Number((Number(currentPrice) * conversionRate).toFixed(2))
      : null;

  const convertedBuyPrice =
    investedPosition?.average_price != null &&
    !isNaN(investedPosition.average_price) &&
    Number(investedPosition.average_price) > 0 &&
    Number(investedPosition.shares) > 0
      ? Number((Number(investedPosition.average_price) * conversionRate).toFixed(2))
      : null;

  const is1D =
    timeframe === "1D" ||
    (data.length > 0 &&
      (String(data[0].date).includes("T") || String(data[0].date).includes(":")));

  // Chart render mode: "area" (smooth neon) | "line" (precision) | "candles" (OHLC)
  const [chartMode, setChartMode] = useState("area");
  const [showVolume, setShowVolume] = useState(true);
  const [showBuyLine, setShowBuyLine] = useState(true);

  // Derive metrics and bounds from data converted to active display currency
  const {
    chartData,
    minPrice,
    maxPrice,
    maxVolume,
    periodChange,
    periodChangePercent,
    isPositive,
  } = useMemo(() => {
    if (!data || data.length === 0) {
      return {
        chartData: [],
        minPrice: 0,
        maxPrice: 100,
        maxVolume: 0,
        periodChange: 0,
        periodChangePercent: 0,
        isPositive: true,
      };
    }

    const activeData =
      conversionRate === 1
        ? data
        : data.map((d) => ({
            ...d,
            open: d.open != null ? Number((d.open * conversionRate).toFixed(2)) : d.open,
            high: d.high != null ? Number((d.high * conversionRate).toFixed(2)) : d.high,
            low: d.low != null ? Number((d.low * conversionRate).toFixed(2)) : d.low,
            close: d.close != null ? Number((d.close * conversionRate).toFixed(2)) : d.close,
          }));

    let processedData = activeData;

    // Handle 1D intraday timestamps and anchor the latest live tick to the exact refresh time
    if (is1D && activeData.length > 0) {
      const lastBar = activeData[activeData.length - 1];
      const lastBarTime = new Date(lastBar.date).getTime();
      const refreshDate = lastRefreshedAt ? new Date(lastRefreshedAt) : new Date();
      const refreshTime = refreshDate.getTime();

      const isSameDay =
        !isNaN(lastBarTime) &&
        !isNaN(refreshTime) &&
        new Date(lastBarTime).toDateString() === refreshDate.toDateString();

      if (isSameDay) {
        const livePrice = convertedCurrentPrice ?? lastBar.close;
        const refreshIso = refreshDate.toISOString();

        if (chartMode !== "candles") {
          // If the last bar from backend/yfinance has a timestamp rounded to the future interval (e.g. 1:35 when refresh is 1:32),
          // clamp the last bar's timestamp to the exact refresh time!
          if (lastBarTime > refreshTime) {
            processedData = activeData.map((d, idx) =>
              idx === activeData.length - 1
                ? {
                    ...d,
                    date: refreshIso,
                    close: livePrice,
                    high: Math.max(d.high || livePrice, livePrice),
                    low: Math.min(d.low || livePrice, livePrice),
                    isLiveTick: true,
                  }
                : d
            );
          } else if (refreshTime > lastBarTime + 45 * 1000) {
            // If the user refreshes between 5-minute candles (e.g. 1:32 when last candle was 1:30),
            // append the live tick at the EXACT refresh timestamp (1:32)!
            const liveTick = {
              date: refreshIso,
              open: lastBar.close,
              high: Math.max(lastBar.close, livePrice),
              low: Math.min(lastBar.close, livePrice),
              close: livePrice,
              volume: 0,
              isLiveTick: true,
            };
            processedData = [...activeData, liveTick];
          } else {
            // Within the same minute: update the last bar with the live refreshed price and timestamp
            processedData = activeData.map((d, idx) =>
              idx === activeData.length - 1
                ? {
                    ...d,
                    date: refreshIso,
                    close: livePrice,
                    high: Math.max(d.high || livePrice, livePrice),
                    low: Math.min(d.low || livePrice, livePrice),
                    isLiveTick: true,
                  }
                : d
            );
          }
        } else {
          // In candles mode: update the current ongoing candle with live price and clamp timestamp
          processedData = activeData.map((d, idx) =>
            idx === activeData.length - 1
              ? {
                  ...d,
                  close: livePrice,
                  high: Math.max(d.high || livePrice, livePrice),
                  low: Math.min(d.low || livePrice, livePrice),
                  date: lastBarTime > refreshTime ? refreshIso : d.date,
                  isLiveTick: true,
                }
              : d
          );
        }
      }
    }

    const highs = processedData.map((d) => d.high || d.close);
    const lows = processedData.map((d) => d.low || d.close);
    const volumes = processedData.map((d) => d.volume || 0);

    let min = Math.min(...lows);
    let max = Math.max(...highs);
    const maxVol = Math.max(...volumes);

    // If previous close is available, ensure chart vertical domain encompasses it
    if (convertedPrevClose != null && convertedPrevClose > 0) {
      min = Math.min(min, convertedPrevClose);
      max = Math.max(max, convertedPrevClose);
    }

    const latestCloseForBounds = convertedCurrentPrice ?? processedData[processedData.length - 1]?.close ?? max;
    const isBuyLineWithinReasonableRange =
      showBuyLine &&
      convertedBuyPrice != null &&
      latestCloseForBounds > 0 &&
      Math.abs(convertedBuyPrice - latestCloseForBounds) / latestCloseForBounds <= 0.35;

    if (isBuyLineWithinReasonableRange) {
      min = Math.min(min, convertedBuyPrice);
      max = Math.max(max, convertedBuyPrice);
    }

    const priceSpan = max - min;
    // Institutional 20% vertical padding for 1D ensures price curve floats freely without ceiling/floor clipping
    const paddingFactor = is1D ? 0.20 : 0.08;
    const padding = priceSpan > 0 ? priceSpan * paddingFactor : (min * 0.02 || 1);

    let yMin = Math.max(0, min - padding);
    let yMax = max + padding;

    if (priceSpan > 20) {
      yMin = Math.floor(yMin);
      yMax = Math.ceil(yMax);
    } else if (priceSpan > 2) {
      yMin = Math.floor(yMin * 2) / 2;
      yMax = Math.ceil(yMax * 2) / 2;
    } else {
      yMin = Math.floor(yMin * 10) / 10;
      yMax = Math.ceil(yMax * 10) / 10;
    }

    const lastPrice = processedData[processedData.length - 1]?.close || 1;
    let change = 0;
    let changePct = 0;

    if (is1D && convertedPrevClose != null && convertedPrevClose > 0) {
      // Standard financial convention: 1D return is benchmarked against Previous Close
      change = lastPrice - convertedPrevClose;
      changePct = (change / convertedPrevClose) * 100;
    } else {
      const firstPrice = processedData[0]?.close || 1;
      change = lastPrice - firstPrice;
      changePct = firstPrice ? (change / firstPrice) * 100 : 0;
    }

    return {
      chartData: processedData,
      minPrice: yMin,
      maxPrice: yMax,
      maxVolume: maxVol,
      periodChange: change,
      periodChangePercent: changePct,
      isPositive: change >= 0,
    };
  }, [data, conversionRate, convertedPrevClose, convertedCurrentPrice, convertedBuyPrice, showBuyLine, lastRefreshedAt, is1D, chartMode]);

  const latestRefPrice =
    convertedCurrentPrice ?? chartData[chartData.length - 1]?.close ?? null;
  const buyDelta =
    convertedBuyPrice != null && latestRefPrice != null
      ? latestRefPrice - convertedBuyPrice
      : null;
  const buyDeltaPct =
    convertedBuyPrice != null && convertedBuyPrice > 0 && buyDelta != null
      ? (buyDelta / convertedBuyPrice) * 100
      : null;
  const isAboveBuy = buyDelta != null ? buyDelta >= 0 : true;
  const buyLineVisibleInChart =
    showBuyLine &&
    convertedBuyPrice != null &&
    convertedBuyPrice >= minPrice &&
    convertedBuyPrice <= maxPrice;

  const buyMarkers = useMemo(() => {
    if (!showBuyLine || !investedPosition?.buy_points?.length || chartData.length === 0) {
      return [];
    }
    return mapBuyPointsToChartBars(
      investedPosition.buy_points,
      chartData,
      conversionRate,
      is1D
    );
  }, [showBuyLine, investedPosition, chartData, conversionRate, is1D]);

  const enrichedChartData = useMemo(() => {
    if (buyMarkers.length === 0) return chartData;
    const byX = new Map();
    buyMarkers.forEach((m) => {
      const list = byX.get(m.x) || [];
      list.push(m);
      byX.set(m.x, list);
    });
    return chartData.map((d) =>
      byX.has(d.date) ? { ...d, buyEvents: byX.get(d.date) } : d
    );
  }, [chartData, buyMarkers]);

  const { theme } = useSettingsStore();
  const isDark = theme === "dark";
  const bullishColor = isDark ? "#00E676" : "#00A854";
  const bearishColor = isDark ? "#FF3D00" : "#E53935";
  const themeColor = isPositive ? bullishColor : bearishColor;
  const gradientId = `stockGradient_${ticker}_${isPositive ? "up" : "down"}`;

  if (isLoading) {
    return (
      <div className="h-64 bg-brand-surface/40 rounded-2xl border border-white/5 flex flex-col items-center justify-center text-brand-textMuted text-xs gap-3">
        <div className="relative">
          <RefreshCw className="w-8 h-8 text-brand-emerald animate-spin" />
        </div>
        <span className="font-medium tracking-wide">
          Streaming time-series OHLCV history...
        </span>
      </div>
    );
  }

  if (error) {
    const errorDetail = error?.response?.data?.detail || error?.message || "";
    // Check if error message contains a suggestion: e.g. Did you mean 'ALOKINDS.NS'
    const matchSuggestion = errorDetail.match(/Did you mean '([^']+)'/i);
    const suggestedTicker = matchSuggestion ? matchSuggestion[1] : null;

    return (
      <div className="min-h-64 bg-brand-surface/40 rounded-2xl border border-red-500/20 flex flex-col items-center justify-center text-xs p-6 text-center gap-3">
        <AlertCircle className="w-8 h-8 text-brand-red" />
        <div>
          <p className="font-semibold text-white">Historical Data Unavailable</p>
          <p className="text-brand-textMuted text-[11px] mt-1 max-w-sm">
            {errorDetail || `Market OHLCV candlestick data for ${ticker} could not be retrieved from exchange.`}
          </p>
        </div>

        {suggestedTicker && onSelectTicker && (
          <div className="bg-brand-emerald/10 border border-brand-emerald/30 rounded-xl px-4 py-2 flex items-center gap-2">
            <span className="text-brand-textSecondary text-xs">Did you mean:</span>
            <button
              onClick={() => onSelectTicker(suggestedTicker)}
              className="text-xs font-mono font-bold text-brand-emerald hover:underline cursor-pointer"
            >
              {suggestedTicker} →
            </button>
          </div>
        )}

        <div className="flex items-center gap-2 flex-wrap justify-center pt-1">
          {onRetry && (
            <button
              onClick={onRetry}
              className="px-4 py-1.5 rounded-xl bg-brand-surface border border-white/10 hover:border-brand-emerald/40 text-brand-emerald font-bold text-xs transition-colors cursor-pointer"
            >
              Retry Fetch
            </button>
          )}
          {onSelectTicker && (
            <div className="flex items-center gap-1.5 text-[11px] text-brand-textMuted flex-wrap justify-center">
              <span>Try:</span>
              {["ALOKINDS.NS", "RELIANCE.NS", "TCS.NS", "AAPL"].map((t) => (
                <button
                  key={t}
                  onClick={() => onSelectTicker(t)}
                  className="px-2 py-0.5 rounded-lg bg-white/5 hover:bg-white/10 text-white font-mono text-[10px] cursor-pointer"
                >
                  {t}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (!chartData || chartData.length === 0) {
    return (
      <div className="h-64 bg-brand-surface/40 rounded-2xl border border-white/5 flex flex-col items-center justify-center text-brand-textMuted text-xs gap-2">
        <Layers className="w-8 h-8 text-brand-textMuted/40" />
        <span>No historical price bars recorded for this lookback window.</span>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Chart Top Utility Bar: Mode selector & Period Performance */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs px-1">
        {/* Period Net Return Pill + Active Position Status */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2">
            <span className="text-[11px] text-brand-textMuted">
              {is1D ? "Session Return:" : "Period Return:"}
            </span>
            <span
              className={`font-bold flex items-center gap-1 ${
                isPositive ? "text-brand-emerald" : "text-brand-red"
              }`}
            >
              {isPositive ? (
                <TrendingUp className="w-3.5 h-3.5" />
              ) : (
                <TrendingDown className="w-3.5 h-3.5" />
              )}
              {isPositive ? "+" : ""}
              {formatRaw(periodChange)} ({isPositive ? "+" : ""}
              {periodChangePercent.toFixed(2)}%)
            </span>
          </div>

          {convertedBuyPrice != null && buyDeltaPct != null && (
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[10px] font-bold font-mono ${
                isAboveBuy
                  ? "bg-emerald-500/10 text-brand-emerald border-brand-emerald/30"
                  : "bg-red-500/10 text-brand-red border-brand-red/30"
              }`}
              title={`Your avg buy price is ${formatRaw(convertedBuyPrice)} across ${investedPosition.shares} shares`}
            >
              <span>Your Buy: {formatRaw(convertedBuyPrice)}</span>
              <span>•</span>
              <span>
                {isAboveBuy ? "Above" : "Below"} ({isAboveBuy ? "+" : ""}
                {buyDeltaPct.toFixed(2)}%)
              </span>
            </span>
          )}
        </div>

        {/* View Mode Switcher [Area | Line | Candles] */}
        <div className="flex items-center gap-1 bg-brand-surface p-0.5 rounded-xl border border-brand-border shadow-xs">
          <button
            onClick={() => setChartMode("area")}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
              chartMode === "area"
                ? "bg-brand-card text-brand-emerald font-bold shadow-xs border border-brand-border"
                : "text-brand-textMuted hover:text-brand-textPrimary"
            }`}
          >
            Area
          </button>
          <button
            onClick={() => setChartMode("line")}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
              chartMode === "line"
                ? "bg-brand-card text-brand-emerald font-bold shadow-xs border border-brand-border"
                : "text-brand-textMuted hover:text-brand-textPrimary"
            }`}
          >
            Line
          </button>
          <button
            onClick={() => setChartMode("candles")}
            className={`px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-colors cursor-pointer ${
              chartMode === "candles"
                ? "bg-brand-card text-brand-emerald font-bold shadow-xs border border-brand-border"
                : "text-brand-textMuted hover:text-brand-textPrimary"
            }`}
          >
            Candles
          </button>
        </div>
      </div>

      {/* Main Chart Canvas */}
      <div className="w-full h-64 sm:h-72 md:h-80 lg:h-[380px] select-none">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart
            data={enrichedChartData}
            margin={{ top: 14, right: convertedPrevClose != null ? 36 : 12, left: -20, bottom: 0 }}
          >
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={themeColor} stopOpacity={isDark ? 0.35 : 0.22} />
                <stop offset="95%" stopColor={themeColor} stopOpacity={0.0} />
              </linearGradient>
            </defs>

            <CartesianGrid
              strokeDasharray="3 3"
              vertical={false}
              stroke={isDark ? "rgba(255, 255, 255, 0.05)" : "rgba(15, 23, 42, 0.06)"}
            />

            {/* Previous Close Reference Line (Google Finance / Institutional Benchmark) */}
            {convertedPrevClose != null && (
              <ReferenceLine
                yAxisId="price"
                y={convertedPrevClose}
                stroke="#64748B"
                strokeDasharray="4 4"
                strokeWidth={1.2}
                label={{
                  value: `Prev Close ${symbol}${convertedPrevClose}`,
                  position: "insideTopRight",
                  fill: "#94A3B8",
                  fontSize: 10,
                  fontWeight: 600,
                  offset: 6,
                }}
              />
            )}

            {/* User's Invested Average Buy Price Horizontal Marker */}
            {buyLineVisibleInChart && (
              <ReferenceLine
                yAxisId="price"
                y={convertedBuyPrice}
                stroke={isAboveBuy ? bullishColor : bearishColor}
                strokeDasharray="6 3"
                strokeWidth={1.8}
                label={{
                  value: `Your Buy ${formatRaw(convertedBuyPrice)} (${
                    isAboveBuy ? "▲ +" : "▼ "
                  }${buyDeltaPct?.toFixed(2) ?? "0.00"}%)`,
                  position: isAboveBuy ? "insideBottomLeft" : "insideTopLeft",
                  fill: isAboveBuy ? bullishColor : bearishColor,
                  fontSize: 10,
                  fontWeight: 700,
                  offset: 6,
                }}
              />
            )}

            <XAxis
              dataKey="date"
              tickFormatter={(val) => formatTickDate(val, is1D)}
              stroke="#64748B"
              fontSize={10}
              tickLine={false}
              axisLine={{ stroke: isDark ? "rgba(255, 255, 255, 0.1)" : "rgba(15, 23, 42, 0.1)" }}
              minTickGap={is1D ? 35 : 25}
            />

            {/* Primary Price Axis */}
            <YAxis
              yAxisId="price"
              domain={[minPrice, maxPrice]}
              stroke="#64748B"
              fontSize={10}
              tickLine={false}
              axisLine={false}
              tickFormatter={(v) => `${symbol}${v}`}
              orientation="left"
            />

            {/* Secondary Volume Axis (Hidden overlay occupying bottom 25%) */}
            <YAxis
              yAxisId="volume"
              domain={[0, maxVolume * 4 || 1]}
              hide={true}
              orientation="right"
            />

            <Tooltip
              content={
                <CustomTooltip
                  is1D={is1D}
                  previousClose={convertedPrevClose}
                  buyPrice={showBuyLine ? convertedBuyPrice : null}
                />
              }
            />

            {/* Volume sub-overlay bars */}
            {showVolume && (
              <Bar
                yAxisId="volume"
                dataKey="volume"
                fill={isDark ? "rgba(255, 255, 255, 0.07)" : "rgba(15, 23, 42, 0.08)"}
                radius={[2, 2, 0, 0]}
                maxBarSize={8}
                isAnimationActive={false}
              />
            )}

            {/* Chart Mode Renderers */}
            {chartMode === "area" && (
              <Area
                yAxisId="price"
                type="monotone"
                dataKey="close"
                stroke={themeColor}
                strokeWidth={2.5}
                fillOpacity={1}
                fill={`url(#${gradientId})`}
                dot={false}
                activeDot={{
                  r: 5,
                  fill: themeColor,
                  stroke: "#0A0E17",
                  strokeWidth: 2,
                }}
              />
            )}

            {chartMode === "line" && (
              <Line
                yAxisId="price"
                type="monotone"
                dataKey="close"
                stroke={themeColor}
                strokeWidth={2.5}
                dot={false}
                activeDot={{
                  r: 5,
                  fill: themeColor,
                  stroke: "#0A0E17",
                  strokeWidth: 2,
                }}
              />
            )}

            {chartMode === "candles" && (
              <Bar
                yAxisId="price"
                dataKey="close"
                isAnimationActive={false}
                shape={(props) => (
                  <CandlestickShape
                    {...props}
                    yAxisMin={minPrice}
                    yAxisMax={maxPrice}
                    chartHeight={200}
                  />
                )}
              />
            )}

            {/* Exact Buy Execution Dot Markers */}
            {buyMarkers.map((m) =>
              m.y >= minPrice && m.y <= maxPrice ? (
                <ReferenceDot
                  key={m.id}
                  yAxisId="price"
                  x={m.x}
                  y={m.y}
                  r={5.5}
                  fill="#F59E0B"
                  stroke={isDark ? "#0A0E17" : "#FFFFFF"}
                  strokeWidth={2}
                  label={
                    buyMarkers.length <= 3
                      ? {
                          value: "BUY",
                          position: "top",
                          fill: "#F59E0B",
                          fontSize: 9,
                          fontWeight: 800,
                        }
                      : undefined
                  }
                />
              ) : null
            )}
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* Chart Footer Legend / Sub-Controls */}
      <div className="flex items-center justify-between text-[11px] text-brand-textMuted pt-1 border-t border-white/5">
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5">
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: themeColor }}
            />
            {ticker} Close
          </span>
          {convertedPrevClose != null && (
            <span className="flex items-center gap-1.5 text-slate-400 font-mono">
              <span className="w-3 border-t border-dashed border-slate-400 inline-block" />
              Prev Close: {symbol}{convertedPrevClose}
            </span>
          )}
          {convertedBuyPrice != null && (
            <button
              onClick={() => setShowBuyLine((prev) => !prev)}
              className={`flex items-center gap-1.5 font-mono cursor-pointer transition-opacity ${
                showBuyLine ? "opacity-100" : "opacity-45 line-through"
              } ${isAboveBuy ? "text-brand-emerald" : "text-brand-red"}`}
              title="Toggle your buy-price line on the chart"
            >
              <span
                className="w-3 border-t-2 border-dashed inline-block"
                style={{ borderColor: isAboveBuy ? bullishColor : bearishColor }}
              />
              Your Buy: {formatRaw(convertedBuyPrice)}
            </button>
          )}
          <button
            onClick={() => setShowVolume((prev) => !prev)}
            className={`hover:text-white transition-colors ${
              showVolume ? "text-brand-textSecondary" : "text-brand-textMuted line-through"
            }`}
          >
            Volume Overlay
          </button>
        </div>
        <span className="text-[10px] tracking-wider uppercase font-semibold font-mono">
          {is1D ? "Data Stream: 5-Min Intraday Ticks" : "Data Stream: Daily OHLCV"}
        </span>
      </div>
    </div>
  );
};
