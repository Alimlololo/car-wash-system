import { expect, test } from "@playwright/test";
import { makeCompany, platform, resetDb, uuid } from "../tests/helpers";

test("поиск, быстрые ссылки, тема и ширина экранов", async ({ page, browser }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await resetDb();
  const A = await makeCompany(await platform(), "Аквамарин", "+77010000001"), s = A.settings;
  await A.owner.ok("POST", "/settings/setup-done");
  const o = await A.owner.ok("POST", "/orders", { requestId: uuid(), vehicleTypeId: s.types[2].id, serviceIds: [s.services[2].id], workers: [], boxId: s.boxes[0].id, start: true, client: { name: "Асель", phone: "87012223344", plate: "555AAA05", consent: true } });
  const [name, value] = A.owner.cookie.split("="), cookie = { name: name!, value: value!, url: "http://localhost:3100" };
  await page.context().addCookies([cookie]);

  // Свободный бокс открывает новый заказ с уже выбранным боксом, занятый подписан.
  await page.goto("/"); await expect(page.locator(".box.on")).toHaveCount(1); await page.getByRole("link", { name: "Поставить машину" }).click();
  await expect(page.getByRole("button", { name: "Бокс 2" })).toHaveAttribute("aria-pressed", "true"); await expect(page.getByRole("button", { name: "Бокс 1" })).toContainText("занят");
  // Услугу можно отметить до выбора авто, цена появляется после выбора.
  await page.getByRole("button", { name: /^Комплекс/ }).click(); await expect(page.locator(".sum .big")).toHaveText("0 ₸"); await page.getByRole("button", { name: "Легковая" }).click(); await expect(page.locator(".sum .big")).toHaveText("3 500 ₸");

  await page.getByLabel("Быстрый поиск").fill("555AAA"); await page.locator(".find .pop").getByRole("link", { name: /№/ }).click(); await expect(page).toHaveURL(new RegExp(o.id));
  await page.getByLabel("Быстрый поиск").fill("555AAA05"); await page.keyboard.press("Enter"); await expect(page).toHaveURL(/orders\?q=/); await expect(page.locator(".orders a")).toHaveCount(1);
  await page.goto("/bookings?new=1"); await expect(page.getByRole("dialog", { name: "Новая бронь" })).toBeVisible();
  await page.goto("/expenses?new=1"); await expect(page.getByRole("dialog", { name: "Добавить расход" })).toBeVisible();
  await page.goto("/"); await page.locator(".user summary").click(); await page.getByRole("button", { name: "Тёмная тема" }).click(); await page.reload(); await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await Promise.all((["ru", "kk"] as const).flatMap((l) => [375, 768, 1440].map(async (width) => {
    const ctx = await browser.newContext({ viewport: { width, height: 850 } }); await ctx.addCookies([cookie]); await ctx.addInitScript((x) => localStorage.setItem("locale", x), l);
    const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(e.message));
    for (const path of ["/", "/orders/new", "/orders", `/orders/${o.id}`, "/bookings", "/cash", "/report", "/analytics", "/clients", "/expenses", "/team", "/schedule", "/settings", "/more"]) {
      await p.goto(path); await expect(p.locator("main h1").first()).toBeVisible();
      expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `горизонтальная прокрутка: ${path}, ${width}, ${l}`).toBe(true);
    }
    await ctx.close();
  })));
  expect(errors).toEqual([]);
});
