// SmartXSense: Explainable Hybrid Demand Forecasting Dashboard
// Main shell + navigation. All pages and controls load live API data.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ForecastDashboard from "./components/forecasting/ForecastDashboard";
import DomainsPage from "./components/forecasting/DomainsPage";
import OverviewDashboard from "./components/overview/OverviewDashboard";
import ExplainabilityPage from "./components/xai/ExplainabilityPage";
import ModelsCatalogPage from "./components/models/ModelsCatalogPage";
import ReportsPage from "./components/reports/ReportsPage";
import SystemSettingsPage from "./components/settings/SystemSettingsPage";
import AskSmartXSenseChat from "./components/llm/AskSmartXSenseChat";
import { COLORS, alpha, modelColor } from "./styles/theme";
import useTheme from "./hooks/useTheme";
import { ToastProvider, useToast } from "./components/common/ToastContext";
import { Spinner } from "./components/common/Spinner";
import EmptyState from "./components/common/EmptyState";
import { fetchDashboardSummary, fetchHealthStatus, fetchModelsCatalog } from "./services/mlApi";
import { loadSavedDomain, resolveInitialNavigation, saveDomain } from "./utils/domainNavHelpers";

const GlowBadge = ({ children, color = COLORS.primary }) => (
  <span
    style={{
      background: alpha(color, "1F"),
      color,
      border: `1px solid ${alpha(color, "44")}`,
      borderRadius: 999,
      padding: "3px 10px",
      fontSize: 11,
      fontWeight: 700,
      letterSpacing: "0.04em",
      textTransform: "uppercase",
      whiteSpace: "nowrap",
    }}
  >
    {children}
  </span>
);

const NAV_ITEMS = [
  { id: "home", icon: "⌂", label: "Home", keywords: "landing overview intro capabilities" },
  { id: "dashboard", icon: "◫", label: "Dashboard", keywords: "kpi metrics summary runs" },
  { id: "domains", icon: "◪", label: "Domains", keywords: "domains retail electricity sales store grid load mw upload forecast" },
  { id: "forecast", icon: "↗", label: "Forecasts", keywords: "predict future model compare benchmark" },
  { id: "xai", icon: "◎", label: "Explainability", keywords: "shap lime drivers attribution" },
  { id: "models", icon: "◈", label: "AI Models", keywords: "random forest xgboost hybrid arima lstm" },
  { id: "reports", icon: "▤", label: "Reports", keywords: "pdf csv json audit export" },
  { id: "settings", icon: "⚙", label: "Settings", keywords: "health api version status capabilities" },
];

