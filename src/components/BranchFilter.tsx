"use client";
import { useMember } from "./Shell";
import { useT } from "./ui";
/** Отбор отчёта по филиалу. Виден, только если филиалов несколько. */
export function BranchFilter({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  const { t } = useT();
  const { branches } = useMember();
  if (branches.length < 2) return null;
  return <select aria-label={t("branch")} style={{ width: "auto", maxWidth: 280 }} value={value} onChange={(e) => onChange(e.target.value)}><option value="">{t("allBranches")}</option>{branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>;
}
