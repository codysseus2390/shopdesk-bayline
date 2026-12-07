import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { DEFAULT_AUTOFLOW_SETTINGS } from "@/lib/autoflow-settings";
import { shopToday } from "@/lib/metrics-math";

type Row = Record<string, unknown>;
export const DEMO_SHOP_ID = "8f491b65-5fe3-4137-9336-bcefb734a258";
export const DEMO_USER_ID = "0307ab6c-61e0-4b3d-9439-7083781a2b15";
export const DEMO_EMAIL = "viewer@example.invalid";
export const DEMO_TIMEZONE = "America/Chicago";
export const DEMO_USER = {
  id: DEMO_USER_ID, aud: "authenticated", role: "authenticated", email: DEMO_EMAIL,
  app_metadata: {}, user_metadata: { full_name: "Demo Viewer" },
  created_at: "2026-01-01T00:00:00Z", email_confirmed_at: "2026-01-01T00:00:00Z"
};
const stamp = "2026-01-01T00:00:00Z";
const shop = { id: DEMO_SHOP_ID, name: "Bayline Auto Service", timezone: DEMO_TIMEZONE, created_at: stamp };
const ok = (data: unknown, count: number | null = null) => ({ data, error: null, count });
const unavailable = (kind = "This action") =>
  ({ data: null, error: { message: kind + " is not connected in this demo." }, count: null });

function demoTables(): Record<string, Row[]> {
  const today = shopToday(DEMO_TIMEZONE);
  const noon = new Date(today + "T18:00:00.000Z").getTime();
  const at = (min: number) => new Date(noon + min * 60000).toISOString();
  const date = (i: number) => new Date(noon + i * 86400000).toISOString().slice(0,10);
  const techs = ["Avery Lane", "Riley Stone", "Morgan Fields"];
  const visit = (id: string, kind: string, status: string, vehicle: string, service: string, time: number) => ({
    id:"demo-"+id,shop_id:DEMO_SHOP_ID,is_current:true,record_kind:kind,
    external_id:"DEMO-"+id,identity_key:"demo:"+id,customer_name:"Sample "+id,
    vehicle_label:vehicle,requested_service:service,technician:kind==="job"?techs[Number(id)%3]:null,
    arrival_at:kind==="job"?at(time):null,appointment_at:kind==="appointment"?at(time):null,
    disposition: "dropoff",job_status:status,local_status:null,local_note:null,local_updated_at:null,
    snapshot_at:at(time),needs_review:false,flags:[],
  });
  const metric = (i:number) => {
    const n=Math.abs(i+400);
    return { id:"demo-metric-"+i,shop_id:DEMO_SHOP_ID,is_current:true,business_date:date(i),scope:"daily",
      sales:3520+(n*347)%5950,gross_profit:1280+(n*163)%2800,tires_sold:10+n%21,car_count:12+n%13,
      source:"manual",created_at:date(i)+"T18:00:00Z",flags:[],note:"Fictional demo totals" };
  };
  return {
    shops:[shop], profiles:[{id:DEMO_USER_ID,user_id:DEMO_USER_ID,email:DEMO_EMAIL,full_name:"Demo Viewer"}],
    shop_members:[{id:"demo-membership",shop_id:DEMO_SHOP_ID,user_id:DEMO_USER_ID,email:DEMO_EMAIL,role:"owner",status:"approved",shops:shop,requested_at:stamp}],
    role_permissions:[], mechanics:techs.map((name,i)=>({id:"demo-tech-"+i,shop_id:DEMO_SHOP_ID,name,active:true,is_active:true,sort_order:i,archived_at:null})),
    shop_settings:[{shop_id:DEMO_SHOP_ID,targets:{sales:24000,gross_profit:9500,tires_sold:100,car_count:85},goal_rules:{},technician_goals:[]}],
    autoflow_integration_settings:[{shop_id:DEMO_SHOP_ID,settings:{...DEFAULT_AUTOFLOW_SETTINGS,appointmentsEnabled:false,workflowEnabled:false,serviceDescriptionsEnabled:false},revision:1,updated_at:stamp}],
    technician_productivity: Array.from({length:35},(_,i)=>[...techs,"__shop_overall__"].map((technician,j)=>({business_date:date(i-34),technician,productivity_pct:62+(i*3+j*11)%35,hours_billed:5+(i+j)%3,hours_worked:8,period_scope:null,shop_id:DEMO_SHOP_ID}))).flat(),
    metric_snapshots:[...Array.from({length:50},(_,i)=>metric(i-49)),...Array.from({length:50},(_,i)=>metric(i-414))],
    shop_jobs:[
      visit("101","appointment","Scheduled","2021 Subaru Outback","Seasonal tire swap",75),
      visit("102","appointment","Scheduled","2020 Ford Ranger","Brake inspection",145),
      visit("103","job","Servicing","2022 Kia Sportage","Oil and filter", -170),
      visit("104","job","Waiting Parts","2019 Honda CR-V","Battery diagnosis", -140),
      visit("105","job","Ready","2018 Mazda CX-5","Flat repair", -200),
    ],
  };
}

