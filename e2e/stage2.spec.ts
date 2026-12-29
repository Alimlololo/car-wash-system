import { expect, test } from "@playwright/test";
import { makeCompany, platform, resetDb, staff } from "../tests/helpers";

test("брони, клиент, график и касса", async ({ page, browser }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const shot = (name: string, p = page) => p.screenshot({ path: `e2e/shots/s2-${name}.png`, fullPage: true });
  await resetDb();
  const A = await makeCompany(await platform(), "Аквамарин", "+77010000001");
  await staff(A.owner, "Данияр", "washer", A.settings.schemes[0].id, "+77010000011");
  const admin = await staff(A.owner, "Айгерим", "admin", null, "+77010000012");
  await A.owner.ok("PUT", "/settings/company", { companyName: "Аквамарин", timezone: "Asia/Almaty", dayStartMinutes: 0, branch: { id: A.settings.branches[0].id, name: "Центр", address: "", openTime: "00:00", closeTime: "00:00" } });
  await page.goto("/login"); await page.getByLabel("Телефон").fill("+77010000012"); await page.getByLabel("Пароль").fill(admin.password); await page.getByRole("button", { name: "Войти" }).click();

  // Бронь на завтра и отказ при пересечении.
  await page.getByRole("link", { name: "Брони", exact: true }).click(); await page.getByRole("button", { name: "Позже" }).click();
  const book = async (at: string, plate: string) => {
    await page.getByRole("button", { name: `Бокс 1, ${at}` }).click();
    const d = page.getByRole("dialog");
    await d.getByLabel("Госномер или телефон").fill(plate); await d.getByLabel("Имя").fill("Асель"); await d.getByLabel("Телефон", { exact: true }).fill(`8701222${plate.slice(0, 3)}4`);
    await d.getByLabel("Клиент согласен на хранение своих данных").check();
    await d.getByRole("button", { name: "Легковая" }).click(); await d.getByRole("button", { name: /^Комплекс/ }).click();
    if (plate === "555AAA05") await shot("01-form");
    await d.getByRole("button", { name: /^Сохранить/ }).click();
  };
  await book("10:00", "555AAA05"); await expect(page.locator(".bk")).toHaveCount(1); await expect(page.locator(".bk")).toContainText("10:00 555AAA05");
  await book("09:30", "777BBB05"); await expect(page.getByText("Это время в боксе уже занято")).toBeVisible(); await page.getByRole("button", { name: "Закрыть" }).click();
  await shot("02-day");
  await page.getByRole("button", { name: "Неделя" }).click(); await shot("03-week"); await page.getByRole("button", { name: "День" }).click();
  await page.locator(".bk").click(); await shot("04-card"); await page.getByRole("button", { name: "Приехал, создать заказ" }).click();
  await expect(page.getByRole("heading", { name: "Заказ № 1" })).toBeVisible();

  // Касса: без смены наличные не принять, затем полный цикл с расхождением.
  await page.getByRole("button", { name: "Принять оплату" }).click(); await page.getByLabel("Наличные, ₸").fill("1000"); await page.getByRole("dialog").getByRole("button", { name: /^Принять оплату/ }).click();
  await expect(page.getByText("Для наличных откройте смену")).toBeVisible(); await page.getByRole("button", { name: "Закрыть" }).click();
  await page.getByRole("link", { name: "Касса" }).click(); await page.getByLabel("Наличные на начало, ₸").fill("5000"); await page.getByRole("button", { name: "Открыть смену" }).click();
  await page.getByRole("button", { name: "Внести" }).click(); await page.getByLabel("Сумма, ₸").fill("2000"); await page.getByLabel("Причина").fill("Размен"); await page.getByRole("dialog").getByRole("button", { name: "Внести" }).click();
  await page.getByRole("button", { name: "Выдать аванс" }).click(); await page.getByLabel("Сотрудник").selectOption({ label: "Данияр" }); await page.getByLabel("Сумма, ₸").fill("1500"); await page.getByRole("dialog").getByRole("button", { name: "Выдать аванс" }).click();
  await expect(page.locator(".hero .big")).toHaveText("5 500 ₸"); await shot("05-cash");
  await page.getByRole("button", { name: "Закрыть смену" }).click(); const d = page.getByRole("dialog"); await d.getByLabel("Наличных по факту, ₸").fill("5400");
  await expect(d.getByRole("button", { name: "Закрыть смену" })).toBeDisabled(); await d.getByLabel("Причина расхождения").fill("Ошибка сдачи"); await shot("06-close"); await d.getByRole("button", { name: "Закрыть смену" }).click();
  await expect(page.getByText("Расхождение")).toBeVisible();

  // График: план на сегодня, приход и уход.
  await page.getByRole("link", { name: "Смена", exact: true }).click(); await page.getByRole("link", { name: "График смен" }).click();
  await page.getByRole("row", { name: /Данияр/ }).getByRole("button").first().click(); await page.getByRole("button", { name: "Сохранить" }).click();
  await expect(page.getByText("09:00–21:00")).toBeVisible(); await shot("07-schedule");
  await page.goto("/team"); await page.getByLabel("Данияр").click(); await page.getByRole("button", { name: "Отметить уход" }).click(); await expect(page.getByText(/ушёл в/)).toBeVisible(); await shot("08-team");

  // Клиент по ссылке отзывает согласие, владелец удаляет данные.
  await page.getByRole("link", { name: "Клиенты" }).click(); await shot("09-clients"); await page.getByRole("link", { name: /Асель/ }).click();
  await page.getByRole("button", { name: "Ссылка для клиента" }).click(); await expect(page.locator(".qr")).toBeVisible(); await shot("10-qr");
  await page.getByRole("button", { name: "Закрыть" }).click(); await shot("11-client");
  const id = page.url().split("/").pop();
  const { token } = await A.owner.ok("POST", `/clients/${id}/link`);
  const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  const c = await phone.newPage(); c.on("pageerror", (e) => errors.push(e.message));
  await c.goto(`/consent#${token}`); await expect(c.getByLabel("Согласен на сбор и хранение моих данных")).toBeChecked(); await shot("12-consent", c);
  await c.getByLabel("Согласен на сбор и хранение моих данных").click(); await expect(c.getByText("Запрос на удаление данных принят.")).toBeVisible();
  await page.reload(); await expect(page.getByText(/Клиент отозвал согласие. Удалите/)).toBeVisible();

  const mctx = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, storageState: await page.context().storageState() });
  const mob = await mctx.newPage(); mob.on("pageerror", (e) => errors.push(e.message));
  for (const path of ["/", "/bookings", "/cash", "/clients", `/clients/${id}`, "/schedule", "/team", "/more"]) {
    await mob.goto(path); await expect(mob.locator("main h1, main h2, main li").first()).toBeVisible(); await mob.waitForTimeout(400);
    expect(await mob.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `горизонтальная прокрутка на ${path}`).toBe(true);
    await mob.screenshot({ path: `e2e/shots/s2-m${path.split("/")[1] || "board"}${path.split("/").length > 2 ? "-card" : ""}.png` });
  }
  expect(errors).toEqual([]);
});
