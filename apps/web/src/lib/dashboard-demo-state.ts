export type Pocket = {id:string;name:string;target:number;saved:number};
export function initialPockets():Pocket[]{
  return [
    {id:"reserve",name:"Reserva de emergência",target:500000,saved:125000},
    {id:"travel",name:"Próxima viagem",target:200000,saved:45000}
  ];
}
