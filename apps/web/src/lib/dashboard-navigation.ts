/** Canonical routes. Labels are stable message keys, not URL segments. */
export const DASHBOARD_GROUPS = [
  { label:"Operações", sections:[
    { id:"overview", label:"Visão geral", title:"A sua conta" },
    { id:"account", label:"Conta", title:"Conta" },
    { id:"debit-cards", label:"Cartões de débito", title:"Cartões de débito" },
    { id:"credit", label:"Cartão de crédito", title:"Cartão de crédito" },
    { id:"transfers", label:"Transferências", title:"Transferências" },
    { id:"recipients", label:"Destinatários", title:"Destinatários" },
    { id:"statement", label:"Extrato", title:"Extrato" }
  ]},
  { label:"Gestão financeira", sections:[
    { id:"pockets", label:"Cofrinhos", title:"Cofrinhos" },
    { id:"goals", label:"Objetivos", title:"Objetivos" },
    { id:"spending", label:"Despesas", title:"Despesas" },
    { id:"exchange", label:"Câmbio", title:"Câmbio" },
    { id:"investments", label:"Investimentos", title:"Investimentos" }
  ]},
  { label:"Vantagens", sections:[
    { id:"benefits", label:"Benefícios", title:"Benefícios" }
  ]}
] as const;
export const SETTINGS = {id:"settings",label:"Definições",title:"Definições"} as const;
type NavSection=typeof DASHBOARD_GROUPS[number]["sections"][number]|typeof SETTINGS;
export const DASHBOARD_SECTIONS:readonly NavSection[]=[...DASHBOARD_GROUPS.flatMap<NavSection>(group=>group.sections),SETTINGS];
export type DashboardSectionId=NavSection["id"];
export function isDashboardSection(value:unknown):value is DashboardSectionId{
  return DASHBOARD_SECTIONS.some(section=>section.id===value);
}
export function dashboardPath(section:DashboardSectionId):string{
  return section==="overview"?"/dashboard":"/dashboard/"+section;
}
export function sectionFromPath(pathname:string):DashboardSectionId|null{
  const normalized=pathname.replace(/\/$/,"");
  return DASHBOARD_SECTIONS.find(section=>dashboardPath(section.id)===normalized)?.id??null;
}
export function sectionTitle(section:DashboardSectionId):string{
  return DASHBOARD_SECTIONS.find(item=>item.id===section)!.title;
}
