/**
 * Convert an ISO timestamp or date string into YYYY-MM-DD in the user's local calendar.
 */
const toLocalDateKey = (value) => {
  if (!value) return "";
  const raw = String(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const d = new Date(raw);
  if (isNaN(d.getTime())) return raw.slice(0, 10);
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
};

/**
 * Map portfolio buy transactions onto visible chart bars so exact buy dots
 * appear at (matchedBar.date, convertedBuyPrice).
 *
 * @param {Array} buyPoints - Array of { id, shares, price, executed_at }
 * @param {Array} bars - Chart timeline entries containing `.date`
 * @param {number} conversionRate - Currency multiplier from stock native to display currency
 * @param {boolean} isIntraday - Whether `bars` represent 1D intraday ticks
 * @returns {Array} Mapped buy markers ready for ReferenceDot and tooltip enrichment
 */
export const mapBuyPointsToChartBars = (
  buyPoints = [],
  bars = [],
  conversionRate = 1,
  isIntraday = false
) => {
  if (!Array.isArray(buyPoints) || buyPoints.length === 0 || !Array.isArray(bars) || bars.length === 0) {
    return [];
  }

  const indexedBars = bars.map((b) => ({
    date: b.date,
    dateKey: toLocalDateKey(b.date),
    ts: new Date(b.date).getTime(),
  }));

  const firstDateKey = indexedBars[0].dateKey;
  const lastDateKey = indexedBars[indexedBars.length - 1].dateKey;
  const markers = [];

  buyPoints.forEach((bp, idx) => {
    const rawPrice = Number(bp?.price);
    const shares = Number(bp?.shares);
    if (!rawPrice || rawPrice <= 0 || !shares || shares <= 0 || !bp?.executed_at) {
      return;
    }

    const bpDateKey = toLocalDateKey(bp.executed_at);
    const bpTs = new Date(bp.executed_at).getTime();

    // Skip buys that happened before the visible chart timeframe
    if (!bpDateKey || bpDateKey < firstDateKey) {
      return;
    }

    let matchedBar = null;

    if (isIntraday) {
      // Only plot on 1D chart if the buy occurred on or after the session date
      if (bpDateKey > lastDateKey) {
        matchedBar = indexedBars[indexedBars.length - 1];
      } else {
        let bestDiff = Infinity;
        for (const bar of indexedBars) {
          if (bar.dateKey === bpDateKey || bpDateKey === lastDateKey) {
            const diff = Math.abs(bar.ts - bpTs);
            if (diff < bestDiff) {
              bestDiff = diff;
              matchedBar = bar;
            }
          }
        }
        if (!matchedBar) {
          matchedBar = indexedBars[indexedBars.length - 1];
        }
      }
    } else {
      matchedBar = indexedBars.find((b) => b.dateKey === bpDateKey) || null;
      if (!matchedBar) {
        // Snap weekend / after-hours / today's pending bar to the nearest prior trading bar
        for (let i = indexedBars.length - 1; i >= 0; i--) {
          if (indexedBars[i].dateKey <= bpDateKey) {
            matchedBar = indexedBars[i];
            break;
          }
        }
      }
    }

    if (!matchedBar) return;

    markers.push({
      id: bp.id || `buy-${idx}-${bp.executed_at}`,
      x: matchedBar.date,
      y: Number((rawPrice * conversionRate).toFixed(2)),
      shares,
      executed_at: bp.executed_at,
      dateKey: bpDateKey,
    });
  });

  return markers;
};