class DemoQuery implements PromiseLike<ReturnType<typeof ok> | ReturnType<typeof unavailable>> {
  private filters:((row:Row)=>boolean)[]=[];
  private sort: [string,boolean][]=[];
  private start=0;
  private end=Infinity;
  private one=false;
  private head=false;
  private write=false;
  constructor(private readonly table:string){}
  select(_columns?:string, options?:{head?:boolean}){this.head=Boolean(options?.head);return this}
  eq(key:string,v:unknown){this.filters.push(r=>r[key]===v);return this}
  neq(key:string,v:unknown){this.filters.push(r=>r[key]!==v);return this}
  is(key:string,v:unknown){this.filters.push(r=>(r[key]??null)===v);return this}
  in(key:string,values:unknown[]){this.filters.push(r=>values.includes(r[key]));return this}
  gte(key:string,v:unknown){this.filters.push(r=>String(r[key]??"")>=String(v));return this}
  gt(key:string,v:unknown){this.filters.push(r=>String(r[key]??"")>String(v));return this}
  lte(key:string,v:unknown){this.filters.push(r=>String(r[key]??"")<=String(v));return this}
  lt(key:string,v:unknown){this.filters.push(r=>String(r[key]??"")<String(v));return this}
  like(key:string,v:string){this.filters.push(r=>String(r[key]??"").startsWith(v.replace(/%$/,"")));return this}
  ilike(key:string,v:string){this.filters.push(r=>String(r[key]??"").toLowerCase().includes(v.replace(/%/g,"").toLowerCase()));return this}
  not(){return this}
  or(){return this}
  order(key:string,opts?:{ascending?:boolean}){this.sort.push([key,opts?.ascending!==false]);return this}
  range(a:number,b:number){this.start=a;this.end=b+1;return this}
  limit(n:number){this.end=n;return this}
  maybeSingle(){this.one=true;return this}
  single(){this.one=true;return this}
  insert(){this.write=true;return this}
  upsert(){this.write=true;return this}
  update(){this.write=true;return this}
  delete(){this.write=true;return this}
  then<A=ReturnType<typeof ok>|ReturnType<typeof unavailable>,B=never>(
    yes?:((v:ReturnType<typeof ok>|ReturnType<typeof unavailable>)=>A|PromiseLike<A>)|null,
    no?:((r:unknown)=>B|PromiseLike<B>)|null
  ):PromiseLike<A|B>{
    if(this.write)return Promise.resolve(unavailable("Saving data")).then(yes,no);
    const rows=[...(demoTables()[this.table]??[])].filter(r=>this.filters.every(f=>f(r)));
    rows.sort((a,b)=>{for(const [k,asc] of this.sort){
      const c=String(a[k]??"").localeCompare(String(b[k]??""));
      if(c)return asc?c:-c;
    }return 0});
    const page=rows.slice(this.start,this.end);
    return Promise.resolve(ok(this.head?null:this.one?page[0]??null:page, rows.length)).then(yes,no);
  }
}
const auth = {
  getUser:async()=>ok({user:DEMO_USER}),
  getSession:async()=>ok({session:null}),
  onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),
  signOut:async()=>ok(null),
  signInWithPassword:async()=>unavailable("Signing in"),
  signUp:async()=>unavailable("Registration"),
  resetPasswordForEmail:async()=>unavailable("Password reset"),
  updateUser:async()=>unavailable("Account editing"),
  admin:{
    getUserById:async(id:string)=>ok({user:id===DEMO_USER_ID?DEMO_USER:null}),
    listUsers:async()=>ok({users:[DEMO_USER]}),
    createUser:async()=>unavailable("Creating an account"),
    updateUserById:async()=>unavailable("Updating an account"),
  },
};
const client={
  auth,
  from:(table:string)=>new DemoQuery(table),
  rpc:async(fn:string,args?:Record<string,unknown>)=>{
    switch(fn){
      case "get_public_board_rows":{const rows=demoTables()["shop_jobs"] ?? [];
        const off=Number(args?.["p_offset"]??0);
        return ok(rows.slice(off,off+Number(args?.["p_limit"]??500)).map(({customer_name,local_note,...x})=>x));}
      case "can_view_dashboard_productivity":return ok(true);
      case "get_dashboard_productivity": {
        const from=String(args?.["p_start_date"]??"");
        const to=String(args?.["p_end_date"]??"9999-12-31");
        return ok((demoTables()["technician_productivity"]??[]).filter(row=>String(row["business_date"])>=from&&String(row["business_date"])<=to));
      }
      case "can_access_hank":return ok(false);
      default:return unavailable();
    }
  },
  storage:{from:()=>({
    upload:async()=>unavailable("Uploads"),download:async()=>unavailable("File download"),
    createSignedUrl:async()=>unavailable("File sharing"),remove:async()=>unavailable("File deletion"),
  })},
};
export const demoClient=client as unknown as SupabaseClient<Database>;
