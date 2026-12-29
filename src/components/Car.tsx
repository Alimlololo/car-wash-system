type Shape = { body: string; glass: string; wheels: [number, number]; r: number; extra?: string };
const SHAPES: Record<"sedan" | "crossover" | "jeep" | "van", Shape> = {
  sedan: { body: "M9 53c0-7 4-11 13-12.500l24-3.500C58 26 71 19.500 93 19.500c22 0 35 6 49 17.500l31 4.500c13 2 18 6.500 18 14.500 0 5-2 7-6 7H16c-5 0-7-2.500-7-6z",
    glass: "M57 37c8-7.500 17-11.500 32-12v12zM95 25c17 0 27 4.500 37 12H95z", wheels: [47, 153], r: 13 },
  crossover: { body: "M9 50c0-9 3-14 10-16L31 19c4-5 9-7 17-7h48c15 0 25 5 40 19l37 5c13 2 18 7 18 15v5c0 5-2 7-6 7H16c-5 0-7-2.500-7-6z",
    glass: "M32 31l8-9c2-3 5-4 9-4h12v13zM67 18h24v13H67zM97 18c11 .500 18 4 28 13H97z", wheels: [47, 153], r: 15 },
  jeep: { body: "M15 14c0-4 2-6 6-6h100c5 0 8 2 10 6l9 18 40 4c8 1 11 5 11 12v8c0 5-2 7-6 7H20c-4 0-6-2-6-6z",
    glass: "M24 15h27v17H24zM57 15h28v17H57zM91 15h27c2 0 3 .600 4 2l7 15H91z", wheels: [48, 153], r: 16, extra: "M5 28a4 4 0 0 1 8 0v18a4 4 0 0 1-8 0zM30 3.500h82a1.700 1.700 0 0 1 0 3.400H30a1.700 1.700 0 0 1 0-3.400z" },
  van: { body: "M9 18c0-6 4-9 10-9h88c17 0 27 5 41 19l9 8 21 5c9 2 13 7 13 14 0 6-2 8-6 8H16c-5 0-7-2.500-7-6z",
    glass: "M18 16h30v17H18zM54 16h32v17H54zM92 16h16c13 .500 21 5 33 17H92z", wheels: [46, 154], r: 14 },
};
/** Силуэт подбирается по названию типа авто, которое задаёт владелец. Незнакомое название получает седан. */
const shapeOf = (name: string) => /джип|внедорож|suv|жол талғамайтын/i.test(name) ? "jeep" : /кросс|cross/i.test(name) ? "crossover" : /мин|бус|фург|van|газель|груз|жүк/i.test(name) ? "van" : "sedan";
export function Car({ type, className = "" }: { type: string; className?: string }) {
  const s = SHAPES[shapeOf(type)];
  return <svg className={`car ${className}`} viewBox="0 0 200 80" aria-hidden>
    {s.extra && <path className="car-dark" d={s.extra} />}<path className="car-body" d={s.body} /><path className="car-glass" d={s.glass} />
    <path className="car-line" d="M16 49h168" /><rect className="car-light" x="180" y="46" width="9" height="5" rx="2.500" /><rect className="car-tail" x="11" y="45" width="5" height="7" rx="2" />
    {s.wheels.map((x) => <g key={x}><circle className="car-arch" cx={x} cy={79 - s.r} r={s.r + 3} /><circle className="car-dark" cx={x} cy={79 - s.r} r={s.r} /><circle className="car-rim" cx={x} cy={79 - s.r} r={s.r * 0.5} /></g>)}</svg>;
}
