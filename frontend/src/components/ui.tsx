import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { IconArrowDown, IconArrowUp, IconWarn, IconX } from "./Icons";
import { STATUS_LABEL } from "../lib/format";

/* ---------------- toasts ---------------- */
type Toast = { id: number; message: string; kind: "info" | "good" | "error" };
const ToastCtx = createContext<(message: string, kind?: Toast["kind"]) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((message: string, kind: Toast["kind"] = "info") => {
    const id = Date.now() + Math.random();
    setToasts((current) => [...current, { id, message, kind }]);
    setTimeout(() => setToasts((current) => current.filter((t) => t.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toast-host">
        {toasts.map((t) => (
          <div key={t.id} className={`toast toast--${t.kind}`}>{t.message}</div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

/* ---------------- data fetching ---------------- */
export function useAsync<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    loader()
      .then((result) => { if (live) setData(result); })
      .catch((err) => { if (live) setError(err.message || String(err)); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, nonce]);

  return { data, error, loading, reload: () => setNonce((n) => n + 1), setData };
}

export const Loading = ({ label = "Loading…" }: { label?: string }) => (
  <div className="loading"><div className="spinner" />{label}</div>
);

export const ErrorBox = ({ message }: { message: string }) => (
  <div className="alert alert--error"><IconWarn /><div>{message}</div></div>
);

export function Empty({ icon = "📄", title, hint, action }:
  { icon?: string; title: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="empty">
      <div className="empty__icon">{icon}</div>
      <div className="empty__title">{title}</div>
      {hint && <div style={{ marginBottom: 14 }}>{hint}</div>}
      {action}
    </div>
  );
}

/* ---------------- primitives ---------------- */
export const StatusBadge = ({ status }: { status: string }) => (
  <span className={`badge badge--${status}`}>
    <span className="badge__dot" />{STATUS_LABEL[status] || status}
  </span>
);

export function Delta({ pct, invert = false }: { pct: number | null | undefined; invert?: boolean }) {
  if (pct === null || pct === undefined) return <span className="delta delta--flat">—</span>;
  const rounded = Math.round(pct * 10) / 10;
  if (rounded === 0) return <span className="delta delta--flat">0 %</span>;
  const positive = rounded > 0;
  const good = invert ? !positive : positive;
  return (
    <span className={`delta delta--${good ? "up" : "down"}`}>
      {positive ? <IconArrowUp width={12} height={12} /> : <IconArrowDown width={12} height={12} />}
      {Math.abs(rounded).toLocaleString("cs-CZ")} %
    </span>
  );
}

export function Stat({ label, value, unit, foot, accent }:
  { label: string; value: React.ReactNode; unit?: string; foot?: React.ReactNode; accent?: string }) {
  return (
    <div className="stat">
      <div className="stat__label">
        {accent && <span className="chart-legend__swatch" style={{ background: accent }} />}
        {label}
      </div>
      <div className="stat__value num">{value}{unit && <small>{unit}</small>}</div>
      {foot && <div className="stat__foot">{foot}</div>}
    </div>
  );
}

export function Modal({ title, children, onClose, footer, wide }:
  { title: string; children: React.ReactNode; onClose: () => void;
    footer?: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal" style={wide ? { width: "min(940px, 100%)" } : undefined}>
        <div className="modal__head">
          <h2>{title}</h2>
          <button className="btn btn--ghost btn--icon" onClick={onClose} aria-label="Close"><IconX /></button>
        </div>
        <div className="modal__body">{children}</div>
        {footer && <div className="modal__foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Field({ label, hint, children, className = "" }:
  { label: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={`field ${className}`}>
      <label>{label}</label>
      {children}
      {hint && <div className="field__hint">{hint}</div>}
    </div>
  );
}

export function Confirm({ title, message, confirmLabel = "Delete", onConfirm, onClose, danger = true }:
  { title: string; message: string; confirmLabel?: string;
    onConfirm: () => void; onClose: () => void; danger?: boolean }) {
  return (
    <Modal title={title} onClose={onClose}
      footer={<>
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className={`btn ${danger ? "btn--danger" : "btn--primary"}`}
          onClick={() => { onConfirm(); onClose(); }}>{confirmLabel}</button>
      </>}>
      <p style={{ margin: 0, color: "var(--text-2)" }}>{message}</p>
    </Modal>
  );
}

/* ---------------- theme ---------------- */
export function useTheme() {
  const [theme, setTheme] = useState<string>(() => localStorage.getItem("fl-theme") || "system");
  useEffect(() => {
    const root = document.documentElement;
    if (theme === "system") root.removeAttribute("data-theme");
    else root.setAttribute("data-theme", theme);
    localStorage.setItem("fl-theme", theme);
  }, [theme]);
  const isDark = useMemo(() => {
    if (theme === "dark") return true;
    if (theme === "light") return false;
    return window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  }, [theme]);
  return { theme, setTheme, isDark };
}
