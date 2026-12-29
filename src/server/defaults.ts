import type { Tx } from "./db";

// Готовые значения для новой автомойки. Цены примерные, владелец меняет их в мастере запуска.
const TYPES = [["Легковая", "Жеңіл көлік"], ["Кроссовер", "Кроссовер"], ["Джип", "Джип"], ["Минивэн", "Минивэн"]] as const;
const SERVICES = [
  ["Кузов", "Шанақ", "main", [2000, 2500, 3000, 3500], 30],
  ["Салон", "Салон", "main", [2000, 2500, 3000, 3500], 30],
  ["Комплекс", "Кешен", "main", [3500, 4500, 5500, 6500], 60],
  ["Мойка двигателя", "Қозғалтқышты жуу", "extra", [3000, 3000, 3500, 3500], 20],
  ["Воск", "Балауыз", "extra", [1000, 1000, 1500, 1500], 10],
  ["Чернение шин", "Шинаны қарайту", "extra", [500, 500, 700, 700], 5],
] as const;
const METHODS = [["Наличные", "Қолма-қол", true], ["Kaspi", "Kaspi", false], ["Карта", "Карта", false]] as const;

export async function createDefaults(tx: Tx, companyId: string, companyName: string) {
  const c = companyId;
  const [branch] = await tx`insert into branches(company_id, name) values (${c}, ${companyName}) returning id`;
  for (let i = 1; i <= 2; i++) await tx`insert into boxes(company_id, branch_id, name, sort) values (${c}, ${branch!.id}, ${`Бокс ${i}`}, ${i})`;
  const typeIds: string[] = [];
  for (const [i, [name, kk]] of TYPES.entries()) {
    const [r] = await tx`insert into vehicle_types(company_id, name, name_kk, sort) values (${c}, ${name}, ${kk}, ${i}) returning id`;
    typeIds.push(r!.id);
  }
  for (const [i, [name, kk, kind, prices, dur]] of SERVICES.entries()) {
    const [s] = await tx`insert into services(company_id, name, name_kk, kind, sort) values (${c}, ${name}, ${kk}, ${kind}, ${i}) returning id`;
    for (const [t, typeId] of typeIds.entries())
      await tx`insert into service_prices(company_id, service_id, vehicle_type_id, price, duration_min) values (${c}, ${s!.id}, ${typeId}, ${prices[t]! * 100}, ${dur})`;
  }
  for (const [i, [name, kk, cash]] of METHODS.entries())
    await tx`insert into payment_methods(company_id, name, name_kk, is_cash, sort) values (${c}, ${name}, ${kk}, ${cash}, ${i})`;
  await tx`insert into pay_schemes(company_id, name, percent_bp, shift_rate) values
    (${c}, 'Процент 30%', 3000, 0), (${c}, 'Ставка за смену', 0, 800000), (${c}, 'Ставка + 20%', 2000, 400000)`;
  await tx`select app.seed_stage3(${c})`;
}
