"use client";
import { useState, type ReactNode } from "react";
import { Money } from "./ui";
const HUES = ["var(--m1)", "var(--m2)", "var(--m3)", "var(--m4)"];
type Bar = { key: string; label: string; tick?: string; value: number; was?: number };
/** Столбцы одной величины: один цвет, ось от нуля, подсказка по наведению, касанию и клавишам, под графиком таблица. */
export function Columns({ bars, format, title, valueName, tableLabel, names }: { names?: [string, string]; bars: Bar[]; format: (v: number) => string; title: string; valueName: string; tableLabel: string }) {
  const [on, setOn] = useState<number | null>(null);
  const max = Math.max(1, ...bars.flatMap((b) => [b.value, b.was ?? 0]));
  const pow = 10 ** Math.floor(Math.log10(max)), top = [1, 2, 2.5, 5, 10].map((k) => k * pow).find((v) => v >= max)!;
  const cur = on === null ? null : bars[on];
  return <figure className="chart" aria-label={title}>{names && <div className="keys">{names.map((n, i) => <span key={n}><i className="dot" style={{ background: i ? "var(--ghost)" : "var(--m1)" }} />{n}</span>)}</div>}<div className="plot" onPointerLeave={() => setOn(null)}>
    <div className="gridline" style={{ bottom: "100%" }}><small className="num">{format(top)}</small></div><div className="gridline" style={{ bottom: "50%" }}><small className="num">{top / 2 % 1 ? "" : format(top / 2)}</small></div>
    <div className="cols">{bars.map((b, i) => <button type="button" key={b.key} aria-label={`${b.label}: ${format(b.value)}`} aria-pressed={on === i} onPointerEnter={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)} onClick={() => setOn(i)}>{b.was !== undefined && <i className="was" style={{ height: `${(Math.max(0, b.was) / top) * 100}%` }} />}<i style={{ height: `${(Math.max(0, b.value) / top) * 100}%` }} /></button>)}</div>
    {cur && <div className="tip" role="status" style={{ left: `clamp(70px, ${((on! + 0.5) / bars.length) * 100}%, calc(100% - 70px))` }}><strong className="num">{format(cur.value)}</strong><small>{cur.label}</small>{names && cur.was !== undefined && <small>{names[1]}: <span className="num">{format(cur.was)}</span></small>}</div>}</div>
    <div className="ticks" aria-hidden>{bars.map((b) => <small key={b.key}>{b.tick}</small>)}</div>
    <details className="more"><summary><small>{tableLabel}</small></summary><div className="scroll"><table><thead><tr><th>{title}</th><th className="r">{valueName}</th>{names && <th className="r">{names[1]}</th>}</tr></thead><tbody>{bars.map((b) => <tr key={b.key}><td>{b.label}</td><td className="r num">{format(b.value)}</td>{names && <td className="r num">{b.was === undefined ? "" : format(b.was)}</td>}</tr>)}</tbody></table></div></details></figure>;
}
export function Breakdown({ title, rows, hint }: { title: string; rows: { name: string; note?: string; value: number; text: ReactNode }[]; hint?: string }) {
  if (!rows.length) return null;
  const max = Math.max(1, ...rows.map((r) => r.value));
  return <section className="card stack tight"><h2>{title}</h2>{hint && <small>{hint}</small>}<ul className="hbars">{rows.map((r) => <li key={r.name}><span>{r.name}{r.note && <small> {r.note}</small>}</span><strong className="num">{r.text}</strong><div className="track2"><i style={{ width: `${(Math.max(0, r.value) / max) * 100}%` }} /></div></li>)}</ul></section>;
}
/** Полукруг с долями способов оплаты. Больше трёх способов: остальные складываются в «Другое». Возвраты в минусе на дуге не видны, но стоят в списке. */
export function Gauge({ total, label, empty, other, parts, children }: { total: number; label: string; empty: string; other: string; parts: { name: string; value: number }[]; children?: ReactNode }) {
  const rest = parts.slice(3), list = rest.length > 1 ? [...parts.slice(0, 3), { name: other, value: rest.reduce((x, p) => x + p.value, 0) }] : parts;
  const sum = list.reduce((x, p) => x + Math.max(0, p.value), 0), arc = "M16 98A84 84 0 0 1 184 98", L = Math.PI * 84;
  const parted = list.map((p, i) => ({ ...p, color: HUES[i], len: sum ? (Math.max(0, p.value) / sum) * L : 0 })).filter((p) => p.len > 0), gap = parted.length > 1 ? 5 : 0;
  return <><div className="gauge"><svg viewBox="0 0 200 108" fill="none" strokeWidth="13" aria-hidden>{sum === 0 && <path d={arc} stroke="var(--quiet-soft)" />}
    {parted.map((p, i) => <path key={p.name} d={arc} stroke={p.color} strokeDasharray={`${Math.max(2, p.len - gap)} ${L * 2}`} strokeDashoffset={-(parted.slice(0, i).reduce((x, q) => x + q.len, 0) + gap / 2)} />)}</svg>
    <div><b><Money v={total} /></b><small>{label}</small></div></div>
    <ul className="legend">{list.length === 0 && <li className="muted">{empty}</li>}{list.map((p, i) => <li key={p.name}><span><i className="dot" style={{ background: HUES[i] }} /><span className="cut">{p.name}</span></span><strong><Money v={p.value} /></strong></li>)}{children}</ul></>;
}
