"use client";

import Link from "next/link";
import { useState, useSyncExternalStore, type ClipboardEvent, type FormEvent } from "react";
import { Boxes, ClipboardList } from "lucide-react";
import { z } from "zod";
import styles from "./EntelOrdersPreview.module.css";

const stages = ["Programado", "Transporte asignado", "En ruta", "Recogido", "En tránsito al almacén", "Recibido en almacén", "Conciliado"] as const;
const statuses = [...stages, "Con incidencia", "Cancelado"] as const;
const itemSchema = z.object({ code: z.string().min(1), quantity: z.number().int().positive(), bay: z.string().min(1), description: z.string().default("") });
const orderSchema = z.object({
  number: z.string().regex(/^\d+$/), scheduled: z.string(), contact: z.string(),
  items: z.array(itemSchema).min(1), notes: z.string(), transport: z.string(),
  plate: z.string(), driver: z.string(), pickedUp: z.string(), status: z.enum(statuses),
  coordinator: z.string().default(""),
  costCents: z.number().int().nonnegative().safe().nullable().default(null),
  guide: z.string().default(""),
  evidence: z.array(z.object({ name: z.string(), data: z.string() })).default([]),
  received: z.record(z.string(), z.number().int().nonnegative()).default({}),
  history: z.array(z.object({ status: z.enum(statuses), at: z.string(), note: z.string() })),
});
type Order = z.infer<typeof orderSchema>;
const empty = { number: "", scheduled: "", contact: "", notes: "", transport: "", plate: "", driver: "", pickedUp: "" };
const example: Order = {
  ...empty,
  number: "13580036", scheduled: "2026-12-02T11:00", status: "Programado", history: [], guide: "", coordinator: "", costCents: null, evidence: [], received: {},
  items: [{ code: "ENT96007525", quantity: 1, bay: "Nave 2", description: "" }, { code: "ENT96008433", quantity: 12, bay: "Nave 1", description: "" }],
};

const storageKey = "f1-pedidos-entel-preview-v1";
const initial = JSON.stringify([example]);
const savedOrders = z.array(orderSchema);
let temporary: string | undefined;
function snapshot() {
  if (temporary !== undefined) return temporary;
  try { return localStorage.getItem(storageKey) ?? initial; } catch { return initial; }
}
function subscribe(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(storageKey, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(storageKey, callback);
  };
}
function save(orders: Order[]) {
  const raw = JSON.stringify(orders);
  let saved = true;
  try {
    localStorage.setItem(storageKey, raw);
    temporary = undefined;
  } catch {
    temporary = raw;
    saved = false;
  }
  window.dispatchEvent(new Event(storageKey));
  return saved;
}
function read(raw: string) {
  try {
    const parsed = savedOrders.safeParse(JSON.parse(raw));
    if (parsed.success) return parsed.data;
  } catch {}
  return [example];
}

const labels = { number: "N.º de pedido ENTEL", scheduled: "Recojo programado", contact: "Responsable o referencia", notes: "Observaciones", coordinator: "Coordinador ENTEL" };
const editorKeys = ["number", "scheduled", "contact", "coordinator", "notes"] as const;
const transportLabels = { transport: "Transporte", plate: "Placa", driver: "Conductor", pickedUp: "Recojo efectivo" };
const transportKeys = ["transport", "plate", "driver", "pickedUp"] as const;
const fields = { display: "grid", gap: 12, gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 200px), 1fr))" };
const label = { display: "grid", gap: 5 };
const actions = { display: "flex", flexWrap: "wrap" as const, alignItems: "center", gap: 12 };
const blank = () => ({ ...empty, coordinator: "", cost: "", items: [{ code: "", quantity: "", bay: "", description: "" }] });
const formatter = new Intl.DateTimeFormat("es-PE", { dateStyle: "short", timeStyle: "short", timeZone: "America/Lima" });
const soles = new Intl.NumberFormat("es-PE", { style: "currency", currency: "PEN" });
function toCents(value: string) {
  return value.trim() ? Math.round(Number(value) * 100) : null;
}
function displayTime(value: string) {
  return value ? formatter.format(new Date(value.length === 16 ? value + ":00-05:00" : value)) : "Pendiente";
}

