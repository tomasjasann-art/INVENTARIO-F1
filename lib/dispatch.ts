import { z } from "zod";

export const priorities = ["Urgente", "Alta", "Media", "Baja"] as const;
export const statuses = ["Programado", "Despachado", "Stand by"] as const;
export const transportKinds = ["Bus", "Carguero", "Motorizado", "Aplicativo"] as const;
export const usesTransportRuc = (kind?: string) => kind === "Bus" || kind === "Carguero";
export const shippingDepartments = ["Amazonas", "Áncash", "Apurímac", "Arequipa", "Ayacucho", "Cajamarca", "Callao", "Cusco",
  "Huancavelica", "Huánuco", "Ica", "Junín", "La Libertad", "Lambayeque", "Lima", "Loreto", "Madre de Dios", "Moquegua",
  "Pasco", "Piura", "Puno", "San Martín", "Tacna", "Tumbes", "Ucayali"] as const;
export const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(day => {
  const date = new Date(day);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === day;
}, "Fecha inválida.");
const text = z.string().trim().max(250);
export const provinceFields = {
  department: "Departamento", province: "Provincia", district: "Distrito", address: "Dirección de entrega",
  agency: "Agencia de transporte", recipient: "Destinatario", phone: "Teléfono de contacto", tracking: "N.º de seguimiento",
} as const;
export const emptyProvince = { department: "", province: "", district: "", address: "", agency: "", recipient: "", phone: "", tracking: "" };
const provinceSchema = z.object({
  department: text.min(1, "Indica el departamento."), province: text.min(1, "Indica la provincia."),
  district: text, address: text, agency: text, recipient: text, phone: text.max(40), tracking: text,
});
export const dispatchSchema = z.object({
  id: z.string().uuid(),
  revision: z.number().int().nonnegative(),
  day: daySchema,
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$|^$/),
  site: text.min(1, "Indica el site."),
  project: text,
  destination: text,
  quantity: z.number().int().positive().max(1000000).optional(),
  priority: z.enum(priorities),
  status: z.enum(statuses),
  transport: text,
  transfer: z.boolean(),
  notes: z.string().trim().max(2000),
  route: z.enum(["Local", "Provincia"]).optional(),
  provinceDetails: provinceSchema.optional(),
  shippingDepartment: z.enum(shippingDepartments).optional(),
  coordinatorEntel: text.optional(),
  coordinatorF1: text.optional(),
  contractor: text.optional(),
  ruc: z.string().regex(/^\d{11}$/).optional(),
  businessName: text.optional(),
  siteAddress: text.optional(),
  consignees: z.string().trim().max(1000).optional(),
  transportKind: z.enum(transportKinds).optional(),
  transportRuc: z.string().regex(/^\d{11}$/, "El RUC del transportista debe tener 11 dígitos.").optional(),
  transportCompany: text.optional(),
}).superRefine((row, context) => {
  if (row.route === "Provincia" && !row.provinceDetails) {
    context.addIssue({ code: "custom", path: ["provinceDetails"], message: "Completa los datos del despacho a provincia." });
  }
}).transform(row => row.route === "Provincia" ? row : { ...row, provinceDetails: undefined });
export type Dispatch = z.infer<typeof dispatchSchema> & { guideName?: string | null; voucherName?: string | null; pickupKey?: string | null };
export type DispatchHistory = { revision: number; changedAt: string; actor: string; data: Dispatch; guideName: string | null; voucherName?: string | null };
export function departmentFor(row: Dispatch) {
  const value = row.provinceDetails?.department || row.shippingDepartment || "";
  const normalize = (name: string) => name.trim().normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es-PE");
  const destination = normalize(value || row.destination);
  return shippingDepartments.find(department => normalize(department) === destination) ?? value.trim();
}
export const requestFields = {
  coordinatorEntel: "Coordinador ENTEL", coordinatorF1: "Coordinador F1", project: "Proyecto",
  ruc: "RUC de la contrata", site: "Site", siteAddress: "Dirección del site", day: "Fecha de despacho",
  consignees: "Consignatarios", transportKind: "Tipo de transporte",
} as const;
export const guideLimit = 25 * 1024 * 1024;
export function dispatchIsProduction() { return process.env.VERCEL_ENV === "production"; }
export function dispatchBucket() { return dispatchIsProduction() ? "f1-despachos" : "f1-despachos-preview"; }
export const dispatchAttachmentTypes = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"] as const;
export function dispatchRole(role: string) {
  return role === "SOLO_LECTURA" || canUpdateDispatch(role);
}
export function canUpdateDispatch(role: string) { return role === "ALMACEN" || canEditDispatch(role); }
export function canPostVoucher(role: string) { return role === "TRANSPORTE" || canUpdateDispatch(role); }
export function canEditDispatch(role: string) {
  return role === "ADMINISTRADOR" || role === "LOGISTICA";
}
export function periodFor(day: string, weekly: boolean) {
  if (!weekly) return { from: day, to: day };
  const monday = new Date(day + "T00:00:00Z");
  monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
  const sunday = new Date(monday);
  sunday.setUTCDate(sunday.getUTCDate() + 6);
  return { from: monday.toISOString().slice(0, 10), to: sunday.toISOString().slice(0, 10) };
}
