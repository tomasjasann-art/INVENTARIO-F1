"use client";

import { useEffect, useRef, useState } from "react";
import F1Header from "../F1Header";
import { canUpdateDispatch, dispatchSchema, emptyProvince, guideLimit, periodFor, priorities, provinceFields, statuses, type Dispatch, type DispatchHistory } from "../../lib/dispatch";
import "./dispatch.css";

const api = "/api/dispatches";
const columns = ["Fecha", "Hora", "Site", "Proyecto", "Destino", "Cantidad", "Prioridad", "Estado", "Transporte", "Transferencia", "Observaciones"];
const provinceColumns = Object.entries(provinceFields) as [keyof typeof provinceFields, string][];
const excelColumns = [...columns, "Tipo de despacho", ...provinceColumns.map(([, label]) => label)];
const timeFormat = new Intl.DateTimeFormat("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" });

function empty(day: string): Dispatch {
  return { id: crypto.randomUUID(), revision: 0, day, time: "", site: "", project: "", destination: "",
    quantity: 1, priority: "Media", status: "Programado", transport: "", transfer: false, notes: "", route: "Local" };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const result = await fetch(api + path, init);
  const body = await result.json();
  if (!result.ok) throw new Error(body.error || "No se pudo completar la operación.");
  return body;
}

