export type Named = { id: string; name: string; name_kk: string; active: boolean };
export type Service = Named & { kind: "main" | "extra" };
export type Method = Named & { is_cash: boolean };
export type Scheme = { id: string; name: string; percent_bp: number; shift_rate: number; active: boolean; rates: Record<string, number> };
export type Branch = { id: string; name: string; address: string; open_time: string; close_time: string; active?: boolean };
export type Template = { id: string; name: string; purpose: "service" | "marketing"; body: string; body_kk: string; active: boolean };
export type Settings = {
  settings: { company_name: string; timezone: string; day_start_minutes: number; pay_base: "before" | "after"; max_discount_bp: number; washer_access: boolean; modules: { bookings: boolean; cash: boolean; schedule: boolean }; setup_done: boolean; has_logo: boolean };
  branches: Branch[]; closedBranches?: Branch[]; branchId: string;
  boxes: { id: string; branch_id: string; name: string; active: boolean }[];
  types: Named[]; services: Service[]; prices: { service_id: string; vehicle_type_id: string; price: number; duration_min: number }[];
  methods: Method[]; categories: Named[]; templates?: Template[]; schemes?: Scheme[];
};
export type OrderRow = {
  id: string; no: number; status: "queued" | "washing" | "ready" | "cancelled"; box_id: string | null; vehicle_type_id: string; vehicle_type_name: string;
  subtotal: number; discount: number; total: number; paid: number; created_at: string; started_at: string | null; ready_at: string | null; duration_min: number;
  plate: string | null; client_id?: string | null; client_name: string | null; client_phone: string | null; items: { name: string; nameKk: string }[]; workers: string[];
};
export type Order = Omit<OrderRow, "workers"> & {
  branch_id: string;
  discount_reason: string; split: "equal" | "manual"; comment: string; cancel_reason: string | null; pay_base: "before" | "after";
  lines: { service_id: string; name: string; name_kk: string; kind: "main" | "extra"; price: number }[];
  workers: { employee_id: string; name: string; share_bp: number | null; share_amount?: number; pay_amount?: number }[];
  payments: { id: string; kind: "payment" | "refund" | "reversal"; amount: number; reason: string; created_at: string; today: boolean; method: string; method_kk: string; by: string | null; reversed: boolean }[];
  wages?: number; remainder?: number;
};
export type Entry = { id: string; kind: "order" | "shift" | "bonus" | "fine" | "advance" | "payout" | "reversal"; amount: number; reason: string; business_date: string; order_id: string | null; order_no: number | null; reversed_kind: string | null; reversed: boolean };
