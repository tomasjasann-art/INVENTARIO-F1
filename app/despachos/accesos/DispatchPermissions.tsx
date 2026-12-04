"use client";

import { useState } from "react";
import Link from "next/link";
import F1Header from "../../F1Header";
import "../dispatch.css";

export default function DispatchPermissions({ name, signOut }: { name: string; signOut: string }) {
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);

  return <div className="f1-portal">
    <F1Header title="Accesos de Despachos" name={name} role="ADMINISTRADOR" signOut={signOut} />
    <main className="dispatch-main">
      <Link href="/despachos">Volver a Programación de Despachos</Link>
      <h1>Accesos de Despachos</h1>
      <section className="dispatch-panel dispatch-permissions">
        <p>Usa una cuenta activa de Logística F1 con el rol Solo lectura.</p>
        <form onSubmit={async event => {
          event.preventDefault();
          const form = event.currentTarget;
          const values = new FormData(form);
          const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
          const enabled = button?.value !== "revoke";
          setBusy(true);
          setFeedback(null);
          try {
            const response = await fetch("/api/dispatches?warehouse", { method: "POST", headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ username: values.get("username"), permission: values.get("permission"), enabled }) });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || "No se pudo guardar el permiso.");
            setFeedback({ text: enabled ? "Permiso habilitado." : "Permiso retirado si estaba asignado.", error: false });
          } catch (error) { setFeedback({ text: (error as Error).message, error: true }); }
          finally { setBusy(false); }
        }}>
          <div className="dispatch-inputs">
            <label>Usuario<input name="username" required maxLength={100} autoComplete="off" /></label>
            <label>Permiso<select name="permission"><option value="ALMACEN">Almacén</option><option value="TRANSPORTE">Transporte / responsable de envío</option></select></label>
          </div>
          <div className="dispatch-actions">
            <button className="dispatch-primary" value="grant" disabled={busy}>Habilitar permiso</button>
            <button value="revoke" disabled={busy}>Retirar permiso</button>
          </div>
        </form>
        {feedback && <p className={feedback.error ? "dispatch-error" : "dispatch-feedback"} role={feedback.error ? "alert" : "status"}>{feedback.text}</p>}
      </section>
    </main>
  </div>;
}
