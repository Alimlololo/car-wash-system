import { describe, expect, it } from "vitest";
import { allocate, roundToTenge } from "../src/lib/money";
import { calcOrderPay } from "../src/lib/payroll";
import { normalizePhone, normalizePlate } from "../src/lib/normalize";

const w = (employeeId: string, percentBp: number, rates = {}, shareBp: number | null = null) => ({ employeeId, shareBp, scheme: { name: "", percentBp, rates } });
const one = [{ serviceId: "s", price: 500000 }];

describe("зарплата по заказу", () => {
  it("5000 − 500, мойщики 30% и 40%, после скидки, поровну: 675 и 900, остаток 2925", () => {
    const r = calcOrderPay({ items: one, discount: 50000, payBase: "after", split: "equal", workers: [w("a", 3000), w("b", 4000)] });
    expect(r).toEqual([{ employeeId: "a", share: 225000, pay: 67500 }, { employeeId: "b", share: 225000, pay: 90000 }]);
    expect(450000 - r.reduce((a, x) => a + x.pay, 0)).toBe(292500);
  });
  it("тот же заказ с расчётом до скидки: 750 и 1000", () => {
    const r = calcOrderPay({ items: one, discount: 50000, payBase: "before", split: "equal", workers: [w("a", 3000), w("b", 4000)] });
    expect(r.map((x) => x.pay)).toEqual([75000, 100000]);
  });
  it("разные проценты по услугам, скидка делится пропорционально цене", () => {
    const r = calcOrderPay({
      items: [{ serviceId: "body", price: 300000 }, { serviceId: "salon", price: 200000 }], discount: 50000, payBase: "after", split: "equal",
      workers: [w("a", 3000, { salon: 5000 })],
    });
    expect(r[0]!.pay).toBe(81000 + 90000); // 2700 × 30% + 1800 × 50%
  });
  it("ручное деление 70/30", () => {
    const r = calcOrderPay({ items: one, discount: 0, payBase: "after", split: "manual", workers: [w("a", 3000, {}, 7000), w("b", 3000, {}, 3000)] });
    expect(r.map((x) => x.pay)).toEqual([105000, 45000]);
  });
  it("деление без остатка: сумма долей всегда равна базе", () => {
    expect(allocate(100000, [1, 1, 1])).toEqual([33400, 33300, 33300]);
    expect(allocate(0, [1, 2])).toEqual([0, 0]);
    for (let n = 1; n < 200; n++) expect(allocate(n * 100, [3, 0, 7, 11]).reduce((a, b) => a + b)).toBe(n * 100);
  });
  it("половина тенге округляется вверх", () => {
    expect(roundToTenge(50n, 1n)).toBe(100);
    expect(roundToTenge(49n, 1n)).toBe(0);
  });
});
describe("телефон и госномер", () => {
  it("приводятся к одному виду", () => {
    expect(["8 701 123 45 67", "+7 (701) 123-45-67", "7011234567"].map(normalizePhone)).toEqual(Array(3).fill("+77011234567"));
    expect(normalizePhone("123")).toBeNull();
    expect(normalizePlate("123 авс 02")).toBe("123ABC02");
  });
});
