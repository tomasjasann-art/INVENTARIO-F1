"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, Camera, CheckCircle2, Clock3, FileText, FilterX, History, Pencil, Plus, Search, Upload, X } from "lucide-react";
import F1Header from "../F1Header";
import DispatchOverview from "./DispatchOverview";
import { canPostVoucher, canUpdateDispatch, departmentFor, dispatchAttachmentTypes, emptyProvince, guideLimit, periodFor, provinceFields, requestFields, shippingDepartments, statuses, transportKinds, usesTransportRuc, type Dispatch, type DispatchHistory } from "../../lib/dispatch";
import "./dispatch.css";

const api = "/api/dispatches";
const accept = "application/pdf,image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif";
const timeFormat = new Intl.DateTimeFormat("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" });
const dateFormat = new Intl.DateTimeFormat("es-PE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "UTC" });
const provinceColumns = Object.entries(provinceFields) as [keyof typeof provinceFields, string][];
const textFields = ["coordinatorEntel", "coordinatorF1", "project", "site", "siteAddress"] as const;
const routeOptions = ["Local", "Provincia", "Sin clasificar"] as const;
type Mode = "request" | "status" | "voucher" | "details";
type Coordinator = { organization: string; name: string };
type Upload = { file: File; revision: number; id: string; mode: "status" | "voucher"; key: string };
const mimeByExtension: Record<string, string> = {
  pdf: "application/pdf", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", heic: "image/heic", heif: "image/heif",
};

function AttachmentField({ label, savedName, selected, required, disabled, onChange }: {
  label: string; savedName?: string | null; selected: File | null; required: boolean;
  disabled: boolean; onChange: (file: File | null) => void;
}) {
  return <div className="dispatch-attachment">
    <div className="dispatch-attachment-title">{label}</div>
    <div className="dispatch-attachment-options">
      <label className="dispatch-file-picker dispatch-camera-picker">
        <input type="file" accept="image/*" capture="environment" disabled={disabled}
          aria-label={`Tomar foto de ${label}`} aria-describedby="dispatch-attachment-help" onChange={event => {
            const file = event.target.files?.[0];
            if (file) onChange(file);
            event.target.value = "";
          }} />
        <span aria-hidden="true"><Camera size={17} /> Tomar foto</span>
      </label>
      <label className="dispatch-file-picker">
        <input type="file" accept={accept} disabled={disabled}
          aria-label={`Elegir ${label} de la galería o archivos`} aria-describedby="dispatch-attachment-help" onChange={event => {
            const file = event.target.files?.[0];
            if (file) onChange(file);
            event.target.value = "";
          }} />
        <span aria-hidden="true"><Upload size={17} /> Galería o archivo</span>
      </label>
    </div>
    {selected ? <p className="dispatch-attachment-name" role="status">Seleccionado: {selected.name}</p>
      : savedName && <p className="dispatch-attachment-name">Adjunto actual: {savedName}</p>}
    <small id="dispatch-attachment-help">Foto o PDF · Máximo 25 MB{required ? " · Obligatorio" : ""}</small>
  </div>;
}

function newRequest(day: string): Dispatch {
  return { id: crypto.randomUUID(), revision: 0, day, time: "", site: "", project: "", destination: "",
    priority: "Media", status: "Programado", transport: "", transfer: false, notes: "", route: "Local" };
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(api + path, init);
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error || "No se pudo completar la operación.");
  return data;
}

function useCompanyLookup(ruc?: string) {
  const [result, setResult] = useState<{ ruc: string; name?: string; error?: string }>();
  useEffect(() => {
    if (!ruc || !/^\d{11}$/.test(ruc)) return;
    const controller = new AbortController();
    request<{ name: string }>(`?ruc=${ruc}`, { signal: controller.signal }).then(({ name }) => {
      if (!controller.signal.aborted) setResult({ ruc, name });
    }).catch((problem: Error) => {
      if (!controller.signal.aborted) setResult({ ruc, error: problem.message });
    });
    return () => controller.abort();
  }, [ruc]);
  return result?.ruc === ruc ? result : undefined;
}

