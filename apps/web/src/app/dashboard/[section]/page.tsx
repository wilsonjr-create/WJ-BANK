import {notFound} from "next/navigation";
import {DashboardSection} from "../../../components/dashboard/dashboard-section";
import {DASHBOARD_SECTIONS,isDashboardSection} from "../../../lib/dashboard-navigation";
export const dynamicParams=false;
export function generateStaticParams(){
  return DASHBOARD_SECTIONS.filter(item=>item.id!=="overview").map(item=>({section:item.id}));
}
export default async function DashboardModule({params}:{params:Promise<{section:string}>}){
  const {section}=await params;
  if(!isDashboardSection(section)||section==="overview")notFound();
  return <DashboardSection section={section}/>;
}
