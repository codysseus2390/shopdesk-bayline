import {expect,test} from "vitest";
import {demoClient,DEMO_SHOP_ID} from "./client";
import {deploymentTargetProblems} from "@/lib/deployment-target";
import {disabledProviderFetch} from "./offline";
test("served work orders are fictional, scoped, and public rows omit customer text",async()=>{
 const jobs=await demoClient.from("shop_jobs").select().eq("shop_id",DEMO_SHOP_ID);
 expect(jobs.error).toBeNull();
 expect(jobs.data?.length).toBe(5);
 expect(jobs.data?.every(x=>x.external_id?.startsWith("DEMO-"))).toBe(true);
 const result=await (demoClient.rpc as unknown as (method:string)=>Promise<{data:Record<string,unknown>[]}>)("get_public_board_rows");
 expect(result.data.every(row=>!("customer_name" in row))).toBe(true);
});
test("uploads, writes, and external provider requests stay disconnected",async()=>{
 expect((await demoClient.from("shop_jobs").delete()).error).not.toBeNull();
 expect(deploymentTargetProblems({SUPABASE_URL:"https://example.invalid"})).toHaveLength(1);
 await expect(disabledProviderFetch("https://example.invalid")).rejects.toThrow("disabled");
});
test("original numbers reporting consumes demo metrics",async()=>{
 const {buildNumbersReport}=await import("@/lib/numbers.server");
 const report=await buildNumbersReport(demoClient,{shopId:DEMO_SHOP_ID,timezone:"America/Chicago",role:"owner",name:"Bayline Auto Service"},"monthly");
 expect(report.rows.find(x=>x.key==="gross_profit")?.actual).toBeGreaterThan(0);
 expect(report.rows.find(x=>x.key==="mechanic_productivity")?.actual).toBeGreaterThan(0);
});
