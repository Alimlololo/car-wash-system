"use client";
import { Shell } from "@/components/Shell";
import { OrderForm } from "@/components/OrderForm";
import { useT } from "@/components/ui";
function View() { const { t } = useT(); return <div className="stack"><h1>{t("newOrder")}</h1><OrderForm /></div>; }
export default function Page() { return <Shell allow={["owner", "admin"]}><View /></Shell>; }