const Sidebar = ({ active, onSelectPage, collapsed, setCollapsed, mobileOpen, setMobileOpen }) => (
  <>
    <div
      className={`sx-mobile-backdrop ${mobileOpen ? "is-open" : ""}`}
      onClick={() => setMobileOpen(false)}
      aria-hidden={!mobileOpen}
    />
    <aside
      aria-label="Primary navigation"
      className={`sx-sidebar ${collapsed ? "is-collapsed" : ""} ${mobileOpen ? "is-mobile-open" : ""}`}
    >
      <div
        style={{
          padding: collapsed ? "18px 14px" : "18px 18px",
          borderBottom: `1px solid ${COLORS.bg.border}`,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 10,
        }}
      >
        <button
          type="button"
          onClick={() => onSelectPage("dashboard")}
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            background: "transparent",
            border: "none",
            padding: 0,
            cursor: "pointer",
            color: COLORS.text.primary,
          }}
        >
          <div
            style={{
              width: 34,
              height: 34,
              borderRadius: 10,
              background: `linear-gradient(135deg, ${COLORS.primary}, ${COLORS.secondary})`,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 16,
              color: COLORS.onPrimary,
              fontWeight: 800,
              flexShrink: 0,
            }}
          >
            ⚡
          </div>
          {!collapsed && (
            <span
              style={{
                fontWeight: 800,
                fontSize: 15,
                color: COLORS.text.primary,
                whiteSpace: "nowrap",
                letterSpacing: "-0.02em",
              }}
            >
              SmartXSense
            </span>
          )}
        </button>

        {mobileOpen && (
          <button
            type="button"
            className="sx-btn sx-btn-sm sx-mobile-menu-btn"
            aria-label="Close navigation menu"
            onClick={() => setMobileOpen(false)}
          >
            ✕
          </button>
        )}
      </div>

      <nav style={{ flex: 1, padding: "12px 8px" }}>
        {NAV_ITEMS.map((item) => {
          const isCurrent = active === item.id;
          return (
            <button
              key={item.id}
              type="button"
              data-nav-id={item.id}
              aria-current={isCurrent ? "page" : undefined}
              onClick={() => {
                onSelectPage(item.id);
                setMobileOpen(false);
              }}
              title={collapsed ? item.label : undefined}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 12,
                padding: "10px 12px",
                borderRadius: 10,
                border: "none",
                cursor: "pointer",
                marginBottom: 3,
                background: isCurrent
                  ? `linear-gradient(135deg, ${alpha(COLORS.primary, "24")}, ${alpha(COLORS.secondary, "1C")})`
                  : "transparent",
                color: isCurrent ? COLORS.primary : COLORS.text.secondary,
                fontWeight: isCurrent ? 700 : 500,
                fontSize: 13.5,
                borderLeft: isCurrent ? `3px solid ${COLORS.primary}` : "3px solid transparent",
                textAlign: "left",
                whiteSpace: "nowrap",
              }}
            >
              <span style={{ fontSize: 16, width: 20, textAlign: "center", flexShrink: 0 }} aria-hidden="true">
                {item.icon}
              </span>
              {!collapsed && <span>{item.label}</span>}
            </button>
          );
        })}
      </nav>

      <button
        type="button"
        className="sx-btn sx-btn-sm"
        aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
        onClick={() => setCollapsed(!collapsed)}
        style={{ margin: 10, justifyContent: "center" }}
      >
        {collapsed ? "→" : "← Collapse"}
      </button>
    </aside>
  </>
);

