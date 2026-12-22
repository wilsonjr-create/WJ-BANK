import type {ReactNode} from "react";
import {DashboardGate} from "../../components/dashboard/dashboard-shell";
import "./dashboard-pages.css";

export default function DashboardLayout({children}:{children:ReactNode}){
  return <DashboardGate>{children}</DashboardGate>;
}