export default function EntelOrdersPreview({ opened }: { opened: boolean }) {
  const orders = read(useSyncExternalStore(subscribe, snapshot, () => initial));
  const [selected, select] = useState(example.number);
  const [draft, setDraft] = useState<ReturnType<typeof blank> | null>(null);
  const [email, setEmail] = useState("");
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const current = orders.find(order => order.number === selected);
  const filtered = orders.filter(order => (!statusFilter || order.status === statusFilter) && [order.number, order.contact, order.coordinator, ...order.items.map(item => item.code)].some(value => value.toLowerCase().includes(search.trim().toLowerCase())));

  function pasteEmail(event: ClipboardEvent<HTMLTextAreaElement>) {
    const html = event.clipboardData.getData("text/html");
    if (!html) return;
    const document = new DOMParser().parseFromString(html, "text/html");
    const rows = Array.from(document.querySelectorAll("tr"), row =>
      Array.from(row.cells, cell => (cell.textContent ?? "").replace(/\s+/g, " ").trim()).join("\t"));
    if (!rows.length) return;
    event.preventDefault();
    const target = event.currentTarget;
    const plain = event.clipboardData.getData("text/plain");
    const pasted = [plain.split(/^(?=\s*\d+[\t|]+ENT[A-Z0-9]+)/im)[0], ...rows].join("\n");
    setEmail(email.slice(0, target.selectionStart) + pasted + email.slice(target.selectionEnd));
  }

  function importEmail() {
    const subject = email.match(/DESPACHO\s+F1\s*\/\/\s*(\d+)\s*\/\/\s*([^\r\n]+)/i);
    const order = email.match(/(?:N[.°º]?\s*)?pedido(?:\s+ENTEL)?\s*[:#-]?\s*(\d+)/i);
    const labeledDate = email.search(/\bfecha[ \t]*:/i);
    const scheduleText = labeledDate >= 0 ? email.slice(labeledDate) : email;
    const appointment = scheduleText.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b\s*(?:(?:hora\s*[:.]?|a las)\s*)?(\d{1,2}):(\d{2})(?:[ \t]*([ap])\.?[ \t]*m\.?)?/i);
    const contact = email.match(/(?:responsable|referencia)\s*[:\t]\s*([^\r\n]+)/i);
    const coordinator = email.match(/coordinador(?:a)?\s+ENTEL\s*[:\t]\s*([^\r\n]+)/i);
    const tabular = Array.from(email.matchAll(/^\s*(\d+)[\t|]+(ENT[A-Z0-9]+)[\t|]+([^\t|\r\n]+)[\t|]+(\d+)[\t|]+[^\t|\r\n]+[\t|]+(Nave\s+\w+)/gim),
      ([, number, code, description, quantity, bay]) => ({ number, code: code.toUpperCase(), description: description.trim(), quantity, bay: bay.replace(/\s+/g, " ") }));
    const number = subject?.[1] ?? order?.[1] ?? tabular[0]?.number ?? "";
    const rows = tabular.filter(row => row.number === number);
    const items = rows.length ? rows.map(({ code, description, quantity, bay }) => ({ code, description, quantity, bay })) : Array.from(email.matchAll(/\b(ENT[A-Z0-9]+)\b[ \t|;]*(?:\([ \t]*)?(\d+)[ \t]*(?:unidades?)?[ ,\t|;]*(Nave[ \t]+\w+)/gi),
      ([, code, quantity, bay]) => ({ code: code.toUpperCase(), quantity, bay, description: "" }));
    let scheduled = "";
    if (appointment) {
      const [, day, month, year, hour, minute, period] = appointment;
      const h = period ? Number(hour) % 12 + (period.toLowerCase() === "p" ? 12 : 0) : Number(hour);
      const date = year + "-" + month.padStart(2, "0") + "-" + day.padStart(2, "0");
      const time = String(h).padStart(2, "0") + ":" + minute;
      const parsed = new Date(date + "T" + time + ":00Z");
      if (!Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 16) === date + "T" + time) scheduled = date + "T" + time;
    }
    setDraft({ ...blank(), number, scheduled, contact: (contact?.[1] ?? subject?.[2] ?? "").trim(), coordinator: coordinator?.[1]?.trim() ?? "", items: items.length ? items : blank().items });
    setMessage("Revisa los datos extraídos y completa los campos pendientes antes de guardar.");
  }

  function register(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const parsed = orderSchema.safeParse({
      ...draft,
      coordinator: draft.coordinator.trim(), costCents: toCents(draft.cost),
      number: draft.number.trim(), contact: draft.contact.trim(), notes: draft.notes.trim(),
      items: draft.items.map(item => ({ code: item.code.trim().toUpperCase(), quantity: Number(item.quantity), bay: item.bay.trim(), description: item.description.trim() })),
      status: "Programado", history: [{ status: "Programado", at: new Date().toISOString(), note: "" }],
    });
    if (!parsed.success || !draft.scheduled) {
      setMessage("Completa el pedido, el recojo y el detalle de cada equipo."); return;
    }
    const latest = read(snapshot());
    if (latest.some(order => order.number === parsed.data.number)) {
      setMessage("Este número de pedido ya está registrado en la validación."); return;
    }
    const persisted = save([...latest, parsed.data]);
    select(parsed.data.number); setDraft(null); setEmail(""); setSearch(""); setStatusFilter("");
    setMessage(persisted ? "Pedido guardado en este navegador." : "Pedido guardado temporalmente. El navegador bloqueó el almacenamiento local.");
  }

  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!current) return;
    const data = new FormData(event.currentTarget);
    const status = z.enum(statuses).parse(data.get("status"));
    const note = String(data.get("reason") ?? "").trim();
    const contact = String(data.get("contact") ?? "").trim();
    const coordinator = String(data.get("coordinator") ?? "").trim();
    const costCents = toCents(String(data.get("cost") ?? ""));
    if (!z.number().int().safe().nonnegative().nullable().safeParse(costCents).success) {
      setMessage("Ingresa un costo de transporte válido en soles."); return;
    }
    const newFiles = data.getAll("evidence").filter((field): field is File => field instanceof File && field.size > 0);
    if (current.evidence.length + newFiles.length > 3 || newFiles.some(file => !["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 750_000)) {
      setMessage("Adjunta hasta tres fotos JPG, PNG o WEBP de máximo 750 KB cada una."); return;
    }
    let evidence = current.evidence;
    try {
      evidence = [...evidence, ...await Promise.all(newFiles.map(file => new Promise<Order["evidence"][number]>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve({ name: file.name, data: String(reader.result) });
        reader.onerror = () => reject(reader.error);
        reader.readAsDataURL(file);
      })))];
    } catch {
      setMessage("No se pudo leer una de las fotos."); return;
    }
    const latest = read(snapshot());
    const order = latest.find(entry => entry.number === current.number);
    if (!order || JSON.stringify(order) !== JSON.stringify(current)) {
      setMessage("El pedido cambió en otra pestaña. Revisa su estado y vuelve a intentar."); return;
    }
    if (status !== order.status && (status === "Con incidencia" || status === "Cancelado") && !note) {
      setMessage("Ingresa el motivo de la incidencia o cancelación."); return;
    }
    const changes = {
      transport: String(data.get("transport") ?? "").trim(), plate: String(data.get("plate") ?? "").trim().toUpperCase(),
      driver: String(data.get("driver") ?? "").trim(), pickedUp: String(data.get("pickedUp") ?? ""),
    };
    if (status === "Transporte asignado" && transportKeys.slice(0, 3).some(key => !changes[key])) {
      setMessage("Completa transporte, placa y conductor para asignar el transporte."); return;
    }
    if (status === "Recogido" && !changes.pickedUp) {
      setMessage("Ingresa la fecha y hora efectivas del recojo."); return;
    }
    const received: Order["received"] = {};
    for (const [index] of order.items.entries()) {
      const value = data.get("received-" + index);
      if (typeof value === "string" && value !== "") received[index] = Number(value);
    }
    if (status === "Conciliado" && order.items.some((item, index) => received[index] !== item.quantity)) {
      setMessage("Para conciliar, las cantidades de prueba del Kardex deben coincidir en todas las líneas."); return;
    }
    const guide = String(data.get("guide") ?? "").trim();
    const at = new Date().toISOString();
    const next = { ...order, ...changes, contact, coordinator, costCents, guide, evidence, received, status, history: status !== order.status ? [...order.history, { status, at, note }] : order.history };
    const persisted = save(latest.map(entry => entry.number === next.number ? next : entry));
    setMessage(persisted ? "Seguimiento actualizado en este navegador." : "Cambio temporal. El navegador bloqueó el almacenamiento local.");
  }

  function allowedStatuses(order: Order) {
    if (order.status === "Cancelado" || order.status === "Conciliado") return [order.status];
    const lastStage = [...order.history].reverse().find(entry => stages.some(stage => stage === entry.status))?.status ?? "Programado";
    const activeStage = order.status === "Con incidencia" ? lastStage : order.status;
    const index = stages.findIndex(stage => stage === activeStage);
    return Array.from(new Set([order.status, stages[index], stages[index + 1], "Con incidencia", "Cancelado"].filter(Boolean))) as Order["status"][];
  }

  return <div className="f1-portal">
    <main className={`module-portal-main ${styles.preview}`} style={{ display: "grid", gap: 16 }}>
      <nav aria-label="Control de Equipos ENTEL" style={actions}>
        <Link className="secondary-button" href="/?modulo=equipos"><Boxes size={18} /> Control de Equipos ENTEL</Link>
        <Link className={opened ? "primary-button" : "secondary-button"} href="/?modulo=equipos&vista=seguimiento-pedidos" aria-current={opened ? "page" : undefined}>
          <ClipboardList size={18} /> Seguimiento de Pedidos ENTEL
        </Link>
      </nav>
      <p role="status">Versión de validación · Los registros de prueba se guardan en este navegador.</p>
      {!opened ? <h1>Control de Equipos ENTEL</h1> : <>
        <h1>Seguimiento de Pedidos ENTEL</h1>
        <div style={actions}><button className="primary-button" type="button" onClick={() => { setDraft(blank()); setMessage(""); }}>Nuevo pedido</button></div>
        <p role="status">{message}</p>
        {draft && <section className="panel" style={{ padding: 20, display: "grid", gap: 12 }}>
          <h2>Programar recojo</h2>
          <p>Registra las cantidades programadas. La GR se agrega en el seguimiento cuando la recibas.</p>
          <label style={label}>Pegar correo de programación<textarea rows={4} onPaste={pasteEmail} value={email} onChange={event => setEmail(event.target.value)} /></label>
          <div style={actions}><button type="button" className="secondary-button" disabled={!email.trim()} onClick={importEmail}>Extraer datos del correo</button></div>
          <form onSubmit={register} style={{ display: "grid", gap: 12 }}>
            <div style={fields}>{editorKeys.map(key => <label key={key} style={label}>{labels[key]}
              <input required={key === "number" || key === "scheduled"} inputMode={key === "number" ? "numeric" : undefined} type={key === "scheduled" ? "datetime-local" : "text"} value={draft[key]} onChange={event => setDraft({ ...draft, [key]: event.target.value })} />
            </label>)}
              <label style={label}>Costo de transporte (S/)<input type="number" min="0" step="0.01" value={draft.cost} onChange={event => setDraft({ ...draft, cost: event.target.value })} /></label>
            </div>
            {draft.items.map((item, index) => <fieldset key={index} style={fields}>
              <legend>Equipo {index + 1}</legend>
              {(["code", "description", "quantity", "bay"] as const).map((key, fieldIndex) => <label key={key} style={label}>{["Código ERP", "Descripción", "Cantidad de recojo", "Nave"][fieldIndex]}
                <input required={key !== "description"} min={key === "quantity" ? 1 : undefined} type={key === "quantity" ? "number" : "text"} value={item[key]} onChange={event => setDraft({ ...draft, items: draft.items.map((row, rowIndex) => rowIndex === index ? { ...row, [key]: event.target.value } : row) })} />
              </label>)}
              {draft.items.length > 1 && <button type="button" className="secondary-button" onClick={() => setDraft({ ...draft, items: draft.items.filter((_, rowIndex) => rowIndex !== index) })}>Quitar equipo</button>}
            </fieldset>)}
            <div style={actions}>
              <button type="button" className="secondary-button" onClick={() => setDraft({ ...draft, items: [...draft.items, blank().items[0]] })}>Agregar equipo</button>
              <button type="submit" className="primary-button">Guardar pedido</button>
              <button type="button" className="secondary-button" onClick={() => { setDraft(null); setEmail(""); }}>Cerrar formulario</button>
            </div>
          </form>
        </section>}
        <section className="panel" style={{ padding: 20, display: "grid", gap: 12 }}>
          <h2>Pedidos registrados</h2>
          <div style={fields}>
            <label style={label}>Buscar por pedido, coordinador, referencia o código ERP<input value={search} onChange={event => setSearch(event.target.value)} /></label>
            <label style={label}>Estado<select value={statusFilter} onChange={event => setStatusFilter(event.target.value)}><option value="">Todos los estados</option>{statuses.map(status => <option key={status}>{status}</option>)}</select></label>
          </div>
          <div style={actions}>{filtered.map(order => <button type="button" className={selected === order.number ? "primary-button" : "secondary-button"} key={order.number} onClick={() => { select(order.number); setMessage(""); }}>{order.number} · {order.status}</button>)}</div>
          {filtered.length === 0 && <p>No hay pedidos para esta búsqueda.</p>}
        </section>
        {current && <section className="panel" style={{ padding: 20, display: "grid", gap: 12 }}>
          <h2>Pedido {current.number} · {current.status}</h2>
          <div style={fields}>
            <p><strong>Recojo programado</strong><br />{displayTime(current.scheduled)}</p>
            <p><strong>Responsable o referencia</strong><br />{current.contact || "Referencia reservada del caso de validación"}</p>
            <p><strong>Coordinador ENTEL</strong><br />{current.coordinator || "Pendiente"}</p>
            <p><strong>Costo de transporte</strong><br />{current.costCents === null ? "Pendiente" : soles.format(current.costCents / 100)}</p>
            <p><strong>Guía de remisión</strong><br />{current.guide || "Pendiente de recibir"}</p>
            <p><strong>Total programado</strong><br />{current.items.reduce((sum, item) => sum + item.quantity, 0)} unidades</p>
          </div>
          {current.notes && <p>{current.notes}</p>}
          <div style={{ overflowX: "auto" }}><table><thead><tr><th scope="col">Código ERP</th><th scope="col">Descripción</th><th scope="col">Cantidad programada</th><th scope="col">Nave</th></tr></thead>
            <tbody>{current.items.map((item, index) => <tr key={index}><td>{item.code}</td><td>{item.description || "—"}</td><td>{item.quantity}</td><td>{item.bay}</td></tr>)}</tbody>
          </table></div>
          <form key={JSON.stringify(current)} onSubmit={update} style={{ display: "grid", gap: 12 }}>
            <div style={fields}>
              <label style={label}>Responsable o referencia<input name="contact" defaultValue={current.contact} /></label>
              <label style={label}>Coordinador ENTEL<input name="coordinator" defaultValue={current.coordinator} /></label>
              <label style={label}>Costo de transporte (S/)<input name="cost" type="number" min="0" step="0.01" defaultValue={current.costCents === null ? "" : (current.costCents / 100).toFixed(2)} /></label>
              {transportKeys.map(key => <label style={label} key={key}>{transportLabels[key]}
              <input type={key === "pickedUp" ? "datetime-local" : "text"} name={key} defaultValue={current[key]} placeholder="Pendiente" />
            </label>)}</div>
            <div style={fields}>
              <label style={label}>Guía de remisión (cuando la recibas)<input name="guide" defaultValue={current.guide} placeholder="Pendiente de recibir" /></label>
              <label style={label}>Fotos de recojo o recepción<input type="file" name="evidence" accept="image/jpeg,image/png,image/webp" multiple /></label>
            </div>
            {current.evidence.length > 0 && <ul>{current.evidence.map((file, index) => <li key={index}><a href={file.data} download={file.name}>{file.name}</a></li>)}</ul>}
            <fieldset style={fields}>
              <legend>Conciliación con Kardex de prueba</legend>
              {current.items.map((item, index) => <label key={index} style={label}>
                {item.code} · {item.bay} · {item.quantity} programadas
                <input name={"received-" + index} aria-label={"Cantidad Kardex " + item.code + " " + item.bay} type="number" min="0" step="1" defaultValue={current.received[index] ?? ""} />
                {current.received[index] !== undefined && <small>Diferencia registrada: {current.received[index] - item.quantity}</small>}
              </label>)}
            </fieldset>
            <div style={fields}>
              <label style={label}>Estado del pedido<select name="status" defaultValue={current.status}>{allowedStatuses(current).map(status => <option key={status}>{status}</option>)}</select></label>
              <label style={label}>Motivo de incidencia o cancelación<input name="reason" /></label>
            </div>
            <div style={actions}><button type="submit" className="primary-button">Guardar seguimiento</button></div>
          </form>
          <h3>Historial de estados</h3>
          <ol>{(current.history.length ? current.history : [{ status: "Programado", at: "", note: "" }]).map((event, index) =>
            <li key={index}>{event.status}{event.at && " · " + displayTime(event.at)}{event.note && " · " + event.note}</li>)}</ol>
        </section>}
      </>}
    </main>
  </div>;
}