const TopBar = ({
  onSelectPage,
  onSelectRun,
  onSelectModel,
  showActivity,
  setShowActivity,
  theme,
  onToggleTheme,
  onOpenMobileMenu,
  healthState,
  liveModels,
  recentRuns,
}) => {
  const [search, setSearch] = useState("");
  const [searchFocused, setSearchFocused] = useState(false);
  const searchWrapRef = useRef(null);

  useEffect(() => {
    const handleOutside = (e) => {
      if (searchWrapRef.current && !searchWrapRef.current.contains(e.target)) {
        setSearchFocused(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, []);

  const searchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    const results = [];

    for (const item of NAV_ITEMS) {
      if (item.label.toLowerCase().includes(q) || item.keywords.includes(q)) {
        results.push({
          key: `nav-${item.id}`,
          kind: "Page",
          title: item.label,
          sub: `Navigate to ${item.label}`,
          color: COLORS.primary,
          action: () => onSelectPage(item.id),
        });
      }
    }

    for (const m of liveModels) {
      const label = `${m.name || ""} ${m.key || ""} ${m.model_type || ""}`.toLowerCase();
      if (label.includes(q)) {
        results.push({
          key: `model-${m.key}`,
          kind: "Model",
          title: m.name || m.key,
          sub: `Forecast with ${m.name || m.key}`,
          color: modelColor(m.key),
          action: () => onSelectModel(m.key, m.domains?.[0] || "retail"),
        });
      }
    }

    for (const run of recentRuns) {
      const text = `${run.domain || ""} ${run.model || ""} ${run.run_id || ""}`.toLowerCase();
      if (text.includes(q)) {
        results.push({
          key: `run-${run.run_id}`,
          kind: "Run",
          title: `${String(run.model || "").replace(/_/g, " ")} (${run.domain})`,
          sub: `Open report ${run.run_id}`,
          color: modelColor(run.model),
          action: () => onSelectRun(run.run_id),
        });
      }
    }

    return results.slice(0, 8);
  }, [search, liveModels, recentRuns, onSelectPage, onSelectModel, onSelectRun]);

  const isHealthy = healthState?.overall === "ok" || healthState?.backend === "ok" || healthState?.status === "ok";

  return (
    <header className="sx-topbar">
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <button
          type="button"
          className="sx-btn sx-btn-sm sx-mobile-menu-btn"
          aria-label="Open navigation menu"
          onClick={onOpenMobileMenu}
        >
          ☰ Menu
        </button>
      </div>

      <div ref={searchWrapRef} className="sx-topbar-search" style={{ flex: 1, maxWidth: 420, position: "relative" }}>
        <span
          aria-hidden="true"
          style={{ position: "absolute", left: 11, top: "50%", transform: "translateY(-50%)", color: COLORS.text.muted, fontSize: 13 }}
        >
          ⌕
        </span>
        <input
          type="search"
          aria-label="Quick search pages, models, or runs"
          value={search}
          onFocus={() => setSearchFocused(true)}
          onChange={(e) => {
            setSearch(e.target.value);
            setSearchFocused(true);
          }}
          placeholder="Jump to page, model, or run…"
          style={{
            width: "100%",
            background: COLORS.bg.dark,
            border: `1px solid ${COLORS.bg.controlBorder}`,
            borderRadius: 10,
            padding: "8px 32px 8px 32px",
            color: COLORS.text.primary,
            fontSize: 13,
          }}
        />
        {search && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => setSearch("")}
            style={{
              position: "absolute",
              right: 8,
              top: "50%",
              transform: "translateY(-50%)",
              background: "transparent",
              border: "none",
              color: COLORS.text.muted,
              cursor: "pointer",
              fontSize: 15,
            }}
          >
            ×
          </button>
        )}

        {searchFocused && search.trim().length > 0 && (
          <div
            role="listbox"
            aria-label="Search results"
            className="sx-card"
            style={{
              position: "absolute",
              top: "calc(100% + 6px)",
              left: 0,
              right: 0,
              zIndex: 60,
              padding: 6,
              maxHeight: 320,
              overflowY: "auto",
              boxShadow: "var(--shadow-elev)",
            }}
          >
            {searchResults.length === 0 ? (
              <div style={{ padding: "10px 12px", fontSize: 12, color: COLORS.text.muted }}>
                No matching pages, models, or runs for "{search}".
              </div>
            ) : (
              searchResults.map((item) => (
                <button
                  key={item.key}
                  type="button"
                  role="option"
                  aria-selected="false"
                  onClick={() => {
                    item.action();
                    setSearch("");
                    setSearchFocused(false);
                  }}
                  style={{
                    width: "100%",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 10,
                    padding: "8px 10px",
                    borderRadius: 8,
                    border: "none",
                    background: "transparent",
                    cursor: "pointer",
                    textAlign: "left",
                    color: COLORS.text.primary,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, textTransform: "capitalize" }}>{item.title}</div>
                    <div style={{ fontSize: 11, color: COLORS.text.muted }}>{item.sub}</div>
                  </div>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      color: item.color,
                      border: `1px solid ${alpha(item.color, "44")}`,
                      background: alpha(item.color, "18"),
                      borderRadius: 6,
                      padding: "2px 7px",
                      flexShrink: 0,
                    }}
                  >
                    {item.kind}
                  </span>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <button
          type="button"
          className="sx-btn sx-btn-sm"
          onClick={() => onSelectPage("settings")}
          title="View system health and capabilities"
        >
          <span
            aria-hidden="true"
            style={{
              width: 8,
              height: 8,
              borderRadius: "50%",
              background: healthState ? (isHealthy ? COLORS.success : COLORS.warning) : COLORS.text.muted,
            }}
          />
          <span>{healthState ? (isHealthy ? "API Online" : "API Check") : "Connecting"}</span>
        </button>

        <GlowBadge color={COLORS.success}>Open Local</GlowBadge>

        <button
          type="button"
          className="sx-btn sx-btn-sm"
          onClick={onToggleTheme}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          aria-pressed={theme === "light"}
          title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
        >
          <span aria-hidden="true">{theme === "dark" ? "☀️" : "🌙"}</span>
          <span>{theme === "dark" ? "Light" : "Dark"}</span>
        </button>

        <button
          type="button"
          className="sx-btn sx-btn-sm"
          aria-label="Toggle recent activity panel"
          aria-expanded={showActivity}
          onClick={() => setShowActivity(!showActivity)}
        >
          <span>Activity</span>
          <span
            style={{
              fontSize: 11,
              fontFamily: "var(--font-mono)",
              padding: "1px 6px",
              borderRadius: 999,
              background: alpha(COLORS.primary, "22"),
              color: COLORS.primary,
            }}
          >
            {recentRuns.length}
          </span>
        </button>
      </div>
    </header>
  );
};

const ActivityPanel = ({ runs, healthState, loading, onRefresh, onClose, onSelectRun }) => (
  <div
    role="dialog"
    aria-label="Live Activity and System Health"
    className="sx-card"
    style={{
      position: "fixed",
      top: 66,
      right: 16,
      width: "min(370px, calc(100vw - 24px))",
      zIndex: 70,
      boxShadow: "var(--shadow-elev)",
      overflow: "hidden",
    }}
  >
    <div
      style={{
        padding: "12px 16px",
        borderBottom: `1px solid ${COLORS.bg.border}`,
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 8,
      }}
    >
      <span style={{ fontWeight: 700, color: COLORS.text.primary, fontSize: 14 }}>
        Live Activity &amp; Health
      </span>
      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
        <button type="button" className="sx-btn sx-btn-sm" onClick={onRefresh} disabled={loading}>
          {loading ? <Spinner size={12} /> : "Refresh"}
        </button>
        <button
          type="button"
          aria-label="Close activity panel"
          onClick={onClose}
          style={{
            background: "transparent",
            border: "none",
            color: COLORS.text.muted,
            cursor: "pointer",
            fontSize: 18,
            padding: "2px 6px",
          }}
        >
          ×
        </button>
      </div>
    </div>

    <div style={{ padding: "10px 16px", borderBottom: `1px solid ${COLORS.bg.border}`, fontSize: 12, color: COLORS.text.secondary, display: "flex", justifyContent: "space-between", alignItems: "center" }}>
      <span>Backend API: <strong style={{ color: COLORS.success }}>{healthState?.overall || healthState?.backend || healthState?.status || "checking…"}</strong></span>
    </div>

    <div style={{ maxHeight: 310, overflowY: "auto" }}>
      {runs.length === 0 ? (
        <div style={{ padding: 16 }}>
          <EmptyState
            compact
            icon="↗"
            title="No recent forecast runs"
            description="Run a forecast to populate live run notifications."
          />
        </div>
      ) : (
        runs.map((run) => {
          const color = modelColor(run.model);
          return (
            <button
              key={run.run_id}
              type="button"
              onClick={() => {
                onClose();
                onSelectRun(run.run_id);
              }}
              style={{
                width: "100%",
                padding: "11px 16px",
                border: "none",
                borderBottom: `1px solid ${COLORS.bg.border}`,
                background: "transparent",
                cursor: "pointer",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 10,
                textAlign: "left",
                color: COLORS.text.primary,
              }}
            >
              <div>
                <div style={{ fontSize: 13, fontWeight: 600, textTransform: "capitalize" }}>
                  <span style={{ display: "inline-block", width: 8, height: 8, borderRadius: "50%", background: color, marginRight: 7 }} />
                  {String(run.model || "").replace(/_/g, " ")} · {run.domain}
                </div>
                <div style={{ fontSize: 11, color: COLORS.text.muted, marginTop: 2 }}>
                  {run.forecast_type === "future" ? `Future (h=${run.horizon ?? "—"})` : "Held-out evaluation"}
                  {run.timestamp ? ` · ${new Date(run.timestamp).toLocaleTimeString()}` : ""}
                </div>
              </div>
              <span style={{ fontSize: 11, color: COLORS.primary, fontWeight: 700 }}>Open →</span>
            </button>
          );
        })
      )}
    </div>
  </div>
);

const HomePage = ({ setActive }) => {
  const features = [
    { icon: "◈", title: "Hybrid AI Models", desc: "Tree ensembles, deep sequence models, and statistical baselines validated consistently." },
    { icon: "◎", title: "Explainable AI", desc: "TreeSHAP and LIME attributions reveal which demand drivers mattered most." },
    { icon: "↗", title: "End-to-End Pipeline", desc: "Upload CSV/Excel data, validate schema, engineer features, and forecast locally." },
    { icon: "▤", title: "Audit-Ready Reports", desc: "Inspect held-out evaluations, benchmarks, and export clean PDF, CSV, and JSON." },
  ];

  return (
    <div style={{ fontFamily: "var(--font-sans)" }}>
      <div
        className="sx-card"
        style={{
          padding: "clamp(28px, 5vw, 56px) clamp(18px, 4vw, 40px)",
          textAlign: "center",
          position: "relative",
          overflow: "hidden",
          marginBottom: 20,
        }}
      >
        <div
          style={{
            position: "absolute",
            inset: 0,
            zIndex: 0,
            background: `radial-gradient(ellipse 65% 55% at 50% 30%, ${alpha(COLORS.primary, "1A")}, transparent)`,
          }}
        />
        <div style={{ position: "relative", zIndex: 1, maxWidth: 740, margin: "0 auto" }}>
          <GlowBadge>Explainable Demand Intelligence</GlowBadge>
          <h1
            style={{
              fontSize: "clamp(30px, 5vw, 52px)",
              fontWeight: 900,
              margin: "18px 0 14px",
              color: COLORS.text.primary,
              lineHeight: 1.1,
              letterSpacing: "-0.03em",
            }}
          >
            <span style={{ color: COLORS.primary }}>SmartX</span>
            <span style={{ color: COLORS.secondary }}>Sense</span>
          </h1>
          <p style={{ fontSize: "clamp(16px, 2.2vw, 20px)", color: COLORS.text.secondary, maxWidth: 560, margin: "0 auto 12px", lineHeight: 1.55 }}>
            Explainable Hybrid Demand Forecasting for Retail &amp; Electricity Systems
          </p>
          <p style={{ fontSize: 14, color: COLORS.text.muted, maxWidth: 520, margin: "0 auto 28px", lineHeight: 1.65 }}>
            Upload time-series datasets, validate quality checks, benchmark models by validation RMSE, and explain every forecast locally with zero barriers.
          </p>
          <div style={{ display: "flex", gap: 12, justifyContent: "center", flexWrap: "wrap" }}>
            <button type="button" className="sx-btn sx-btn-primary" onClick={() => setActive("dashboard")}>
              Open Dashboard →
            </button>
            <button type="button" className="sx-btn" onClick={() => setActive("domains")}>
              Open Domains
            </button>
            <button type="button" className="sx-btn" onClick={() => setActive("xai")}>
              Explore Explainability
            </button>
          </div>
        </div>
      </div>

      <div className="sx-kpi-grid" style={{ marginBottom: 20 }}>
        {[
          { label: "Domains", val: "Retail + Electricity" },
          { label: "Core Models", val: "RF · XGB · ARIMA · Hybrid" },
          { label: "Explainability", val: "TreeSHAP + LIME" },
          { label: "Workflow", val: "Upload → Forecast → Export" },
        ].map((item) => (
          <div key={item.label} className="sx-card" style={{ padding: "16px 18px" }}>
            <div style={{ fontSize: 11, color: COLORS.text.muted, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              {item.label}
            </div>
            <div style={{ fontSize: 15, fontWeight: 800, color: COLORS.primary, fontFamily: "var(--font-mono)", marginTop: 6 }}>
              {item.val}
            </div>
          </div>
        ))}
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 14 }}>
        {features.map((f) => (
          <div key={f.title} className="sx-card sx-card-interactive" style={{ padding: 20 }}>
            <div style={{ fontSize: 24, color: COLORS.primary, marginBottom: 10 }} aria-hidden="true">{f.icon}</div>
            <h3 style={{ fontSize: 15, fontWeight: 700, color: COLORS.text.primary, margin: "0 0 6px" }}>{f.title}</h3>
            <p style={{ fontSize: 13, color: COLORS.text.secondary, margin: 0, lineHeight: 1.55 }}>{f.desc}</p>
          </div>
        ))}
      </div>
    </div>
  );
};

function readInitialUrlParams() {
  if (typeof window === "undefined") {
    return { page: "dashboard", domain: "retail", explicitDomain: false, redirectedFromLegacy: false, model: "auto_select", report: null };
  }
  return resolveInitialNavigation({
    search: window.location.search,
    pathname: window.location.pathname,
    savedDomain: loadSavedDomain(),
  });
}

function AppShell() {
  const { theme, toggleTheme } = useTheme();
  const { showToast } = useToast();
  const initialUrl = useMemo(() => readInitialUrlParams(), []);
  const [active, setActive] = useState(initialUrl.page);
  const [domainsTab, setDomainsTab] = useState(() => {
    if (initialUrl.page === "domains" && initialUrl.explicitDomain) {
      return saveDomain(initialUrl.domain);
    }
    return loadSavedDomain();
  });
  const [domainStates, setDomainStates] = useState(() => ({
    retail: { model: initialUrl.domain === "retail" ? initialUrl.model : "auto_select", nonce: 0 },
    electricity: { model: initialUrl.domain === "electricity" ? initialUrl.model : "auto_select", nonce: 0 },
  }));
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [showActivity, setShowActivity] = useState(false);
  const [healthState, setHealthState] = useState(null);
  const [recentRuns, setRecentRuns] = useState([]);
  const [liveModels, setLiveModels] = useState([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [forecastTarget, setForecastTarget] = useState({
    domain: initialUrl.domain,
    model: initialUrl.model,
    nonce: 0,
  });
  const [xaiTarget, setXaiTarget] = useState({
    domain: null,
    datasetId: null,
    model: null,
    nonce: 0,
  });
  const [selectedReportRunId, setSelectedReportRunId] = useState(initialUrl.report);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    params.set("page", active);
    if (active === "domains") {
      params.set("domain", domainsTab);
      params.delete("model");
    } else if (active === "forecast") {
      params.set("domain", forecastTarget.domain);
      if (forecastTarget.model && forecastTarget.model !== "auto_select") {
        params.set("model", forecastTarget.model);
      } else {
        params.delete("model");
      }
    } else {
      params.delete("domain");
      params.delete("model");
    }
    if (active === "reports" && selectedReportRunId) {
      params.set("report", selectedReportRunId);
    } else if (active !== "reports") {
      params.delete("report");
    }
    const query = params.toString();
    const rawPath = window.location.pathname || "/";
    const lowerPath = rawPath.replace(/\/+$/, "").toLowerCase();
    const basePath = ["/retail", "/electricity", "/domains"].includes(lowerPath) ? "/" : rawPath;
    const nextUrl = `${basePath}${query ? `?${query}` : ""}`;
    window.history.replaceState(null, "", nextUrl);
  }, [active, domainsTab, forecastTarget.domain, forecastTarget.model, selectedReportRunId]);

  const loadShellTelemetry = useCallback(async ({ announce = false } = {}) => {
    setActivityLoading(true);
    try {
      const [healthRes, dashRes, modelsRes] = await Promise.allSettled([
        fetchHealthStatus(),
        fetchDashboardSummary({ recentLimit: 6 }),
        fetchModelsCatalog(),
      ]);
      if (healthRes.status === "fulfilled") setHealthState(healthRes.value);
      if (dashRes.status === "fulfilled") setRecentRuns(dashRes.value?.recent_runs || []);
      if (modelsRes.status === "fulfilled") setLiveModels(modelsRes.value?.models || []);
      if (announce) showToast({ type: "success", message: "Refreshed live system status and activity." });
    } finally {
      setActivityLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    loadShellTelemetry();
  }, [loadShellTelemetry]);

  const handleSelectDomainTab = useCallback((nextDomain) => {
    const saved = saveDomain(nextDomain);
    setDomainsTab(saved);
  }, []);

  const handleSelectPage = useCallback((pageId, explicitDomain) => {
    if (pageId === "retail" || pageId === "electricity") {
      const saved = saveDomain(pageId);
      setDomainsTab(saved);
      setDomainStates((prev) => ({
        ...prev,
        [saved]: { model: "auto_select", nonce: (prev[saved]?.nonce || 0) + 1 },
      }));
      setActive("domains");
      return;
    }
    if (pageId === "domains") {
      if (explicitDomain === "retail" || explicitDomain === "electricity") {
        const saved = saveDomain(explicitDomain);
        setDomainsTab(saved);
      } else {
        setDomainsTab((curr) => loadSavedDomain() || curr);
      }
      setActive("domains");
      return;
    }
    setActive(pageId);
  }, []);

  const handleOpenForecastWithModel = useCallback((modelKey, domainName = "retail") => {
    setForecastTarget((prev) => ({
      domain: domainName,
      model: modelKey || "auto_select",
      nonce: prev.nonce + 1,
    }));
    setActive("forecast");
  }, []);

  const handleOpenReport = useCallback((runId) => {
    setSelectedReportRunId(runId || null);
    setActive("reports");
  }, []);

  const handleOpenExplainability = useCallback((runOrTarget = {}) => {
    setXaiTarget((prev) => ({
      domain: runOrTarget?.domain || null,
      datasetId: runOrTarget?.datasetId || runOrTarget?.dataset_id || runOrTarget?.features_id || null,
      model: runOrTarget?.model || null,
      nonce: prev.nonce + 1,
    }));
    setActive("xai");
  }, []);

  const renderPage = () => {
    switch (active) {
      case "home":
        return <HomePage setActive={handleSelectPage} />;
      case "dashboard":
        return (
          <OverviewDashboard
            onNavigate={handleSelectPage}
            onOpenReport={handleOpenReport}
            onExplainRun={handleOpenExplainability}
            onRunHistoryUpdated={loadShellTelemetry}
          />
        );
      case "domains":
        return (
          <DomainsPage
            activeDomain={domainsTab}
            onSelectDomain={handleSelectDomainTab}
            domainStates={domainStates}
            onNavigateXai={() => handleSelectPage("xai")}
          />
        );
      case "forecast":
        return (
          <ForecastDashboard
            initialDomain={forecastTarget.domain}
            initialModel={forecastTarget.model}
            navigationNonce={forecastTarget.nonce}
            onNavigateXai={() => handleSelectPage("xai")}
          />
        );
      case "xai":
        return (
          <ExplainabilityPage
            initialDomain={xaiTarget.domain}
            initialDatasetId={xaiTarget.datasetId}
            initialModel={xaiTarget.model}
            navigationNonce={xaiTarget.nonce}
          />
        );
      case "models":
        return <ModelsCatalogPage onForecastModel={handleOpenForecastWithModel} />;
      case "reports":
        return <ReportsPage initialRunId={selectedReportRunId} />;
      case "settings":
        return <SystemSettingsPage />;
      default:
        return <OverviewDashboard onNavigate={handleSelectPage} onOpenReport={handleOpenReport} />;
    }
  };

  return (
    <div className="sx-app-shell">
      <Sidebar
        active={active}
        onSelectPage={handleSelectPage}
        collapsed={collapsed}
        setCollapsed={setCollapsed}
        mobileOpen={mobileOpen}
        setMobileOpen={setMobileOpen}
      />

      <div className={`sx-main-area ${collapsed ? "is-collapsed" : ""}`}>
        <TopBar
          onSelectPage={handleSelectPage}
          onSelectRun={handleOpenReport}
          onSelectModel={handleOpenForecastWithModel}
          showActivity={showActivity}
          setShowActivity={setShowActivity}
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenMobileMenu={() => setMobileOpen(true)}
          healthState={healthState}
          liveModels={liveModels}
          recentRuns={recentRuns}
        />

        {showActivity && (
          <ActivityPanel
            runs={recentRuns}
            healthState={healthState}
            loading={activityLoading}
            onRefresh={() => loadShellTelemetry({ announce: true })}
            onClose={() => setShowActivity(false)}
            onSelectRun={handleOpenReport}
          />
        )}

        <main className="sx-content">{renderPage()}</main>
      </div>

      <AskSmartXSenseChat
        activePage={active}
        domain={active === "domains" ? domainsTab : forecastTarget.domain}
        recentRuns={recentRuns}
        onOpenSettings={() => handleSelectPage("settings")}
      />
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppShell />
    </ToastProvider>
  );
}
