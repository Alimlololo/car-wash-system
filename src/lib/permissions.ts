export type Role = "owner" | "admin" | "washer";
// Единственный список прав. Сервер проверяет его на каждый запрос, интерфейс только прячет лишнее.
export const PERMISSIONS = {
  "settings.read": ["owner", "admin"],
  "settings.write": ["owner"],
  "staff.read": ["owner"],
  "staff.write": ["owner"],
  "staff.list": ["owner", "admin"],
  "attendance.write": ["owner", "admin"],
  "payroll.write": ["owner"],
  "orders.read": ["owner", "admin"],
  "orders.write": ["owner", "admin"],
  "orders.fix": ["owner"],
  "payments.write": ["owner", "admin"],
  "clients.read": ["owner", "admin"],
  "clients.write": ["owner", "admin"],
  "clients.erase": ["owner"],
  "bookings.write": ["owner", "admin"],
  "schedule.write": ["owner", "admin"],
  "cash.write": ["owner", "admin"],
  "clients.export": ["owner"],
  "expenses.write": ["owner", "admin"],
  "analytics.read": ["owner"],
  "report.read": ["owner", "admin"],
  "audit.read": ["owner"],
  "my.read": ["owner", "admin", "washer"],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;
export const can = (role: Role, p: Permission) => (PERMISSIONS[p] as readonly Role[]).includes(role);

/** Модули, которые компания может отключить. Проверяются на сервере вместе с правом. */
export const MODULES = ["bookings", "cash", "schedule"] as const;
export type Module = (typeof MODULES)[number];
