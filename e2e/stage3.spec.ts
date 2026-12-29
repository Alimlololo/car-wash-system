import { expect, test } from "@playwright/test";
import { makeCompany, platform, resetDb, staff, uuid } from "../tests/helpers";

test("расходы, аналитика, Excel и WhatsApp", async ({ page, browser }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (name: string) => page.screenshot({ path: `e2e/shots/s3-${name}.png`, fullPage: true });
  await resetDb();
  const A = await makeCompany(await platform(), "Аквамарин", "+77010000001"), s = A.settings;
  await A.owner.ok("POST", "/settings/setup-done");
  const w = await staff(A.owner, "Данияр", "washer", s.schemes.find((x: any) => x.name === "Процент 30%").id);
  for (const [i, sv] of ["Комплекс", "Кузов", "Салон"].entries()) {
    const o = await A.owner.ok("POST", "/orders", { requestId: uuid(), vehicleTypeId: s.types[i].id, serviceIds: [s.services.find((x: any) => x.name === sv).id], workers: [{ employeeId: w.id }], client: i ? {} : { name: "Асель", phone: "87012223344", plate: "555AAA05", consent: true } });
    await A.owner.ok("POST", `/orders/${o.id}/status`, { status: "ready" });
    await A.owner.ok("POST", `/orders/${o.id}/payments`, { parts: [{ requestId: uuid(), methodId: s.methods[1].id, amount: 100000 }] });
  }
  // Телефон владельца уже сменил пароль в makeCompany, поэтому вход через сохранённую сессию.
  const [name, value] = A.owner.cookie.split("=");
  await page.context().addCookies([{ name: name!, value: value!, url: "http://localhost:3100" }]);

  await page.goto("/expenses"); await page.getByRole("button", { name: "Добавить расход" }).click();
  await page.getByRole("button", { name: "Химия" }).click(); await page.getByLabel("Сумма, ₸").fill("1500"); await shot("01-add"); await page.getByRole("button", { name: /^Сохранить/ }).click();
  await expect(page.locator(".big")).toHaveText("1 500 ₸"); await shot("02-expenses");

  // Выручка 3500 + 2500 + 3000 = 9000, зарплата 30% = 2700, расходы 1500, прибыль 4800.
  await page.getByRole("link", { name: "Аналитика" }).click(); await expect(page.getByText("4 800 ₸").first()).toBeVisible();
  await page.locator(".cols button").last().hover(); await expect(page.locator(".tip")).toBeVisible(); await shot("03-analytics");
  const dl = page.waitForEvent("download"); await page.getByRole("link", { name: "Скачать Excel" }).click(); await (await dl).saveAs("e2e/shots/report.xlsx");

  await page.getByRole("link", { name: "Клиенты" }).click(); await page.getByRole("link", { name: /Асель/ }).click(); await page.getByRole("button", { name: "Написать в WhatsApp" }).click();
  await expect(page.getByLabel("Текст сообщения")).toHaveValue("Здравствуйте, Асель! Ваша машина 555AAA05 готова. Ждём вас, Аквамарин."); await shot("04-message");
  // Ответ WhatsApp подменяем: проверяем только адрес ссылки. Номер выдуманный.
  await page.context().route("https://wa.me/**", (r) => r.fulfill({ body: "wa" }));
  const popup = page.waitForEvent("popup"); await page.getByRole("button", { name: "Открыть WhatsApp" }).click(); const pop = await popup; await pop.waitForURL(/wa\.me\/77012223344\?text=/); await pop.close();
  await page.getByRole("button", { name: "Клиент согласен на рассылку" }).click(); await expect(page.getByRole("button", { name: "Отписать от рассылки" })).toBeVisible(); await shot("05-client");
  await page.getByRole("link", { name: "Клиенты" }).click(); await page.getByRole("button", { name: "Рассылка" }).click(); await page.getByRole("button", { name: "Написать в WhatsApp" }).click(); await expect(page.getByLabel("Текст сообщения")).toHaveValue(/Давно вас не видели/); await shot("06-mailing");
  await page.getByRole("button", { name: "Закрыть" }).click();
  await page.goto("/settings"); await page.getByRole("button", { name: "Шаблоны сообщений" }).click(); await expect(page.getByLabel("Текст на русском").first()).toBeVisible(); await shot("07-templates");

  const mctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, storageState: await page.context().storageState() });
  const mob = await mctx.newPage(); mob.on("pageerror", (e) => errors.push(e.message));
  for (const path of ["/expenses", "/analytics", "/clients", "/more", "/settings"]) {
    await mob.goto(path); await expect(mob.locator("main h1, main h2, main li").first()).toBeVisible(); await mob.waitForTimeout(400);
    expect(await mob.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `горизонтальная прокрутка на ${path}`).toBe(true);
    await mob.screenshot({ path: `e2e/shots/s3-m${path.slice(1)}.png`, fullPage: true });
  }
  expect(errors).toEqual([]);
});
