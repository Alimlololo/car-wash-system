"use client";
import { useState } from "react";
import { api } from "@/lib/client";
import { useMember } from "./Shell";
import { Check, ErrorNote, Field, useAction, useT } from "./ui";
import type { Scheme } from "./types";
type E = { id: string; name: string; role: "owner" | "admin" | "washer"; scheme_id: string | null; branch_id: string | null; active: boolean };
export function EmployeeForm({ employee, schemes, onSaved }: { employee?: E; schemes: Scheme[]; onSaved: (id: string) => void }) {
  const { t } = useT();
  const { branches, currentBranchId } = useMember();
  const [f, setF] = useState({ branchId: employee?.branch_id ?? currentBranchId, name: employee?.name ?? "", role: employee?.role ?? "washer", schemeId: employee?.scheme_id ?? schemes.find((s) => s.active)?.id ?? "", active: employee?.active ?? true });
  const a = useAction();
  return <form className="stack" onSubmit={(e) => { e.preventDefault(); void a.run(async () => {
    const body = { ...f, schemeId: f.role === "washer" ? f.schemeId || null : employee?.scheme_id ?? null };
    const r = employee ? await api("PUT", `/staff/${employee.id}`, body) : await api("POST", "/staff", body);
    onSaved(employee?.id ?? r.id);
  }); }}>
    <Field label={t("empName")}>{(id) => <input id={id} required maxLength={100} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
    <Field label={t("role")}>{(id) => <select id={id} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as E["role"] })}>{(["washer", "admin", "owner"] as const).map((r) => <option key={r} value={r}>{t(`role_${r}`)}</option>)}</select>}</Field>
    {f.role !== "owner" && branches.length > 1 && <Field label={t("branch")}>{(id) => <select id={id} value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}>{!branches.some((b) => b.id === f.branchId) && <option value={f.branchId}>{t("branchClosed")}</option>}{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>}</Field>}
    {f.role === "washer" && <Field label={t("scheme")}>{(id) => <select id={id} value={f.schemeId} onChange={(e) => setF({ ...f, schemeId: e.target.value })}><option value="">{t("noScheme")}</option>{schemes.filter((s) => s.active || s.id === f.schemeId).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</Field>}
    {employee && <Check label={t("employeeActive")} checked={f.active} onChange={(active) => setF({ ...f, active })} />}
    <ErrorNote error={a.error} /><button className="primary" disabled={a.busy || !f.name.trim()}>{t("save")}</button></form>;
}
