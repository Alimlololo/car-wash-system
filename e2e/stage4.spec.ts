import { expect, test, type Page } from "@playwright/test";
import { makeCompany, platform, resetDb, staff, type Client } from "../tests/helpers";

const plus = (n: number) => new Date(Date.now() + 5 * 36e5 + n * 864e5).toISOString().slice(0, 10);
test("тарифы, подписки, панель платформы и филиалы", async ({ page, browser }) => {
  const errors: string[] = [];
  const shot = (p: Page, name: string) => p.screenshot({ path: `e2e/shots/s4-${name}.png`, fullPage: true });
  const signIn = async (p: Page, c: Client) => { p.on("pageerror", (e) => errors.push(e.message)); const [name, value] = c.cookie.split("="); await p.context().addCookies([{ name: name!, value: value!, url: "http://localhost:3100" }]); };
  await resetDb();
  const P = await platform(), A = await makeCompany(P, "Аквамарин", "+77010000001"); await makeCompany(P, "Блеск", "+77010000002");
  await A.owner.ok("POST", "/settings/setup-done"); await staff(A.owner, "Данияр", "washer", A.settings.schemes[0].id);
  await P.ok("PUT", `/platform/companies/${A.id}/subscription`, { planId: null, paidUntil: plus(-8), reason: "Проверка" });

  // Срок закончился: владелец видит данные, но не меняет их.
  const owner = await (await browser.newContext()).newPage(); await signIn(owner, A.owner);
  await owner.goto("/orders"); await expect(owner.getByText(/^Подписка приостановлена/)).toBeVisible(); await shot(owner, "01-expired");

  await signIn(page, P); await page.goto("/platform"); await expect(page.getByRole("link", { name: /Блеск/ })).toBeVisible(); await shot(page, "02-platform");
  await page.getByRole("button", { name: "Тарифы" }).click(); await expect(page.getByLabel("Название").nth(1)).toHaveValue("Сеть"); await page.getByLabel("Цена за филиал в месяц, ₸").nth(1).fill("14000"); await page.getByRole("button", { name: "Сохранить" }).click(); await expect(page.getByText("Сохранено")).toBeVisible(); await shot(page, "03-plans");
  await page.getByRole("button", { name: "Автомойки" }).click(); await page.getByRole("link", { name: /Аквамарин/ }).click();
  await page.getByRole("button", { name: "Отметить оплату" }).click(); const dlg = page.getByRole("dialog"); await dlg.getByLabel("Тариф").selectOption({ label: "Сеть" }); await dlg.getByLabel("Месяцев").selectOption("3"); await expect(dlg.getByLabel("Сумма, ₸")).toHaveValue(/^42\s?000$/); await shot(page, "04-pay"); await dlg.getByRole("button", { name: /Отметить оплату/ }).click();
  await expect(page.getByText("Активна")).toBeVisible(); await shot(page, "05-company");

  await owner.goto("/settings"); await expect(owner.getByText(/^Подписка приостановлена/)).toHaveCount(0); await owner.getByRole("button", { name: "Филиалы" }).click(); await owner.getByRole("button", { name: "Добавить филиал" }).click(); await owner.getByLabel("Название филиала").fill("Мойка на Абая"); await owner.getByRole("button", { name: "Сохранить" }).click();
  await expect(owner.locator("main").getByText("Мойка на Абая")).toBeVisible(); await shot(owner, "06-branches");
  const pick = owner.locator(".top .branch"); await expect(pick).toBeVisible();
  await Promise.all([owner.waitForEvent("load"), pick.selectOption({ label: "Мойка на Абая" })]); await expect(owner.locator(".top .branch option:checked")).toHaveText("Мойка на Абая");
  await owner.goto("/orders/new"); await owner.getByRole("button", { name: "Легковая" }).click(); await expect(owner.getByText("Данияр")).toHaveCount(0); await shot(owner, "07-order");
  await owner.goto("/report"); await expect(owner.getByLabel("Филиал").last()).toHaveValue(""); await owner.locator("main").getByLabel("Филиал").selectOption({ label: "Мойка на Абая" }); await shot(owner, "08-report");
  await owner.goto("/team"); await owner.getByRole("button", { name: "Добавить сотрудника" }).click(); await expect(owner.getByRole("dialog").getByLabel("Филиал")).toBeVisible(); await shot(owner, "09-employee");
  await owner.goto("/settings?s=subscription"); await expect(owner.getByText("Оплаты подписки")).toBeVisible(); await shot(owner, "10-subscription");
  await P.ok("PUT", `/platform/companies/${A.id}/subscription`, { planId: null, paidUntil: plus(3), reason: "Проверка" });

  for (const [src, paths] of [[owner, ["/", "/orders", "/settings", "/expenses", "/report", "/analytics"]], [page, ["/platform", `/platform/${A.id}`]]] as const) {
    const mob = await (await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, storageState: await src.context().storageState() })).newPage(); mob.on("pageerror", (e) => errors.push(e.message));
    for (const path of paths) { await mob.goto(path); await expect(mob.locator("main button, main a").first()).toBeVisible(); await mob.waitForTimeout(300); expect(await mob.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `горизонтальная прокрутка на ${path}`).toBe(true); await shot(mob, `m${path.slice(1, 9).replace("/", "") || "home"}${path.length > 20 ? "-card" : ""}`); }
  }
  expect(errors).toEqual([]);
});
