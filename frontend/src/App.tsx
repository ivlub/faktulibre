import type { ReactNode } from "react";
import { useState } from "react";
import { NavLink, Navigate, Route, Routes } from "react-router-dom";
import {
  IconChart, IconDashboard, IconImport, IconInvoice, IconMenu, IconMoon,
  IconSettings, IconSun, IconUsers,
} from "./components/Icons";
import { useTheme } from "./components/ui";
import Dashboard from "./pages/Dashboard";
import Invoices from "./pages/Invoices";
import InvoiceEditor from "./pages/InvoiceEditor";
import InvoiceDetail from "./pages/InvoiceDetail";
import Contacts from "./pages/Contacts";
import Reports from "./pages/Reports";
import ImportPage from "./pages/ImportPage";
import SettingsPage from "./pages/SettingsPage";

const NAV = [
  { to: "/", label: "Dashboard", icon: IconDashboard, end: true },
  { to: "/invoices", label: "Invoices", icon: IconInvoice },
  { to: "/contacts", label: "Contacts", icon: IconUsers },
  { to: "/reports", label: "Reports", icon: IconChart },
];
const NAV_DATA = [
  { to: "/import", label: "Import PDFs", icon: IconImport },
  { to: "/settings", label: "Settings", icon: IconSettings },
];

export default function App() {
  const [menuOpen, setMenuOpen] = useState(false);
  const { theme, setTheme, isDark } = useTheme();

  const link = ({ isActive }: { isActive: boolean }) => `nav-link${isActive ? " active" : ""}`;

  return (
    <div className="app">
      <aside className={`sidebar${menuOpen ? " open" : ""}`} onClick={() => setMenuOpen(false)}>
        <div className="brand">
          <div className="brand__mark">FL</div>
          <div>
            <div className="brand__name">FaktuLibre</div>
            <div className="brand__sub">Invoicing, self-hosted</div>
          </div>
        </div>

        {NAV.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end} className={link}>
            <item.icon /> {item.label}
          </NavLink>
        ))}

        <div className="nav-group">Data</div>
        {NAV_DATA.map((item) => (
          <NavLink key={item.to} to={item.to} className={link}>
            <item.icon /> {item.label}
          </NavLink>
        ))}

        <div className="nav-spacer" />
        <button
          className="nav-link"
          style={{ background: "none", border: 0, cursor: "pointer", textAlign: "left", width: "100%" }}
          onClick={(e) => { e.stopPropagation(); setTheme(isDark ? "light" : "dark"); }}
        >
          {isDark ? <IconSun /> : <IconMoon />} {isDark ? "Light mode" : "Dark mode"}
          {theme === "system" && <span className="muted" style={{ fontSize: 11 }}>(auto)</span>}
        </button>
      </aside>

      <div className="main">
        <button className="btn btn--ghost btn--icon menu-toggle"
          style={{ position: "fixed", top: 12, left: 12, zIndex: 40 }}
          onClick={() => setMenuOpen((v) => !v)} aria-label="Menu">
          <IconMenu />
        </button>

        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/invoices" element={<Invoices />} />
          <Route path="/invoices/new" element={<InvoiceEditor />} />
          <Route path="/invoices/:id" element={<InvoiceDetail />} />
          <Route path="/invoices/:id/edit" element={<InvoiceEditor />} />
          <Route path="/contacts" element={<Contacts />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/import" element={<ImportPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </div>
  );
}

export function Page({ title, subtitle, actions, children, narrow }: {
  title: string; subtitle?: string; actions?: ReactNode;
  children: ReactNode; narrow?: boolean;
}) {
  return (
    <>
      <header className="topbar">
        <div className="topbar__title">
          <h1>{title}</h1>
          {subtitle && <div className="topbar__sub">{subtitle}</div>}
        </div>
        {actions}
      </header>
      <div className={`content${narrow ? " content--narrow" : ""}`}>{children}</div>
    </>
  );
}
