import { expect, test } from "@playwright/test";
import { platform, resetDb } from "../tests/helpers";

const shot = (page: any, name: string) => page.screenshot({ path: `e2e/shots/${name}.png`, fullPage: true });
test("путь от создания автомойки до отчёта", async ({ page, browser }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await resetDb();
  await platform();
  const signIn = async (p: typeof page, phone: string, password: string, next?: string) => {
    await p.goto("/login");
    await p.getByLabel("Телефон").fill(phone); await p.getByLabel("Пароль").fill(password);
    await p.getByRole("button", { name: "Войти" }).click();
    if (next) { await p.getByLabel("Текущий пароль").fill(password); await p.getByLabel("Новый пароль, от 8 символов").fill(next); await p.getByRole("button", { name: "Сохранить" }).click(); }
  };
  await signIn(page, "+77000000001", "platform-pass-new");
  await page.getByRole("button", { name: "Новая автомойка" }).click();
  await page.getByLabel("Название автомойки").fill("Аквамарин"); await page.getByLabel("Имя владельца").fill("Ерлан"); await page.getByLabel("Телефон владельца").fill("8 701 000 00 01");
  await page.getByRole("button", { name: "Создать" }).click();
  const ownerPass = await page.locator(".secret").innerText();
  await shot(page, "01-platform");

  const ctx = await browser.newContext(); const owner = await ctx.newPage(); owner.on("pageerror", (e) => errors.push(e.message));
  await signIn(owner, "87010000001", ownerPass, "owner-pass-1");
  await expect(owner.getByText("Шаг 1 / 11")).toBeVisible();
  await shot(owner, "02-setup");
  for (let i = 1; i < 11; i++) {
    if (i === 6) { await owner.getByLabel("Комплекс, Легковая, Цена, ₸").fill("5000"); await shot(owner, "03-prices"); }
    await owner.getByRole("button", { name: "Дальше" }).click(); await expect(owner.getByText(`Шаг ${i + 1} / 11`)).toBeVisible();
    if (i === 7) {
      await owner.getByRole("button", { name: "+ Добавить строку" }).click();
      const last = owner.locator("fieldset").last(); await last.getByLabel("Название").fill("Процент 40%"); await last.getByLabel("Процент, %").first().fill("40");
      await shot(owner, "04-schemes");
    }
  }
  await owner.getByRole("button", { name: "Готово, начать работу" }).click();
  for (const [name, scheme] of [["Данияр", "Процент 30%"], ["Руслан", "Процент 40%"]] as const) {
    await owner.getByRole("button", { name: "Добавить сотрудника" }).click();
    await owner.getByLabel("Имя сотрудника").fill(name); await owner.getByLabel("Схема зарплаты").selectOption({ label: scheme });
    await owner.getByRole("button", { name: "Сохранить" }).click(); await expect(owner.getByRole("heading", { name })).toBeVisible();
    if (name === "Данияр") {
      await owner.getByRole("textbox", { name: "Телефон" }).fill("+77010000002"); await owner.getByRole("button", { name: "Дать доступ" }).click();
      (globalThis as any).washerPass = await owner.locator(".secret").innerText(); await owner.getByRole("button", { name: "Закрыть" }).click();
    }
    await owner.getByRole("link", { name: "Сотрудники" }).click();
  }
  await owner.getByLabel("Данияр").click(); await expect(owner.getByLabel("Данияр")).toBeChecked();
  await shot(owner, "05-team");

  await owner.getByRole("link", { name: "Касса" }).click(); await owner.getByLabel("Наличные на начало, ₸").fill("10000"); await owner.getByRole("button", { name: "Открыть смену" }).click(); await expect(owner.getByText("Должно быть в кассе")).toBeVisible();
  await owner.getByRole("navigation").getByRole("link", { name: "Новый заказ" }).click();
  await owner.getByLabel("Госномер или телефон").fill("123abc02");
  await owner.getByLabel("Клиент согласен на хранение своих данных").check();
  await owner.getByRole("button", { name: "Легковая" }).click(); await owner.getByRole("button", { name: /^Комплекс/ }).click();
  await owner.getByRole("button", { name: "Данияр" }).click(); await owner.getByRole("button", { name: "Руслан" }).click();
  await owner.getByLabel("Скидка", { exact: true }).fill("500"); await owner.getByLabel("Причина скидки").fill("Постоянный клиент");
  await owner.getByRole("button", { name: "Бокс 1" }).click();
  await expect(owner.locator(".sum .big")).toHaveText("4 500 ₸");
  await shot(owner, "06-new-order");
  await owner.getByRole("button", { name: "Сразу в мойку" }).click();
  await expect(owner.locator(".box.on")).toBeVisible();
  await owner.getByRole("navigation").getByRole("link", { name: "Новый заказ" }).click();
  await owner.getByRole("button", { name: "Джип" }).click(); await owner.getByRole("button", { name: /^Кузов/ }).click(); await owner.getByRole("button", { name: "В очередь" }).click();
  await expect(owner.locator(".queue").getByText("без номера")).toBeVisible();
  await shot(owner, "07-board");
  await owner.locator(".box.on").getByRole("button", { name: "Оплата" }).click();
  await owner.getByLabel("Наличные, ₸").fill("2000"); await owner.getByLabel("Kaspi, ₸").fill("1500"); await shot(owner, "08-pay");
  await owner.getByRole("button", { name: /^Принять оплату/ }).click();
  await expect(owner.locator(".box").getByText("Частично")).toBeVisible();
  await owner.locator(".box.on").getByRole("button", { name: "Готов" }).click();
  await expect(owner.getByText("Ждут оплаты сегодня")).toBeVisible();
  await owner.locator("section", { hasText: "Ждут оплаты сегодня" }).locator("a").first().click();
  await expect(owner.getByText("2 925 ₸")).toBeVisible(); await expect(owner.getByText("675 ₸")).toBeVisible(); await expect(owner.getByText("900 ₸", { exact: true })).toBeVisible();
  await shot(owner, "09-order");
  await owner.getByRole("link", { name: "Отчёт" }).click(); await expect(owner.getByText("Выручка").first()).toBeVisible(); await shot(owner, "10-report");
  await owner.goto("/audit"); await expect(owner.locator("main").getByText("Ерлан").first()).toBeVisible(); await shot(owner, "11-audit");

  const phone = await browser.newContext({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true, storageState: await ctx.storageState() });
  const mob = await phone.newPage(); mob.on("pageerror", (e) => errors.push(e.message));
  await mob.goto("/"); await mob.getByRole("button", { name: "Қаз" }).click(); await expect(mob.getByRole("heading", { name: /Кезек/ })).toBeVisible();
  for (const [path, name] of [["/", "board"], ["/orders/new", "new"], ["/orders", "orders"], ["/report", "report"], ["/settings", "settings"], ["/team", "team"], ["/more", "more"]] as const) {
    await mob.goto(path); await expect(mob.locator("main h1, main h2").first()).toBeVisible(); await mob.waitForTimeout(400);
    expect(await mob.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `горизонтальная прокрутка на ${path}`).toBe(true);
    await mob.screenshot({ path: `e2e/shots/m-${name}.png` });
  }
  const wctx = await browser.newContext({ viewport: { width: 390, height: 800 } }); const w = await wctx.newPage();
  await signIn(w, "+77010000002", (globalThis as any).washerPass, "washer-pass-1");
  await expect(w.getByText("Заработано сегодня")).toBeVisible(); await expect(w.getByText("675 ₸").first()).toBeVisible(); await shot(w, "12-washer");
  await w.goto("/report"); await expect(w).toHaveURL(/\/my/);
  expect(errors).toEqual([]);
});
