"use client";
import { MoreMenu, Shell } from "@/components/Shell";
export default function Page() { return <Shell allow={["owner", "admin"]}><MoreMenu /></Shell>; }