export default function DispatchApp({ today, name, role, signOut, editable }: {
  today: string; name: string; role: string; signOut: string; editable: boolean;
}) {
  const router = useRouter();
  const [day, setDay] = useState(today);
  const [weekly, setWeekly] = useState(true);
  const [rows, setRows] = useState<Dispatch[]>([]);
  const [catalog, setCatalog] = useState<Coordinator[]>([]);
  const [draft, setDraft] = useState<Dispatch | null>(null);
  const [mode, setMode] = useState<Mode>("request");
  const [attachment, setAttachment] = useState<File | null>(null);
  const [history, setHistory] = useState<{ site: string; entries: DispatchHistory[] } | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [routeFilter, setRouteFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const editor = useRef<HTMLDialogElement>(null);
  const pendingUpload = useRef<Upload | null>(null);
  const editingId = draft?.id;
  const { from, to } = periodFor(day, weekly);

  useEffect(() => {
    if (editingId && !editor.current?.open) editor.current?.showModal();
    if (!editingId && editor.current?.open) editor.current.close();
  }, [editingId]);

  useEffect(() => {
    const controller = new AbortController();
    request<Dispatch[]>(`?from=${from}&to=${to}`, { signal: controller.signal })
      .then(result => { if (!controller.signal.aborted) setRows(result); })
      .catch((problem: Error) => {
        if (!controller.signal.aborted) { setRows([]); setError(problem.message); }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [from, to, refresh]);

  useEffect(() => {
    if (!editable) return;
    const controller = new AbortController();
    request<Coordinator[]>("?catalog", { signal: controller.signal }).then(setCatalog).catch(() => {});
    return () => controller.abort();
  }, [editable]);

  const contractorLookup = useCompanyLookup(mode === "request" ? draft?.ruc : undefined);
  const transportLookup = useCompanyLookup(mode === "request" && usesTransportRuc(draft?.transportKind) ? draft?.transportRuc : undefined);

  function reload() {
    setLoading(true);
    setRefresh(value => value + 1);
  }

  function open(row: Dispatch, nextMode: Mode) {
    pendingUpload.current = null;
    setDraft(nextMode === "status" && role === "ALMACEN" ? { ...row, status: "Despachado" } : row);
    setMode(nextMode);
    setAttachment(null);
    setError("");
    setNotice("");
  }

  function close() {
    pendingUpload.current = null;
    setDraft(null);
    setAttachment(null);
    setError("");
  }

  async function save() {
    if (!draft || mode === "details") return;
    setBusy(true);
    setError("");
    try {
      if (!attachment && mode === "status" && needsGuide) throw new Error("Adjunta la guía de remisión para confirmar el despacho.");
      if (!attachment && mode === "voucher" && !draft.voucherName) throw new Error("Adjunta el voucher de envío.");
      if (attachment && attachment.size > guideLimit) throw new Error("El archivo supera los 25 MB.");
      const body = new FormData();
      body.set("mode", mode);
      const key = { id: draft.id, revision: draft.revision };
      const plan = { ...draft, pickupKey: undefined, guideName: undefined, voucherName: undefined };
      body.set("dispatch", JSON.stringify(mode === "request" ? plan : mode === "status" ? { ...key, status: draft.status } : { ...key, pickupKey: draft.pickupKey }));
      if (attachment && (mode === "voucher" || (mode === "status" && draft.status === "Despachado"))) {
        const cached = pendingUpload.current;
        let uploadKey = cached?.file === attachment && cached.revision === draft.revision && cached.id === draft.id && cached.mode === mode
          ? cached.key : undefined;
        if (!uploadKey) {
          const mime = dispatchAttachmentTypes.find(value => value === attachment.type)
            ?? mimeByExtension[attachment.name.split(".").pop()?.toLowerCase() ?? ""];
          if (!mime) throw new Error("Selecciona una foto o un archivo PDF válido.");
          const ticket = await request<{ key: string; signedUrl: string }>("?upload", {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...key, mode, mime, size: attachment.size }),
          });
          const uploaded = await fetch(ticket.signedUrl, { method: "PUT", headers: { "Content-Type": mime, "x-upsert": "false" }, body: attachment });
          if (!uploaded.ok) throw new Error("No se pudo subir el archivo. Intenta nuevamente.");
          uploadKey = ticket.key;
          pendingUpload.current = { file: attachment, ...key, mode, key: uploadKey };
        }
        const filename = Array.from(attachment.name).slice(0, 180).join("") || "Adjunto";
        body.set("uploadedAttachment", JSON.stringify({ key: uploadKey, name: filename, size: attachment.size }));
      }
      await request<Dispatch>("", { method: "POST", body });
      if (draft.day < from || draft.day > to) setDay(draft.day);
      setHistory(null);
      close();
      setNotice(mode === "request" ? "Solicitud guardada." : mode === "status" ? "Estado actualizado." : "Voucher y clave guardados.");
      reload();
    } catch (problem) { setError((problem as Error).message); }
    finally { setBusy(false); }
  }

  async function openHistory(row: Dispatch) {
    setError("");
    try {
      setHistory({ site: row.site, entries: await request<DispatchHistory[]>(`?history=${row.id}`) });
    } catch (problem) { setError((problem as Error).message); }
  }

  const search = filter.trim().toLocaleLowerCase("es-PE");
  const departments = [...new Set(rows.map(departmentFor).filter(Boolean))].sort((a, b) => a.localeCompare(b, "es-PE"));
  const periodLabel = [from, ...(from === to ? [] : [to])].map(date => dateFormat.format(new Date(date))).join(" al ");
  const visible = rows.filter(row => (!statusFilter || row.status === statusFilter) &&
    (!departmentFilter || departmentFor(row) === departmentFilter) &&
    (!routeFilter || (row.route ?? "Sin clasificar") === routeFilter) &&
    [row.site, row.project, row.ruc, row.contractor, row.businessName, row.transportRuc, row.transportCompany,
      row.coordinatorEntel, row.coordinatorF1, row.destination, row.provinceDetails?.department]
      .some(value => value?.toLocaleLowerCase("es-PE").includes(search)));
  const issue = error && <p role="alert" className="dispatch-error">{error}</p>;
  const dispatchOriginal = draft && rows.find(row => row.id === draft.id);
  const needsGuide = draft?.status === "Despachado" && (!draft.guideName || dispatchOriginal?.status !== "Despachado");

  return <div className="f1-portal">
    <F1Header title="Programación de Despachos" name={name} role={role} signOut={signOut} onRefresh={reload} loading={loading}
      onSettings={role === "ADMINISTRADOR" ? () => router.push("/despachos/accesos") : undefined} />
    <main className="dispatch-main">
      <h1>Programación de Despachos</h1>
      <DispatchOverview rows={rows} range={periodLabel} statusFilter={statusFilter} onStatus={setStatusFilter}
        routeFilter={routeFilter} onRoute={setRouteFilter} />
      <div className="dispatch-toolbar dispatch-panel" aria-label="Filtros de solicitudes">
        <label className="dispatch-search"><Search size={17} aria-hidden /><input type="search" aria-label="Buscar solicitudes"
          placeholder="Buscar site, RUC o coordinador…" value={filter} onChange={event => setFilter(event.target.value)} /></label>
        <div className="dispatch-controls">
          <select aria-label="Vista del calendario" value={weekly ? "week" : "day"} onChange={event => { setLoading(true); setWeekly(event.target.value === "week"); }}>
            <option value="week">Semanal</option><option value="day">Diaria</option>
          </select>
          <input aria-label="Fecha de referencia" type="date" value={day} onChange={event => {
            if (!event.target.value || event.target.value === day) return;
            const next = periodFor(event.target.value, weekly);
            if (next.from !== from || next.to !== to) setLoading(true);
            setDay(event.target.value);
          }} />
          <select aria-label="Filtrar por tipo" value={routeFilter} onChange={event => setRouteFilter(event.target.value)}>
            <option value="">Tipo: Todos</option>{routeOptions.map(route => <option key={route}>{route}</option>)}
          </select>
          <select aria-label="Filtrar por estado" value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
            <option value="">Estado: Todos</option>{statuses.map(status => <option key={status}>{status}</option>)}
          </select>
          <select aria-label="Filtrar por departamento" value={departmentFilter} onChange={event => setDepartmentFilter(event.target.value)}>
            <option value="">Departamento: Todos</option>
            {departmentFilter && !departments.includes(departmentFilter) && <option>{departmentFilter}</option>}
            {departments.map(department => <option key={department}>{department}</option>)}
          </select>
          <button type="button" className="dispatch-icon" aria-label="Limpiar filtros" title="Limpiar filtros"
            disabled={!filter && !routeFilter && !statusFilter && !departmentFilter}
            onClick={() => { setFilter(""); setRouteFilter(""); setStatusFilter(""); setDepartmentFilter(""); }}><FilterX size={17} aria-hidden /></button>
          {editable && <button type="button" className="dispatch-primary" onClick={() => open(newRequest(day), "request")}>
            <Plus size={17} aria-hidden /> Nueva solicitud
          </button>}
        </div>
      </div>

      <section className="dispatch-panel dispatch-matrix" aria-label="Matriz de solicitudes">
        <div className="dispatch-table-wrap" tabIndex={0} aria-label="Tabla con desplazamiento horizontal">
          <table><thead><tr>{["Site / dirección", "Contrata / RUC", "Coordinadores", "Departamento de envío", "Fecha", "Transporte", "Estado", "Documentos", "Acciones"].map(label =>
            <th scope="col" key={label}>{label}</th>)}</tr></thead>
          <tbody>{visible.map(row => <tr key={row.id}>
            <td><button type="button" className="dispatch-site" onClick={() => open(row, "details")}>{row.site}</button><small>{row.siteAddress || row.destination}</small>
              {row.provinceDetails?.district && <small>{row.provinceDetails.district}</small>}</td>
            <td><strong>{row.businessName || row.contractor || "—"}</strong>{row.ruc && <small>{row.ruc}</small>}</td>
            <td>{row.coordinatorEntel && <span><small>ENTEL</small> {row.coordinatorEntel}</span>}
              {row.coordinatorF1 && <span><small>F1</small> {row.coordinatorF1}</span>}
              {!row.coordinatorEntel && !row.coordinatorF1 && "—"}</td>
            <td>{departmentFor(row) ? <><span className="dispatch-department">{departmentFor(row)}</span>
              {row.provinceDetails?.province && <small>{row.provinceDetails.province}</small>}</> : "—"}</td>
            <td><span className="dispatch-date"><CalendarDays size={14} aria-hidden /> {dateFormat.format(new Date(row.day))}</span>{row.time && <small>{row.time}</small>}</td>
            <td><strong>{row.transportCompany || row.transport || "—"}</strong><small>{[row.transportKind, row.route].filter(Boolean).join(" · ")}</small></td>
            <td>{canUpdateDispatch(role) && (role !== "ALMACEN" || row.status !== "Despachado")
              ? <button type="button" className="dispatch-status" data-status={row.status} aria-haspopup="dialog"
                aria-label={`Cambiar estado de ${row.site}: ${row.status}`} onClick={() => open(row, "status")}>
                  {row.status === "Despachado" ? <CheckCircle2 size={13} aria-hidden /> : <Clock3 size={13} aria-hidden />}{row.status} ▾</button>
              : <span className="dispatch-status" data-status={row.status}>
                {row.status === "Despachado" ? <CheckCircle2 size={13} aria-hidden /> : <Clock3 size={13} aria-hidden />}{row.status}
              </span>}</td>
            <td>{row.guideName && <a href={`${api}?guide=${row.id}`}><FileText size={14} aria-hidden /> GR</a>}
              {row.voucherName && canPostVoucher(role) && <a href={`${api}?voucher=${row.id}`}>Voucher</a>}
              {row.route === "Provincia" && row.status === "Despachado" && !row.voucherName && <small>Voucher pendiente</small>}
              {row.pickupKey && <small>Clave: {row.pickupKey}</small>}
              {!row.guideName && !row.voucherName && (row.route !== "Provincia" || row.status !== "Despachado") && "—"}</td>
            <td><div className="dispatch-actions">
              {editable && <button type="button" className="dispatch-icon" aria-label={`Editar o reprogramar ${row.site}`} title="Editar o reprogramar"
                onClick={() => open(row, "request")}><Pencil size={16} aria-hidden /></button>}
              {row.route === "Provincia" && row.status === "Despachado" && canPostVoucher(role) &&
                <button type="button" onClick={() => open(row, "voucher")}>{row.voucherName ? "Editar envío" : "Cargar envío"}</button>}
              <button type="button" className="dispatch-icon" aria-label={`Historial de ${row.site}`} title="Historial"
                onClick={() => void openHistory(row)}><History size={17} aria-hidden /></button>
            </div></td>
          </tr>)}</tbody></table>
        </div>
        <div className="dispatch-table-footer">
          <span>{periodLabel}</span>
          <p role="status">{loading ? "Cargando…" : !visible.length ? "Sin solicitudes para esta selección." : `${visible.length} solicitudes`}</p>
        </div>
      </section>

      {!draft && issue}
      {notice && <p className="dispatch-feedback" role="status">{notice}</p>}
      {history && <section className="dispatch-panel dispatch-history">
        <div className="dispatch-dialog-head"><h2>Historial de {history.site}</h2>
          <button type="button" className="dispatch-icon" aria-label="Cerrar historial" onClick={() => setHistory(null)}><X size={18} aria-hidden /></button>
        </div>
        <ol>{history.entries.map(entry => <li key={entry.revision}>
          <strong>{timeFormat.format(new Date(entry.changedAt))} · {entry.actor}</strong>
          <dl>{[["Estado", entry.data.status], ["Fecha", entry.data.day], ["GR", entry.guideName], ["Voucher", entry.voucherName],
            ["Proyecto", entry.data.project], ["Contrata", entry.data.businessName || entry.data.contractor], ["Consignatarios", entry.data.consignees]].filter(([, value]) => value)
            .map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        </li>)}</ol>
      </section>}

      <dialog ref={editor} className={`dispatch-panel dispatch-editor ${mode === "request" ? "" : "dispatch-editor-small"}`} aria-labelledby="dispatch-dialog-title"
        onCancel={event => { event.preventDefault(); if (!busy) close(); }}>
        {draft && <form onSubmit={event => { event.preventDefault(); void save(); }}>
          <header className="dispatch-dialog-head">
            <h2 id="dispatch-dialog-title">{mode === "details" ? "Detalle de la solicitud" : mode === "status" ? "Confirmar estado" : mode === "voucher" ? "Evidencia de envío" : draft.revision ? "Editar solicitud" : "Nueva solicitud"}</h2>
            <button type="button" className="dispatch-icon" disabled={busy} aria-label="Cerrar ventana" onClick={close}><X size={18} aria-hidden /></button>
          </header>
          <div className="dispatch-dialog-body">
          {mode !== "request" && <div className="dispatch-dialog-context">
            <strong>{draft.site}</strong>
            <span><CalendarDays size={15} aria-hidden /> {dateFormat.format(new Date(draft.day))}</span>
          </div>}
          {issue}
          {mode === "details" && <dl className="dispatch-detail">
            {[...Object.entries(requestFields).filter(([field]) => field !== "day" && field !== "site").map(([field, label]) =>
              [label, draft[field as keyof typeof requestFields]]), ["Razón social de la contrata", draft.businessName || draft.contractor],
              ["RUC del transportista", draft.transportRuc], ["Transportista o servicio", draft.transportCompany || draft.transport], ["Estado", draft.status],
              ["Tipo de despacho", draft.route], ["Departamento de envío", departmentFor(draft)], ["Observaciones", draft.notes],
              ...(draft.provinceDetails ? provinceColumns.map(([field, label]) => [label, draft.provinceDetails?.[field]]) : [])]
              .filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>}
          {mode === "request" && <>
            <div className="dispatch-inputs">
              {textFields.map(field => {
                const organization = field === "coordinatorEntel" ? "ENTEL" : field === "coordinatorF1" ? "F1" : null;
                return <label key={field}>{requestFields[field]}
                  <input required={!draft.revision || ["site", "project"].includes(field)} maxLength={250}
                    list={organization ? `coordinators-${organization}` : undefined}
                    value={draft[field] ?? ""}
                    onChange={event => setDraft({ ...draft, [field]: event.target.value })} />
                  {organization && <datalist id={`coordinators-${organization}`}>{catalog.filter(item => item.organization === organization)
                    .map(item => <option value={item.name} key={item.name} />)}</datalist>}
                </label>;
              })}
              <label>RUC de la contrata<input required={!draft.revision || !!dispatchOriginal?.ruc} inputMode="numeric" pattern="[0-9]{11}" maxLength={11} value={draft.ruc ?? ""}
                onChange={event => setDraft({ ...draft, ruc: event.target.value.replace(/\D/g, "") || undefined, businessName: undefined })} />
                {contractorLookup?.error && !draft.businessName && <small role="status">{contractorLookup.error}</small>}
              </label>
              <label>Razón social de la contrata<input readOnly value={contractorLookup?.name ?? draft.businessName ?? ""} placeholder="Se completa con el RUC" /></label>
              <label>Fecha de despacho<input required type="date" value={draft.day}
                onChange={event => setDraft({ ...draft, day: event.target.value })} /></label>
              <label>Tipo de transporte<select required={!draft.revision} value={draft.transportKind ?? ""}
                onChange={event => {
                  const transportKind = (event.target.value || undefined) as Dispatch["transportKind"];
                  const keepRuc = usesTransportRuc(transportKind) && usesTransportRuc(draft.transportKind);
                  setDraft({ ...draft, transportKind, transport: "", transportRuc: keepRuc ? draft.transportRuc : undefined,
                    transportCompany: keepRuc ? draft.transportCompany : undefined });
                }}>
                <option value="">Seleccionar</option>{transportKinds.map(kind => <option key={kind}>{kind}</option>)}
              </select></label>
              {usesTransportRuc(draft.transportKind) && <>
                <label>RUC del transportista<input required={!draft.revision || !!dispatchOriginal?.transportRuc || dispatchOriginal?.transportKind !== draft.transportKind}
                  inputMode="numeric" pattern="[0-9]{11}" maxLength={11} value={draft.transportRuc ?? ""}
                  onChange={event => setDraft({ ...draft, transportRuc: event.target.value.replace(/\D/g, "") || undefined, transportCompany: undefined, transport: "" })} />
                  {transportLookup?.error && !draft.transportCompany && <small role="status">{transportLookup.error}</small>}
                </label>
                <label>Razón social del transportista<input readOnly value={transportLookup?.name ?? draft.transportCompany ?? draft.transport}
                  placeholder="Se completa con el RUC" /></label>
              </>}
              {(draft.transportKind === "Motorizado" || draft.transportKind === "Aplicativo") &&
                <label>{draft.transportKind === "Aplicativo" ? "Nombre del aplicativo" : "Nombre del motorizado o servicio"}
                  <input required={draft.transportKind === "Aplicativo"} maxLength={250} value={draft.transportCompany ?? ""}
                    onChange={event => setDraft({ ...draft, transportCompany: event.target.value })} />
                </label>}
              <label>Tipo de despacho<select value={draft.route ?? ""} onChange={event => {
                const route = event.target.value as Dispatch["route"];
                setDraft({ ...draft, route, provinceDetails: route === "Provincia" ? draft.provinceDetails ?? emptyProvince : undefined });
              }}><option value="" disabled>Seleccionar</option><option>Local</option><option>Provincia</option></select></label>
              {draft.route !== "Provincia" && <label>Departamento de envío<select value={draft.shippingDepartment ?? ""}
                onChange={event => setDraft({ ...draft, shippingDepartment: (event.target.value || undefined) as Dispatch["shippingDepartment"] })}>
                <option value="">Seleccionar</option>{shippingDepartments.map(department => <option key={department}>{department}</option>)}
              </select></label>}
              <label className="dispatch-wide">Consignatarios<textarea required={!draft.revision} maxLength={1000} value={draft.consignees ?? ""}
                onChange={event => setDraft({ ...draft, consignees: event.target.value })} /></label>
              <label className="dispatch-wide">Observaciones<textarea maxLength={2000} value={draft.notes}
                onChange={event => setDraft({ ...draft, notes: event.target.value })} /></label>
            </div>
            {draft.route === "Provincia" && <fieldset className="dispatch-province">
              <legend>Entrega a provincia</legend><div className="dispatch-inputs">
                {provinceColumns.map(([field, label]) => <label key={field}>{label}
                  <input required={field === "department" || field === "province"} type={field === "phone" ? "tel" : "text"}
                    maxLength={field === "phone" ? 40 : 250} value={draft.provinceDetails?.[field] ?? ""}
                    onChange={event => setDraft({ ...draft, provinceDetails: { ...(draft.provinceDetails ?? emptyProvince), [field]: event.target.value } })} />
                </label>)}
              </div>
            </fieldset>}
          </>}
          {mode === "status" && <div className="dispatch-inputs dispatch-dialog-stack">
            <label>Estado<select value={draft.status} onChange={event => {
              setAttachment(null);
              setDraft({ ...draft, status: event.target.value as Dispatch["status"] });
            }}>
              {(role === "ALMACEN" ? ["Despachado"] : statuses).map(status => <option key={status}>{status}</option>)}
            </select></label>
            {draft.status === "Despachado" && <AttachmentField label="Guía de remisión (GR)" savedName={needsGuide ? null : draft.guideName}
              required={needsGuide} selected={attachment} disabled={busy} onChange={setAttachment} />}
          </div>}
          {mode === "voucher" && <div className="dispatch-inputs dispatch-dialog-stack">
            <AttachmentField label="Voucher de envío" savedName={draft.voucherName} required={!draft.voucherName}
              selected={attachment} disabled={busy} onChange={setAttachment} />
            <label>Clave de recojo<input required maxLength={100} value={draft.pickupKey ?? ""} autoComplete="off"
              onChange={event => setDraft({ ...draft, pickupKey: event.target.value })} /></label>
          </div>}
          </div>
          {mode !== "details" && <div className="dispatch-actions dispatch-dialog-actions">
            <button type="button" disabled={busy} onClick={close}>Cancelar</button>
            <button type="submit" className="dispatch-primary" disabled={busy}>{busy ? "Guardando…" :
              mode === "request" ? "Guardar solicitud" : mode === "status" ? "Guardar estado" : "Guardar envío"}</button>
          </div>}
        </form>}
      </dialog>
    </main>
  </div>;
}