export default function DispatchApp({ today, name, role, signOut, editable }: {
  today: string; name: string; role: string; signOut: string; editable: boolean;
}) {
  const [day, setDay] = useState(today);
  const [weekly, setWeekly] = useState(true);
  const [rows, setRows] = useState<Dispatch[]>([]);
  const [draft, setDraft] = useState<Dispatch | null>(null);
  const [statusOnly, setStatusOnly] = useState(false);
  const [statusFilter, setStatusFilter] = useState("");
  const [routeFilter, setRouteFilter] = useState("");
  const [guide, setGuide] = useState<File | null>(null);
  const [history, setHistory] = useState<{ site: string; entries: DispatchHistory[] } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const editor = useRef<HTMLDialogElement>(null);
  const editingId = draft?.id;
  const { from, to } = periodFor(day, weekly);

  useEffect(() => {
    if (editingId && !editor.current?.open) editor.current?.showModal();
    if (!editingId && editor.current?.open) editor.current.close();
  }, [editingId]);

  useEffect(() => {
    const controller = new AbortController();
    request<Dispatch[]>(`?from=${from}&to=${to}`, { signal: controller.signal })
      .then(setRows)
      .catch((problem: Error) => { if (!controller.signal.aborted) { setRows([]); setError(problem.message); } })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [from, to, refresh]);

  function reload() {
    setLoading(true);
    setRefresh(value => value + 1);
  }

  function edit(row: Dispatch, changeStatus = false) {
    setDraft(row);
    setStatusOnly(changeStatus);
    setGuide(null);
    setError("");
    setNotice("");
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    setError("");
    try {
      const validated = dispatchSchema.safeParse(draft);
      if (!validated.success) throw new Error(validated.error.issues[0].message);
      if (guide && guide.size > guideLimit) throw new Error("La guía supera los 3 MB.");
      const body = new FormData();
      if (statusOnly) body.set("mode", "status");
      body.set("dispatch", JSON.stringify(validated.data));
      if (guide) body.set("guide", guide);
      await request<Dispatch[]>("", { method: "POST", body });
      setDraft(null);
      setGuide(null);
      if (draft.day < from || draft.day > to) setDay(draft.day);
      setHistory(null);
      setNotice(statusOnly ? "Actualización guardada en el historial." : "Despacho guardado.");
      reload();
    } catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }

  async function template() {
    const xlsx = await import("xlsx");
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, xlsx.utils.aoa_to_sheet([excelColumns]), "Programación");
    xlsx.writeFile(workbook, "Plantilla-programacion-despachos.xlsx");
  }

  async function importWorkbook(file: File) {
    setBusy(true);
    setNotice("");
    setError("");
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error("El Excel supera los 5 MB.");
      const xlsx = await import("xlsx");
      const workbook = xlsx.read(await file.arrayBuffer(), { type: "array", sheetRows: 102 });
      const sheet = workbook.Sheets[workbook.SheetNames[0]];
      if (!sheet) throw new Error("El Excel está vacío.");
      const grid = xlsx.utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "", blankrows: false });
      const normalize = (value: unknown) => String(value).trim().toLocaleLowerCase("es-PE");
      const [header, ...items] = grid;
      const indexes = excelColumns.map(column => header?.findIndex(value => normalize(value) === normalize(column)) ?? -1);
      if (indexes.slice(0, 3).some((index, idx) => idx !== 1 && index < 0) || indexes[5] < 0) {
        throw new Error("Usa la plantilla. Fecha, Site y Cantidad son obligatorios.");
      }
      if (!items.length || items.length > 100) throw new Error("Importa entre 1 y 100 filas por archivo.");
      const records = items.map((item, index) => {
        const values = indexes.map(location => item[location] ?? "");
        const [date, hour, site, project, destination, quantity, priority, status, transport, transfer, notes, route, ...provinceValues] = values;
        const dateText = String(date).trim();
        const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(dateText);
        const excelDate = typeof date === "number" ? xlsx.SSF.parse_date_code(date, { date1904: workbook.Workbook?.WBProps?.date1904 }) : null;
        const parsedDay = excelDate ? `${excelDate.y}-${String(excelDate.m).padStart(2, "0")}-${String(excelDate.d).padStart(2, "0")}` :
          parts ? `${parts[3]}-${parts[2].padStart(2, "0")}-${parts[1].padStart(2, "0")}` : dateText;
        const parsedHour = typeof hour === "number" && hour >= 0 && hour < 1
          ? new Date(Math.min(1439, Math.round(hour * 1440)) * 60000).toISOString().slice(11, 16)
          : String(hour).trim().replace(/^(\d):/, "0$1:");
        const chosenPriority = priorities.find(value => normalize(value) === normalize(priority));
        const chosenStatus = statuses.find(value => normalize(value) === normalize(status));
        if (chosenStatus === "Despachado") throw new Error(`Fila ${index + 2}: adjunta la GR en la matriz después de importar.`);
        const transferText = normalize(transfer);
        if ((priority && !chosenPriority) || (status && !chosenStatus) || !["", "sí", "si", "no"].includes(transferText)) {
          throw new Error(`Fila ${index + 2}: revisa la prioridad, el estado y la transferencia.`);
        }
        const routeName = normalize(route);
        if (routeName && routeName !== "local" && routeName !== "provincia") throw new Error(`Fila ${index + 2}: indica Local o Provincia.`);
        const provincial = routeName === "provincia" || (!routeName && provinceValues.some(value => String(value).trim()));
        const provinceDetails = provincial ? Object.fromEntries(provinceColumns.map(([key], idx) => [key, String(provinceValues[idx] ?? "")])) : undefined;
        const parsed = dispatchSchema.safeParse({ ...empty(parsedDay), time: parsedHour, site: String(site), project: String(project),
          destination: String(destination), quantity: Number(quantity), priority: chosenPriority || "Media", status: chosenStatus || "Programado",
          transport: String(transport), transfer: ["sí", "si"].includes(transferText), notes: String(notes),
          route: provincial ? "Provincia" : routeName ? "Local" : undefined, provinceDetails });
        if (!parsed.success) throw new Error(`Fila ${index + 2}: revisa ${parsed.error.issues[0].path.join(".")}.`);
        return parsed.data;
      });
      await request("", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(records) });
      setDay(records[0].day);
      setNotice(`${records.length} despachos importados.`);
      reload();
    } catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }

  async function openHistory(row: Dispatch) {
    setError("");
    try {
      const entries = await request<DispatchHistory[]>(`?history=${row.id}`);
      setHistory({ site: row.site, entries });
    } catch (problem) { setError((problem as Error).message); }
  }

  const visible = rows.filter(row => (!statusFilter || row.status === statusFilter) &&
    (!routeFilter || (row.route ?? "Sin clasificar") === routeFilter) &&
    [row.site, row.project, row.destination, row.transport, row.provinceDetails?.department, row.provinceDetails?.province].some(
    value => value?.toLocaleLowerCase("es-PE").includes(filter.trim().toLocaleLowerCase("es-PE"))
  ));
  const issue = error && <p role="alert" className="dispatch-error">{error}</p>;
  const counts = statuses.map(status => rows.filter(row => row.status === status).length);
  const completed = rows.length ? Math.round(counts[1] / rows.length * 100) : 0;
  const destinations = new Map<string, number>();
  for (const row of rows) {
    const destination = row.provinceDetails?.department || row.destination || "Sin destino";
    destinations.set(destination, (destinations.get(destination) ?? 0) + 1);
  }
  const byDestination = Array.from(destinations).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], "es-PE"));

  return <div className="f1-portal">
    <F1Header title="Programación de Despachos" name={name} role={role} signOut={signOut} onRefresh={reload} loading={loading} />
    <main className="dispatch-main">
      <div className="dispatch-heading">
        <div><h1>Programación de Despachos</h1><p>Planifica salidas por site y registra su transporte y guía de remisión.</p></div>
        {editable && <button type="button" className="dispatch-primary" disabled={busy || !!draft} onClick={() => edit(empty(day))}>Nuevo despacho</button>}
      </div>
      <div className="dispatch-summary" aria-label="Resumen del periodo">
        <div><strong>{rows.length}</strong><span>Despachos del periodo</span></div>
        {statuses.map((status, index) => <button key={status} type="button" data-status={status} aria-pressed={statusFilter === status}
          onClick={() => setStatusFilter(statusFilter === status ? "" : status)}><strong>{counts[index]}</strong><span>{status}</span></button>)}
        <div><strong>{rows.reduce((sum, row) => sum + row.quantity, 0)}</strong><span>Unidades del periodo</span></div>
      </div>
      <div className="dispatch-insights">
        <section className="dispatch-panel dispatch-progress">
          <h2>Avance de despacho</h2>
          <div className="dispatch-ring" style={{ background: `conic-gradient(var(--dispatch-complete) ${completed}%, var(--border) 0)` }}>
            <strong>{completed}%</strong>
          </div>
          <span>{counts[1]} de {rows.length} despachos completados</span>
        </section>
        <section className="dispatch-panel">
          <h2>Distribución por destino</h2>
          <div className="dispatch-destinations">
            {byDestination.map(([destination, count]) => <div key={destination}>
              <span>{destination}</span><strong>{count}</strong>
              <progress aria-label={destination} value={count} max={rows.length} />
            </div>)}
            {!byDestination.length && <p>Sin despachos en el periodo.</p>}
          </div>
        </section>
        <section className="dispatch-panel">
          <h2>Local y provincia</h2>
          <dl className="dispatch-routes">
            {(["Local", "Provincia", "Sin clasificar"] as const).map(route => <div key={route}>
              <dt>{route}</dt><dd>{rows.filter(row => (row.route ?? "Sin clasificar") === route).length}</dd>
            </div>)}
          </dl>
        </section>
      </div>
      {role === "ADMINISTRADOR" && <details className="dispatch-panel dispatch-warehouse">
        <summary>Acceso de Almacén</summary>
        <form className="dispatch-toolbar" onSubmit={async event => {
          event.preventDefault();
          const form = event.currentTarget;
          const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
          const username = String(new FormData(form).get("warehouseUser") ?? "").trim();
          const enabled = submitter?.value !== "revoke";
          setBusy(true);
          setError("");
          setNotice("");
          try {
            await request("?warehouse", { method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ username, enabled }) });
            setNotice(enabled ? `Acceso de Almacén habilitado para ${username}.` : `Acceso de Almacén retirado para ${username}.`);
            form.reset();
          } catch (problem) { setError((problem as Error).message); }
          finally { setBusy(false); }
        }}>
          <label>Usuario de Logística F1<input name="warehouseUser" required maxLength={100} autoComplete="off" /></label>
          <button value="grant" disabled={busy || !!draft}>Habilitar Almacén</button>
          <button value="revoke" disabled={busy || !!draft}>Retirar acceso</button>
        </form>
        <p>Usa una cuenta activa con rol Solo lectura. El permiso se aplica únicamente a los estados y las guías de Despachos.</p>
      </details>}
      <section className="dispatch-panel" aria-label="Matriz de despachos">
        <div className="dispatch-toolbar">
          <label>Vista<select value={weekly ? "week" : "day"} onChange={event => { setLoading(true); setWeekly(event.target.value === "week"); }}>
            <option value="week">Semanal</option><option value="day">Diaria</option>
          </select></label>
          <label>Fecha de referencia<input type="date" value={day} onChange={event => {
            if (event.target.value && event.target.value !== day) {
              const next = periodFor(event.target.value, weekly);
              if (next.from !== from || next.to !== to) setLoading(true);
              setDay(event.target.value);
            }
          }} /></label>
          <label>Buscar<input type="search" value={filter} placeholder="Site, proyecto o transporte" onChange={event => setFilter(event.target.value)} /></label>
          <label>Estado<select value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
            <option value="">Todos</option>{statuses.map(status => <option key={status}>{status}</option>)}
          </select></label>
          <label>Tipo<select value={routeFilter} onChange={event => setRouteFilter(event.target.value)}>
            <option value="">Todos</option><option>Local</option><option>Provincia</option><option>Sin clasificar</option>
          </select></label>
          {editable && <div className="dispatch-import">
            <button type="button" onClick={() => void template().catch(() => setError("No se pudo descargar la plantilla."))}>Descargar plantilla Excel</button>
            <label>Importar Excel<input type="file" accept=".xlsx,.xls" disabled={busy || !!draft} onChange={event => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void importWorkbook(file);
            }} /></label>
          </div>}
        </div>
        <p className="dispatch-period">{from === to ? from : `${from} al ${to}`}</p>
        {!draft && issue}
        {notice && <p role="status">{notice}</p>}
        <dialog ref={editor} className={`dispatch-editor ${statusOnly ? "dispatch-editor-status" : ""}`} aria-labelledby="dispatch-dialog-title"
          onCancel={event => { event.preventDefault(); if (!busy) { setDraft(null); setGuide(null); setError(""); } }}>
        {draft && <form onSubmit={event => { event.preventDefault(); void save(); }}>
          <h2 id="dispatch-dialog-title">{statusOnly ? `Actualizar estado · ${draft.site}` : draft.revision ? `Editar ${draft.site}` : "Nuevo despacho"}</h2>
          {issue}
          <div className="dispatch-inputs">
            {!statusOnly && <><label>Fecha<input required type="date" value={draft.day} onChange={event => setDraft({ ...draft, day: event.target.value })} /></label>
            <label>Hora<input type="time" value={draft.time} onChange={event => setDraft({ ...draft, time: event.target.value })} /></label>
            {(["site", "project", "destination", "transport"] as const).map((field, index) => <label key={field}>
              {["Site", "Proyecto", "Destino", "Transporte"][index]}
              <input required={field === "site"} maxLength={250} value={draft[field]} onChange={event => setDraft({ ...draft, [field]: event.target.value })} />
            </label>)}
            <label>Cantidad<input type="number" required min="1" max="1000000" value={draft.quantity || ""} onChange={event => setDraft({ ...draft, quantity: Number(event.target.value) })} /></label>
            <label>Prioridad<select value={draft.priority} onChange={event => setDraft({ ...draft, priority: event.target.value as Dispatch["priority"] })}>
              {priorities.map(option => <option key={option}>{option}</option>)}
            </select></label>
            <label>Transferencia<select value={draft.transfer ? "yes" : "no"} onChange={event => setDraft({ ...draft, transfer: event.target.value === "yes" })}>
              <option value="no">No</option><option value="yes">Sí</option>
            </select></label>
            <label>Observaciones<textarea maxLength={2000} value={draft.notes} onChange={event => setDraft({ ...draft, notes: event.target.value })} /></label></>}
            {!statusOnly && <label>Tipo de despacho<select value={draft.route ?? ""} onChange={event => {
              const route = event.target.value === "Provincia" ? "Provincia" : "Local";
              setDraft({ ...draft, route, provinceDetails: route === "Provincia" ? (draft.provinceDetails ?? emptyProvince) : undefined });
            }}><option value="" disabled>Seleccionar</option><option>Local</option><option>Provincia</option></select></label>}
            <label>Estado<select value={draft.status} onChange={event => setDraft({ ...draft, status: event.target.value as Dispatch["status"] })}>
              {statuses.map(option => <option key={option}>{option}</option>)}
            </select></label>
            <label>Guía de remisión<input type="file" accept="application/pdf,image/jpeg,image/png" required={draft.status === "Despachado" && !draft.guideName}
              onChange={event => setGuide(event.target.files?.[0] ?? null)} />
              <small>{draft.guideName ? `Adjunta: ${draft.guideName}` : "PDF, JPG o PNG. Máximo 3 MB."}</small>
            </label>
          </div>
          {!statusOnly && draft.route === "Provincia" && <fieldset className="dispatch-province">
            <legend>Entrega a provincia</legend>
            <div className="dispatch-inputs">{provinceColumns.map(([key, label]) => <label key={key}>{label}
              <input type={key === "phone" ? "tel" : "text"} maxLength={key === "phone" ? 40 : 250}
                required={key === "department" || key === "province"} value={draft.provinceDetails?.[key] ?? ""}
                onChange={event => setDraft({ ...draft, provinceDetails: { ...(draft.provinceDetails ?? emptyProvince), [key]: event.target.value } })} />
            </label>)}</div>
          </fieldset>}
          <div className="dispatch-actions"><button type="submit" className="dispatch-primary" disabled={busy}>Guardar despacho</button>
            <button type="button" disabled={busy} onClick={() => { setDraft(null); setGuide(null); setError(""); }}>Cancelar</button></div>
        </form>}
        </dialog>
        <div className="dispatch-table-wrap" tabIndex={0} aria-label="Tabla con desplazamiento horizontal">
          <table><thead><tr>{[...columns, "GR", "Acciones"].map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead>
            <tbody>{visible.map(row => <tr key={row.id}>
              {[row.day, row.time, row.site, row.project, row.destination, row.quantity, row.priority, row.status, row.transport, row.transfer ? "Sí" : "No", row.notes].map(
                (cell, index) => <td key={columns[index]}>{columns[index] === "Estado"
                  ? canUpdateDispatch(role)
                    ? <button type="button" className="dispatch-status" data-status={row.status} disabled={busy || !!draft}
                      aria-label={`Cambiar estado de ${row.site}: ${row.status}`} onClick={() => edit(row, true)}>{cell} ▾</button>
                    : <span className="dispatch-status" data-status={row.status}>{cell}</span>
                  : columns[index] === "Destino" && row.provinceDetails ? <>
                    <strong>{row.provinceDetails.province}</strong><small className="dispatch-location">{row.provinceDetails.department} · Provincia</small>
                    {cell && <small className="dispatch-location">{cell}</small>}
                  </> : cell || "—"}</td>
              )}
              <td>{row.guideName ? <a href={`${api}?guide=${row.id}`}>Descargar GR</a> : "—"}</td>
              <td><div className="dispatch-actions">
                {editable && <button type="button" disabled={busy || !!draft} onClick={() => edit(row)}>Editar</button>}
                <button type="button" onClick={() => void openHistory(row)}>Historial</button>
              </div></td>
            </tr>)}</tbody>
          </table>
        </div>
        <p role="status">{loading ? "Cargando despachos…" : !visible.length ? "Sin despachos para esta selección." : `${visible.length} despachos`}</p>
        {history && <section className="dispatch-history">
          <div className="dispatch-heading"><h2>Historial de {history.site}</h2><button type="button" onClick={() => setHistory(null)}>Cerrar historial</button></div>
          <ol>{history.entries.map(entry => <li key={entry.revision}><strong>{timeFormat.format(new Date(entry.changedAt))} · {entry.actor}</strong>
            <div>{entry.data.status} · {entry.data.priority} · {entry.data.quantity} unidades · {entry.data.day} {entry.data.time}</div>
            <dl>{[["Site", entry.data.site], ["Proyecto", entry.data.project], ["Destino", entry.data.destination],
              ["Transporte", entry.data.transport], ["Transferencia", entry.data.transfer ? "Sí" : "No"],
              ["GR", entry.guideName], ["Observaciones", entry.data.notes], ["Tipo de despacho", entry.data.route],
              ...(entry.data.provinceDetails ? provinceColumns.map(([key, label]) => [label, entry.data.provinceDetails?.[key]]) : [])].map(([key, value]) =>
                <div key={key}><dt>{key}</dt><dd>{value || "—"}</dd></div>)}</dl>
          </li>)}</ol>
        </section>}
      </section>
    </main>
  </div>;
}
