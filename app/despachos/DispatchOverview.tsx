"use client";

import { useRef, type ReactNode } from "react";
import { BarChart3, CalendarDays, CheckCircle2, CirclePause, ClipboardList, Clock3, FileCheck2, MapPin, Truck, X } from "lucide-react";
import { departmentFor, type Dispatch } from "../../lib/dispatch";

const stateCards = [
  { status: "Programado", label: "Programados", color: "blue", icon: CalendarDays },
  { status: "Despachado", label: "Despachados", color: "green", icon: CheckCircle2 },
  { status: "Stand by", label: "En espera", color: "amber", icon: CirclePause },
] as const;
const dateFormat = new Intl.DateTimeFormat("es-PE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });

function Metric({ icon, value, label, color }: { icon: ReactNode; value: number; label: string; color: string }) {
  return <><span className="dispatch-metric-icon" data-color={color}>{icon}</span>
    <span className="dispatch-metric-content"><strong>{value}</strong><span>{label}</span></span></>;
}

function ReportTable({ title, rows }: { title: string; rows: Dispatch[] }) {
  return <section className="dispatch-report-group">
    <h3>{title} <span>{rows.length}</span></h3>
    <div className="dispatch-report-table" tabIndex={0} aria-label={title}>
      <table><thead><tr><th scope="col">Site / departamento</th><th scope="col">Fecha</th><th scope="col">GR</th><th scope="col">Voucher</th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.id}>
          <th scope="row">{row.site}<small>{departmentFor(row) || "Sin departamento"}</small></th>
          <td>{dateFormat.format(new Date(row.day))}</td>
          <td><span className="dispatch-report-chip" data-present={!!row.guideName}>{row.guideName ? "Cargada" : "Pendiente"}</span></td>
          <td>{row.route === "Provincia"
            ? <span className="dispatch-report-chip" data-present={!!row.voucherName}>{row.voucherName ? "Cargado" : "Pendiente"}</span>
            : "—"}</td>
        </tr>)}</tbody></table>
      {!rows.length && <p>Sin solicitudes en este grupo.</p>}
    </div>
  </section>;
}

export default function DispatchOverview({ rows, range, statusFilter, onStatus, routeFilter, onRoute }: {
  rows: Dispatch[]; range: string; statusFilter: string; onStatus: (status: string) => void;
  routeFilter: string; onRoute: (route: string) => void;
}) {
  const report = useRef<HTMLDialogElement>(null);
  const finished = rows.filter(row => row.status === "Despachado");
  const pending = rows.filter(row => row.status !== "Despachado");
  const provincial = rows.filter(row => row.route === "Provincia");
  const departments = new Map<string, number>();
  for (const row of rows) {
    const department = departmentFor(row) || "Sin departamento";
    departments.set(department, (departments.get(department) ?? 0) + 1);
  }
  const ordered = [...departments].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es-PE"));
  const percent = (count: number) => rows.length ? Math.round(count * 100 / rows.length) : 0;
  const completed = percent(finished.length);
  const routes = ["Local", "Provincia", "Sin clasificar"].map(route => ({
    route, count: rows.filter(row => (row.route ?? "Sin clasificar") === route).length,
  }));

  return <>
    <div className="dispatch-summary" aria-label="Indicadores del periodo">
      <div className="dispatch-metric"><Metric icon={<ClipboardList size={23} aria-hidden />} value={rows.length} label="Solicitudes" color="blue" /></div>
      {stateCards.map(({ status, icon: Icon, label, color }) => <button className="dispatch-metric" key={status} type="button"
        data-status={status} aria-pressed={statusFilter === status} onClick={() => onStatus(statusFilter === status ? "" : status)}>
        <Metric icon={<Icon size={23} aria-hidden />} value={rows.filter(row => row.status === status).length} label={label} color={color} />
      </button>)}
      <button className="dispatch-metric" type="button" aria-pressed={routeFilter === "Provincia"} onClick={() => onRoute(routeFilter === "Provincia" ? "" : "Provincia")}>
        <Metric icon={<Truck size={23} aria-hidden />} value={provincial.length} label="Envíos a provincia" color="violet" />
      </button>
    </div>

    <div className="dispatch-overview" aria-label="Seguimiento de despachos">
      <section className="dispatch-panel dispatch-overview-panel">
        <div className="dispatch-overview-head"><h2>Progreso general</h2>
          <button type="button" aria-haspopup="dialog" className="dispatch-report-button" onClick={() => report.current?.showModal()}>
            <BarChart3 size={16} aria-hidden /> Dashboard resumen
          </button>
        </div>
        <div className="dispatch-ring" style={{ background: `conic-gradient(var(--dispatch-green) ${completed}%, var(--dispatch-track) 0)` }}>
          <div><strong>{completed}%</strong><span>Despachado</span></div>
        </div>
        <dl className="dispatch-state-legend">{stateCards.map(({ status, label }) => <div key={status} data-status={status}>
          <dt>{label}</dt><dd>{rows.filter(row => row.status === status).length}</dd>
        </div>)}</dl>
      </section>
      <section className="dispatch-panel dispatch-overview-panel">
        <div className="dispatch-overview-head"><h2>Distribución por departamento</h2></div>
        <div className="dispatch-bars dispatch-bars-scroll">
          {ordered.map(([department, count]) => <div className="dispatch-bar" key={department}>
            <span>{department}</span><span>{count} ({percent(count)}%)</span>
            <progress value={count} max={rows.length || 1} aria-label={department} />
          </div>)}
          {!ordered.length && <p>Sin solicitudes en el periodo.</p>}
        </div>
      </section>
      <section className="dispatch-panel dispatch-overview-panel">
        <div className="dispatch-overview-head"><h2>Modalidad de envío</h2></div>
        <div className="dispatch-bars">{routes.map(({ route, count }) => <div className="dispatch-bar" key={route}>
          <span>{route}</span><span>{percent(count)}%</span>
          <progress value={count} max={rows.length || 1} aria-label={route} />
        </div>)}</div>
      </section>
    </div>

    <dialog ref={report} className="dispatch-report dispatch-panel" aria-labelledby="dispatch-report-title">
      <header><div><h2 id="dispatch-report-title"><BarChart3 size={22} aria-hidden /> Resumen de despachos</h2><p>{range}</p></div>
        <button type="button" className="dispatch-icon" aria-label="Cerrar resumen" onClick={() => report.current?.close()}><X size={20} aria-hidden /></button>
      </header>
      <div className="dispatch-report-body">
        <div className="dispatch-report-metrics">
          <div className="dispatch-metric"><Metric icon={<Clock3 size={20} aria-hidden />} value={pending.length} label="Por despachar" color="amber" /></div>
          <div className="dispatch-metric"><Metric icon={<CheckCircle2 size={20} aria-hidden />} value={finished.length} label="Despachados" color="green" /></div>
          <div className="dispatch-metric"><Metric icon={<FileCheck2 size={20} aria-hidden />} value={rows.filter(row => row.guideName).length} label="Guías cargadas" color="blue" /></div>
          <div className="dispatch-metric"><Metric icon={<MapPin size={20} aria-hidden />} value={provincial.filter(row => row.status === "Despachado" && !row.voucherName).length} label="Vouchers pendientes" color="violet" /></div>
        </div>
        <div className="dispatch-report-columns">
          <ReportTable title="Por despachar" rows={pending} />
          <ReportTable title="Despachados" rows={finished} />
        </div>
      </div>
    </dialog>
  </>;
}
