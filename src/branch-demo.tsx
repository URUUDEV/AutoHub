import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CarFront, Warehouse } from 'lucide-react';
import { BranchWorkspace, type BranchData } from './BranchWorkspace';
import './styles.css';
import './operations.css';
import './workshop.css';
import './dealership.css';

const key = 'autohub.branch-demo.v1';
function openingStock(): BranchData {
  return {
    branches:[{code:'MAIN',name:'Main yard'},{code:'NORTH',name:'North warehouse'}],
    stock:[
      {id:'demo-car',kind:'Vehicle',name:'2015 Toyota Corolla',reference:'DEMO-COROLLA',branchCode:'MAIN',bin:'',status:'InRepair',version:1,movable:true},
      {id:'demo-lamp',kind:'Part',name:'Headlight pair',reference:'AH-DEMO-01',branchCode:'MAIN',bin:'A-04',status:'Available',version:1,movable:true},
      {id:'demo-seat',kind:'Part',name:'Rear seat set',reference:'AH-DEMO-02',branchCode:'NORTH',bin:'B-02',status:'Available',version:1,movable:true}
    ],transfers:[]
  };
}
type DemoData = BranchData & { previous?:Record<string,string> };
function read():DemoData {
  const saved=localStorage.getItem(key);
  return saved ? JSON.parse(saved) : openingStock();
}
function demoApi(manager:boolean) {
  return async function call<T>(path:string,body?:unknown):Promise<T>{
    if(body===undefined) return read() as T;
    const input=body as Record<string,string|number>;
    const actor=manager?'Demo manager':'Demo warehouse staff';
    await navigator.locks.request(key,()=>{
      const data=read();
      if(path==='/branches') {
        const code=String(input.code).trim().toUpperCase(),name=String(input.name).trim();
        if(!manager || !/^[A-Z0-9-]{2,16}$/.test(code) || name.length<2 || data.branches.some(b=>b.code===code)) throw Error('Enter a unique branch code and name.');
        data.branches.push({code,name});
      } else if(path==='/branches/transfers') {
        const item=data.stock.find(i=>i.id===input.itemId);
        if(!item?.movable || item.version!==input.version || input.origin!==item.branchCode || input.destination===input.origin || !data.branches.some(b=>b.code===input.destination)) throw Error('Stock has changed. Reload the branch.');
        data.previous={...data.previous,[item.id]:item.status};
        data.transfers.unshift({id:String(input.requestId),kind:item.kind,itemId:item.id,item:item.name+' · '+item.reference,origin:item.branchCode,destination:String(input.destination),note:String(input.note),dispatchedBy:actor,dispatchedAt:new Date().toISOString(),receivedAt:null,receivedBy:null,bin:null});
        item.status='InTransit';item.movable=false;item.version++;
      } else {
        const transfer=data.transfers.find(t=>path==='/branches/transfers/'+t.id+'/receipt');
        const item=data.stock.find(i=>i.id===transfer?.itemId);
        if(!transfer || !item || transfer.receivedAt || transfer.destination!==input.destination || (item.kind==='Part' && !String(input.bin??'').trim())) throw Error('Check the receiving branch and shelf.');
        transfer.receivedBy=actor;transfer.receivedAt=new Date().toISOString();transfer.bin=item.kind==='Part'?String(input.bin).trim():null;
        item.branchCode=transfer.destination; item.bin=transfer.bin??'';item.status=data.previous![item.id];item.movable=true;item.version++;
      }
      localStorage.setItem(key,JSON.stringify(data));
    });
    return undefined as T;
  };
}
const managerApi=demoApi(true), warehouseApi=demoApi(false);
function Demo() {
  const [manager,setManager]=useState(true);
  return <><header className="topbar"><div className="ws-title"><CarFront size={24}/><strong>AutoHub</strong></div><span className="pill">Branch demo</span></header>
    <main><div className="page-heading"><div><span className="eyebrow">Branch operations</span><h1>Branch stock and transfers</h1><p>Synthetic stock. Changes are saved in this browser.</p></div><label className="filter"><Warehouse size={16}/><select aria-label="Demo workspace" value={manager?'manager':'warehouse'} onChange={e=>setManager(e.target.value==='manager')}><option value="manager">Manager</option><option value="warehouse">Warehouse staff</option></select></label></div>
      <BranchWorkspace key={String(manager)} manager={manager} call={manager?managerApi:warehouseApi}/></main></>;
}
createRoot(document.getElementById('root')!).render(<Demo/>);
