import React, { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  TrendingUp,
  TrendingDown,
  ChevronDown,
  ChevronUp,
  Loader2,
  ListFilter,
} from "lucide-react";
import { fetchMarketOverviewApi } from "../api/stocks";
import { useCurrency } from "../utils/currency";

const PAGE_SIZE = 8;

const MARKET_FILTERS = [
  { id: "ALL", label: "All" },
  { id: "NSE", label: "India" },
  { id: "US", label: "US" },
];

/**
 * Displays a vertical 8-stock market overview list in the side panel
 * with a subtle "Load More" option at the bottom.
 */
export const MarketOverviewGrid = ({
  selectedTicker,
  onSelectTicker,
  holdings = [],
}) => {
  const { formatStock } = useCurrency();
  const [marketFilter, setMarketFilter] = useState("ALL");
  const [extraPages, setExtraPages] = useState([]);
  const [extraHasMore, setExtraHasMore] = useState(null);
  const [isLoadingMore, setIsLoadingMore] = useState(false);

  const { data: firstPage, isLoading: isLoadingInitial } = useQuery({
    queryKey: ["marketOverview", marketFilter],
    queryFn: () => fetchMarketOverviewApi(0, PAGE_SIZE, marketFilter),
    staleTime: 1000 * 60 * 2,
    retry: 1,
  });

  const ownedTickers = React.useMemo(() => {
    const set = new Set();
    (holdings || []).forEach((h) => {
      if (h?.ticker && Number(h.shares) > 0) {
        set.add(h.ticker.toUpperCase().trim());
      }
    });
    return set;
  }, [holdings]);

  const items = React.useMemo(() => {
    const base = firstPage?.items || [];
    if (extraPages.length === 0) return base;
    const seen = new Set(base.map((p) => p.ticker));
    const merged = [...base];
    extraPages.forEach((p) => {
      if (!seen.has(p.ticker)) {
        seen.add(p.ticker);
        merged.push(p);
      }
    });
    return merged;
  }, [firstPage, extraPages]);

  const total = firstPage?.total || 0;
  const hasMore = extraHasMore !== null ? extraHasMore : Boolean(firstPage?.has_more);

  const handleFilterChange = (nextFilter) => {
    setMarketFilter(nextFilter);
    setExtraPages([]);
    setExtraHasMore(null);
  };

  const handleLoadMore = async () => {
    if (isLoadingMore || !hasMore) return;
    setIsLoadingMore(true);
    try {
      const res = await fetchMarketOverviewApi(items.length, PAGE_SIZE, marketFilter);
      setExtraPages((prev) => [...prev, ...(res?.items || [])]);
      setExtraHasMore(Boolean(res?.has_more));
    } finally {
      setIsLoadingMore(false);
    }
  };

  const handleCollapse = () => {
    setExtraPages([]);
    setExtraHasMore(null);
  };

  return (
    <div className="glass-panel rounded-3xl p-5 border border-brand-border shadow-cardGlass space-y-3.5">
      {/* Header & Compact Market Filter Pills */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <ListFilter className="w-4 h-4 text-brand-emerald shrink-0" />
          <h3 className="text-xs font-bold text-brand-textPrimary uppercase tracking-wider truncate">
            Explore Stocks
          </h3>
          {total > 0 && (
            <span className="text-[10px] font-mono text-brand-textMuted shrink-0">
              ({items.length}/{total})
            </span>
          )}
        </div>

        <div className="inline-flex items-center p-0.5 rounded-xl bg-brand-surface border border-brand-border shrink-0">
          {MARKET_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => handleFilterChange(f.id)}
              className={`px-2 py-1 rounded-lg text-[10px] font-semibold transition-all cursor-pointer ${
                marketFilter === f.id
                  ? "bg-brand-emerald text-white dark:text-brand-bg font-bold shadow-xs"
                  : "text-brand-textMuted hover:text-brand-textPrimary"
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Vertical Stock List */}
      {isLoadingInitial ? (
        <div className="space-y-2">
          {Array.from({ length: PAGE_SIZE }).map((_, i) => (
            <div
              key={i}
              className="h-14 rounded-2xl bg-brand-surface/60 border border-brand-border animate-pulse"
            />
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="py-5 text-center text-xs text-brand-textMuted">
          Could not load stocks right now. Use the search bar above to look up any ticker.
        </div>
      ) : (
        <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
          {items.map((item) => {
            const isSelected =
              selectedTicker?.toUpperCase().trim() === item.ticker.toUpperCase().trim();
            const isOwned = ownedTickers.has(item.ticker.toUpperCase().trim());
            const chgPct = Number(item.change_percent) || 0;
            const isUp = chgPct >= 0;

            return (
              <button
                key={item.ticker}
                type="button"
                onClick={() => onSelectTicker(item.ticker)}
                className={`w-full text-left px-3.5 py-2.5 rounded-2xl border transition-all cursor-pointer flex items-center justify-between gap-3 ${
                  isSelected
                    ? "bg-brand-emerald/10 border-brand-emerald shadow-sm"
                    : "bg-brand-surface hover:bg-brand-cardHover border-brand-border hover:border-brand-borderHover"
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono font-extrabold text-xs text-brand-textPrimary truncate">
                      {item.ticker}
                    </span>
                    <span className="text-[9px] font-mono font-bold px-1.5 py-0.2 rounded bg-black/5 dark:bg-white/5 text-brand-textMuted shrink-0">
                      {item.exchange}
                    </span>
                    {isOwned && (
                      <span
                        className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0"
                        title="In your portfolio"
                      />
                    )}
                  </div>
                  <p className="text-[11px] text-brand-textMuted truncate mt-0.5">
                    {item.company_name}
                  </p>
                </div>

                <div className="text-right shrink-0">
                  <div className="font-mono font-black text-xs text-brand-textPrimary">
                    {item.current_price != null
                      ? formatStock(item.current_price, item.ticker, 2, item.currency)
                      : "---"}
                  </div>
                  {item.change_percent != null && (
                    <span
                      className={`inline-flex items-center justify-end gap-0.5 text-[10px] font-bold font-mono mt-0.5 ${
                        isUp ? "text-brand-emerald" : "text-brand-red"
                      }`}
                    >
                      {isUp ? (
                        <TrendingUp className="w-2.5 h-2.5" />
                      ) : (
                        <TrendingDown className="w-2.5 h-2.5" />
                      )}
                      {isUp ? "+" : ""}
                      {chgPct.toFixed(2)}%
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Subtle Load More / Show Less Footer */}
      {(hasMore || items.length > PAGE_SIZE) && (
        <div className="flex items-center justify-center gap-2 pt-1 border-t border-brand-border">
          {hasMore && (
            <button
              type="button"
              onClick={handleLoadMore}
              disabled={isLoadingMore}
              className="mt-2 px-3.5 py-1.5 rounded-full bg-brand-surface hover:bg-brand-cardHover border border-brand-border hover:border-brand-emerald/40 text-[11px] font-semibold text-brand-textSecondary hover:text-brand-emerald transition-all cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-60"
            >
              {isLoadingMore ? (
                <>
                  <Loader2 className="w-3 h-3 animate-spin text-brand-emerald" />
                  <span>Loading...</span>
                </>
              ) : (
                <>
                  <span>Load More ({Math.min(PAGE_SIZE, total - items.length)})</span>
                  <ChevronDown className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          )}
          {items.length > PAGE_SIZE && (
            <button
              type="button"
              onClick={handleCollapse}
              className="mt-2 px-3 py-1.5 rounded-full bg-brand-surface hover:bg-brand-cardHover border border-brand-border text-[11px] font-semibold text-brand-textMuted hover:text-brand-textPrimary transition-all cursor-pointer inline-flex items-center gap-1"
            >
              <span>Less</span>
              <ChevronUp className="w-3 h-3" />
            </button>
          )}
        </div>
      )}
    </div>
  );
};
