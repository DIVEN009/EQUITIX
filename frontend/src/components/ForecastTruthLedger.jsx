import React from "react";
import {
  History,
  CheckCircle2,
  XCircle,
  Award,
  Target,
  Loader2,
  Database,
  Activity,
} from "lucide-react";
import { useCurrency } from "../utils/currency";

/**
 * Displays a transparent Truth Ledger comparing past model predictions
 * against actual closing prices, including directional hit rate and price error.
 */
export const ForecastTruthLedger = ({
  ticker,
  accuracyData,
  horizon,
  onHorizonChange,
  isLoading = false,
  activeModel = "all",
}) => {
  const { formatStock } = useCurrency();
  const summary = accuracyData?.summary;
  const points = accuracyData?.points || [];

  // Show most recent settled sessions at the top of the table
  const rowsNewestFirst = [...points].reverse();

  const useBaselineFocus = activeModel === "linear";
  const focusHits = useBaselineFocus
    ? summary?.baseline_direction_hits ?? 0
    : summary?.lstm_direction_hits ?? 0;
  const focusHitRate = useBaselineFocus
    ? summary?.baseline_hit_rate_pct ?? 0
    : summary?.lstm_hit_rate_pct ?? 0;
  const focusAvgErr = useBaselineFocus
    ? summary?.baseline_avg_error_pct ?? 0
    : summary?.lstm_avg_error_pct ?? 0;
  const focusMae = useBaselineFocus
    ? summary?.baseline_mae ?? 0
    : summary?.lstm_mae ?? 0;
  const focusLabel = useBaselineFocus ? "Trend Line" : "AI Pattern";

  const bestLabel =
    summary?.best_model === "LinearReg_v1"
      ? "Trend Line"
      : summary?.best_model === "LSTM_v1"
      ? "AI Pattern"
      : "---";

  return (
    <div className="glass-panel rounded-3xl p-5 sm:p-6 space-y-5 border border-brand-border shadow-cardGlass">
      {/* Header & Horizon Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-brand-emerald" />
            <h3 className="text-xs font-bold text-brand-textPrimary uppercase tracking-wider">
              Past Predictions vs. Actual Price
            </h3>
            {summary?.saved_live_count > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-brand-emerald/15 text-brand-emerald border border-brand-emerald/30 text-[9px] font-bold flex items-center gap-1">
                <Database className="w-2.5 h-2.5" />
                <span>{summary.saved_live_count} Saved Live</span>
              </span>
            )}
          </div>
          <p className="text-[11px] text-brand-textMuted mt-0.5">
            Track record on untouched sessions: what the models guessed {horizon === 1 ? "1 trading day" : "7 trading days"} earlier vs. real market close.
          </p>
        </div>

        {/* 1D Prior vs 7D Prior Switcher */}
        <div className="inline-flex items-center p-1 rounded-xl bg-brand-surface border border-brand-border self-start sm:self-auto shrink-0">
          {[
            { value: 1, label: "1-Day Calls" },
            { value: 7, label: "7-Day Calls" },
          ].map((opt) => (
            <button
              key={opt.value}
              onClick={() => onHorizonChange(opt.value)}
              className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                horizon === opt.value
                  ? "bg-brand-emerald text-white dark:text-brand-bg shadow-sm"
                  : "text-brand-textMuted hover:text-brand-textPrimary"
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <div className="h-40 rounded-2xl bg-brand-surface/40 border border-brand-border flex flex-col items-center justify-center gap-2 text-xs text-brand-textMuted">
          <Loader2 className="w-6 h-6 text-brand-emerald animate-spin" />
          <span>Grading past predictions against actual closes...</span>
        </div>
      ) : points.length === 0 ? (
        <div className="h-36 rounded-2xl bg-brand-surface/40 border border-brand-border flex flex-col items-center justify-center gap-2 text-xs text-brand-textMuted text-center px-4">
          <Activity className="w-6 h-6 text-brand-textMuted/50" />
          <span>Not enough historical price bars yet to grade past predictions for {ticker}.</span>
        </div>
      ) : (
        <>
          {/* Plain-English Summary Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-2xl bg-brand-surface/70 border border-brand-border p-3.5 space-y-1">
              <div className="flex items-center justify-between text-[10px] text-brand-textMuted uppercase font-semibold">
                <span>Direction Score ({focusLabel})</span>
                <Target className="w-3.5 h-3.5 text-brand-emerald" />
              </div>
              <div className="text-lg font-black text-brand-textPrimary font-mono">
                {focusHits} / {summary.total_evaluated}{" "}
                <span className="text-xs font-bold text-brand-emerald">
                  ({focusHitRate.toFixed(1)}%)
                </span>
              </div>
              <p className="text-[10px] text-brand-textMuted">
                Correctly called UP vs. DOWN move
              </p>
            </div>

            <div className="rounded-2xl bg-brand-surface/70 border border-brand-border p-3.5 space-y-1">
              <div className="flex items-center justify-between text-[10px] text-brand-textMuted uppercase font-semibold">
                <span>Avg Price Miss</span>
                <Activity className="w-3.5 h-3.5 text-brand-cyan" />
              </div>
              <div className="text-lg font-black text-brand-textPrimary font-mono">
                ±{focusAvgErr.toFixed(2)}%{" "}
                <span className="text-xs font-semibold text-brand-textSecondary">
                  ({formatStock(focusMae, ticker)})
                </span>
              </div>
              <p className="text-[10px] text-brand-textMuted">
                Average gap between guess &amp; close
              </p>
            </div>

            <div className="rounded-2xl bg-brand-surface/70 border border-brand-border p-3.5 space-y-1">
              <div className="flex items-center justify-between text-[10px] text-brand-textMuted uppercase font-semibold">
                <span>Better Track Record</span>
                <Award className="w-3.5 h-3.5 text-brand-emerald" />
              </div>
              <div className="text-lg font-black text-brand-emerald">
                {bestLabel}
              </div>
              <p className="text-[10px] text-brand-textMuted font-mono">
                AI Pattern {summary.lstm_hit_rate_pct.toFixed(1)}% vs Trend Line {summary.baseline_hit_rate_pct.toFixed(1)}%
              </p>
            </div>
          </div>

          {/* Truth Ledger Table */}
          <div className="overflow-x-auto max-h-80 overflow-y-auto pr-1">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-brand-card/95 backdrop-blur-sm z-10">
                <tr className="border-b border-brand-border text-[10px] text-brand-textMuted uppercase tracking-wider">
                  <th className="pb-2.5 font-semibold">Date</th>
                  <th className="pb-2.5 font-semibold">Prior Close</th>
                  <th className="pb-2.5 font-semibold">Actual Close</th>
                  <th className="pb-2.5 font-semibold text-brand-emerald">AI Pattern Guess</th>
                  <th className="pb-2.5 font-semibold text-brand-cyan">Trend Line Guess</th>
                  <th className="pb-2.5 font-semibold text-right">Call Result</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-brand-border font-mono">
                {rowsNewestFirst.map((row) => {
                  const actualMovePct =
                    row.reference_close > 0
                      ? ((row.actual_close - row.reference_close) / row.reference_close) * 100
                      : 0;
                  const primaryHit = useBaselineFocus
                    ? row.baseline_direction_hit
                    : row.lstm_direction_hit;

                  return (
                    <tr
                      key={row.date}
                      className="hover:bg-brand-cardHover/60 transition-colors"
                    >
                      <td className="py-2.5 text-brand-textSecondary whitespace-nowrap">
                        <div className="font-semibold text-brand-textPrimary">{row.date}</div>
                        <span className="text-[9px] uppercase tracking-wider text-brand-textMuted">
                          {row.source === "saved_live" ? "Saved Live" : "Replay"}
                        </span>
                      </td>

                      <td className="py-2.5 text-brand-textMuted whitespace-nowrap">
                        {formatStock(row.reference_close, ticker)}
                      </td>

                      <td className="py-2.5 whitespace-nowrap">
                        <div className="font-bold text-brand-textPrimary">
                          {formatStock(row.actual_close, ticker)}
                        </div>
                        <span
                          className={`text-[10px] font-semibold ${
                            actualMovePct >= 0 ? "text-brand-emerald" : "text-brand-red"
                          }`}
                        >
                          {actualMovePct >= 0 ? "+" : ""}
                          {actualMovePct.toFixed(2)}%
                        </span>
                      </td>

                      <td className="py-2.5 whitespace-nowrap">
                        <div className="font-bold text-brand-textPrimary">
                          {row.lstm_predicted != null
                            ? formatStock(row.lstm_predicted, ticker)
                            : "---"}
                        </div>
                        {row.lstm_error_pct != null && (
                          <span className="text-[10px] text-brand-textMuted">
                            err {row.lstm_error_pct >= 0 ? "+" : ""}
                            {row.lstm_error_pct.toFixed(2)}%
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 whitespace-nowrap">
                        <div className="font-semibold text-brand-textPrimary">
                          {row.baseline_predicted != null
                            ? formatStock(row.baseline_predicted, ticker)
                            : "---"}
                        </div>
                        {row.baseline_error_pct != null && (
                          <span className="text-[10px] text-brand-textMuted">
                            err {row.baseline_error_pct >= 0 ? "+" : ""}
                            {row.baseline_error_pct.toFixed(2)}%
                          </span>
                        )}
                      </td>

                      <td className="py-2.5 text-right whitespace-nowrap">
                        {primaryHit ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-brand-emerald border border-brand-emerald/30 text-[10px] font-bold font-sans">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Hit</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/15 text-brand-red border border-brand-red/30 text-[10px] font-bold font-sans">
                            <XCircle className="w-3 h-3" />
                            <span>Miss</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
};
