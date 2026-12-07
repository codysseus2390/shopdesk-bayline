import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";

export const metricSourceConsistencyFixture =
  "\nCREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;\nCREATE SCHEMA auth; CREATE SCHEMA storage;\nGRANT USAGE ON SCHEMA public,auth,storage TO anon,authenticated,service_role;\nCREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$\n SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid;\n$$;\nCREATE TABLE public.shops(id uuid PRIMARY KEY,timezone text);\nCREATE TABLE public.shop_members(shop_id uuid,user_id uuid,role text,status text);\nCREATE TABLE public.role_permissions(shop_id uuid,role text,permission text,allowed boolean,UNIQUE(shop_id,role,permission));\nCREATE FUNCTION public.has_shop_access(_shop_id uuid,_user_id uuid DEFAULT auth.uid())\n RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$\n SELECT EXISTS(SELECT 1 FROM public.shop_members WHERE shop_id=_shop_id AND user_id=auth.uid() AND status='approved');\n$$;\nCREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$\n SELECT (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1];\n$$;\nCREATE TABLE storage.objects(bucket_id text,name text);\nALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;\nCREATE TYPE public.report_scope AS ENUM ('daily','mtd','ytd');\nCREATE TYPE public.metric_source AS ENUM ('manual','import');\nCREATE TABLE public.imports(id uuid PRIMARY KEY,shop_id uuid,status text,file_name text,reviewed_by uuid,reviewed_at timestamptz);\nCREATE TABLE public.metric_snapshots(\n id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop_id uuid,business_date date,scope public.report_scope,\n sales numeric,gross_profit numeric,tires_sold integer,car_count integer,source public.metric_source,\n import_id uuid,entered_by uuid,note text,flags jsonb,is_current boolean,\n superseded_at timestamptz,superseded_by uuid,created_at timestamptz DEFAULT now());\nCREATE UNIQUE INDEX metric_current_unique ON public.metric_snapshots(shop_id,business_date,scope) WHERE is_current;\nCREATE TABLE public.metric_corrections(\n id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop_id uuid,business_date date,scope public.report_scope,\n field text,previous_value text,new_value text,previous_snapshot_id uuid,new_snapshot_id uuid,\n corrected_by uuid,note text,corrected_at timestamptz DEFAULT now());\nCREATE TABLE public.technician_productivity(\n id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop_id uuid,business_date date,technician text,\n productivity_pct numeric,hours_billed numeric,hours_worked numeric,cars integer,note text,\n entered_by uuid,period_scope text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),\n UNIQUE(shop_id,business_date,technician));\nALTER TABLE public.metric_snapshots ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.metric_corrections ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.technician_productivity ENABLE ROW LEVEL SECURITY;\nGRANT SELECT,INSERT,UPDATE,DELETE ON public.metric_snapshots,public.metric_corrections,public.technician_productivity TO authenticated;\nCREATE POLICY \"shop members read metrics\" ON public.metric_snapshots FOR SELECT TO authenticated USING(public.has_shop_access(shop_id));\nCREATE POLICY \"shop members read productivity\" ON public.technician_productivity FOR SELECT TO authenticated USING(public.has_shop_access(shop_id));\nCREATE POLICY \"shop members create productivity\" ON public.technician_productivity FOR INSERT TO authenticated WITH CHECK(public.has_shop_access(shop_id));\nCREATE POLICY \"shop members update productivity\" ON public.technician_productivity FOR UPDATE TO authenticated USING(public.has_shop_access(shop_id)) WITH CHECK(public.has_shop_access(shop_id));\nCREATE TABLE public.ai_settings(shop_id uuid PRIMARY KEY,disabled_tools text[] DEFAULT '{}');\nCREATE TABLE public.assistant_messages(\n id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop_id uuid,user_id uuid,role text,content text,sources jsonb,\n created_at timestamptz DEFAULT clock_timestamp());\nCREATE TABLE public.ai_actions(\n id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop_id uuid,user_id uuid,tool text,status text,\n confirmation_required boolean DEFAULT false,confirmed boolean DEFAULT false,source_type text,\n target_table text,target_id text,args jsonb DEFAULT '{}',before_values jsonb,after_values jsonb,error text,\n proposal jsonb,created_at timestamptz DEFAULT clock_timestamp());\nALTER TABLE public.assistant_messages ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.ai_actions ENABLE ROW LEVEL SECURITY;\nGRANT SELECT,INSERT,UPDATE ON public.assistant_messages,public.ai_actions TO authenticated;\nGRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;\n";

export async function runMetricSourceConsistency() {
  const db = new PGlite();
  const fixture = metricSourceConsistencyFixture;
  const shop = "00000000-0000-4000-8000-000000000001",
    other = "00000000-0000-4000-8000-000000000002";
  const ids = {
    owner: "10000000-0000-4000-8000-000000000001",
    manager: "10000000-0000-4000-8000-000000000002",
    staff: "10000000-0000-4000-8000-000000000003",
    display: "10000000-0000-4000-8000-000000000004",
    outsider: "10000000-0000-4000-8000-000000000005",
  };
  const sql = (q, p = []) => db.query(q, p);
  async function admin() {
    await db.exec("RESET ROLE");
  }
  async function signIn(role) {
    await db.exec("RESET ROLE;SET ROLE authenticated");
    await sql("select set_config('request.jwt.claim.sub',$1,false)", [ids[role]]);
  }
  async function reset() {
    await admin();
    await db.exec(
      "TRUNCATE public.metric_write_receipts,public.metric_write_previews,public.hank_metric_receipts,public.ai_actions,public.assistant_messages,public.metric_corrections,public.metric_snapshots,public.technician_productivity,public.imports;DELETE FROM public.role_permissions;UPDATE public.ai_settings SET disabled_tools=ARRAY[]::text[]",
    );
  }
  function action(patch = {}, date = "2020-01-01", scope = "daily") {
    return { tool: "save_shop_numbers", args: { business_date: date, scope, ...patch } };
  }
  async function prepare(actions, user = "staff", request = crypto.randomUUID()) {
    await signIn(user);
    return (
      await sql("select public.prepare_metric_write($1,$2,$3) as result", [shop, actions, request])
    ).rows[0].result;
  }
  async function commit(id, user = "staff") {
    await signIn(user);
    return (await sql("select public.commit_metric_write($1) as result", [id])).rows[0].result;
  }
  async function current(date = "2020-01-01", scope = "daily") {
    await admin();
    return (
      await sql(
        "select * from public.metric_snapshots where is_current and business_date=$1 and scope=$2",
        [date, scope],
      )
    ).rows[0];
  }
  async function hank(actions, user = "staff") {
    await admin();
    const id = crypto.randomUUID(),
      proposal = {
        id,
        title: "Fixture totals",
        records: actions.map((a) => ({
          tool: a.tool,
          label: "Fixture",
          fields: Object.entries(a.args)
            .filter(([key]) => !["confirmed"].includes(key))
            .map(([label, value]) => ({
              label,
              value: value === null ? "Clear" : String(value),
              confidence: "clear",
            })),
        })),
      };
    await sql(
      "insert into public.ai_actions(shop_id,user_id,tool,status,proposal,metric_actions,trusted_server_write,source_type) values($1,$2,'propose_detected_changes','confirmation_requested',$3,$4,true,'image')",
      [shop, ids[user], proposal, actions],
    );
    await signIn(user);
    const final = (await sql("select public.prepare_hank_metric_proposal($1) as result", [id]))
      .rows[0].result;
    await admin();
    await sql(
      "insert into public.assistant_messages(shop_id,user_id,role,sources) values($1,$2,'assistant',$3)",
      [shop, ids[user], { thread: "shop-ai", proposals: [final] }],
    );
    return final;
  }
  async function confirmHank(id, user = "staff") {
    await signIn(user);
    return (await sql("select public.confirm_hank_metric_proposal($1) as result", [id])).rows[0]
      .result;
  }
  const tests = [];
  async function test(name, run) {
    await reset();
    await run();
    tests.push(name);
  }
  try {
    await db.exec(fixture);
    for (const filename of [
      "0030_private_hank_access.sql",
      "0032_hank_metric_integrity.sql",
      "0033_metric_source_consistency.sql",
    ])
      await db.exec(
        readFileSync(new URL("../../../drizzle/migrations/" + filename, import.meta.url), "utf8"),
      );
    await sql("insert into public.shops values($1,'America/Chicago'),($2,'America/Chicago')", [
      shop,
      other,
    ]);
    await sql("insert into public.ai_settings(shop_id) values($1),($2)", [shop, other]);
    for (const [role, id] of Object.entries(ids))
      if (role !== "outsider")
        await sql("insert into public.shop_members values($1,$2,$3,'approved')", [shop, id, role]);
    await test("manual patch omission, zero, explicit clear and completed replay", async () => {
      let review = await prepare([
        action({
          sales: 100,
          gross_profit: 50,
          tires_sold: 3,
          car_count: 5,
          note: "Existing note",
        }),
      ]);
      assert.equal((await commit(review.preview_id)).ok, true);
      review = await prepare([action({ gross_profit: 0, car_count: null })]);
      assert.equal(review.records[0].before.gross_profit, 50);
      assert.equal(review.records[0].after.sales, 100);
      assert.equal(review.records[0].after.gross_profit, 0);
      assert.equal(review.records[0].after.car_count, null);
      assert.deepEqual(review.records[0].clear_fields, ["car_count"]);
      assert.equal((await commit(review.preview_id)).ok, true);
      let row = await current();
      assert.equal(row.sales, "100");
      assert.equal(row.gross_profit, "0");
      assert.equal(row.car_count, null);
      assert.equal(row.note, "Existing note");
      const newer = await prepare([action({ gross_profit: 999 })], "manager");
      await commit(newer.preview_id, "manager");
      assert.equal((await commit(review.preview_id)).alreadySaved, true);
      row = await current();
      assert.equal(row.gross_profit, "999");
    });
    await test("pending manual or Hank preview rejects newer source correction without writes", async () => {
      let r = await prepare([action({ gross_profit: 10, sales: 100 })]);
      await commit(r.preview_id);
      const oldManual = await prepare([action({ gross_profit: 20 })]);
      const oldHank = await hank([action({ gross_profit: 30 })]);
      const newer = await prepare([action({ gross_profit: 999, sales: 200 })], "manager");
      await commit(newer.preview_id, "manager");
      assert.equal((await commit(oldManual.preview_id)).conflict, true);
      assert.equal((await confirmHank(oldHank.id)).conflict, true);
      assert.equal((await current()).gross_profit, "999");
    });
    await test("Hank review bound exact displayed values, clear and cross-user confirmer", async () => {
      const r = await prepare([action({ sales: 100, gross_profit: 10, note: "Keep note" })]);
      await commit(r.preview_id);
      const card = await hank([action({ sales: 0, gross_profit: null })]);
      assert.equal(card.review.records[0].after.sales, 0);
      assert.equal(card.review.records[0].after.gross_profit, null);
      assert.equal((await confirmHank(card.id, "manager")).ok, true);
      const row = await current();
      assert.equal(row.sales, "0");
      assert.equal(row.gross_profit, null);
      assert.equal(row.note, "Keep note");
      const audit = (
        await sql(
          "select origin,prepared_by,confirmed_by,before_values,after_values from public.metric_write_receipts where origin='hank'",
        )
      ).rows[0];
      assert.equal(audit.prepared_by, ids.staff);
      assert.equal(audit.confirmed_by, ids.manager);
      assert.equal(audit.before_values.sales, 100);
      assert.equal(audit.after_values.sales, 0);
      const later = await prepare([action({ gross_profit: 500 })], "manager");
      await commit(later.preview_id, "manager");
      assert.equal((await confirmHank(card.id)).alreadySaved, true);
      assert.equal((await current()).gross_profit, "500");
    });
    await test("distinct mechanic daily/week/month/year identities preserve historical anchors", async () => {
      for (const period of ["daily", "weekly", "monthly", "yearly"]) {
        const r = await prepare([
          {
            tool: "save_technician_productivity",
            args: {
              business_date: "2020-01-31",
              technician: "Josh",
              period_scope: period,
              productivity_pct: 90,
            },
          },
        ]);
        assert.equal((await commit(r.preview_id)).ok, true);
      }
      await admin();
      assert.equal(
        (await sql("select count(*)::int as n from public.technician_productivity")).rows[0].n,
        4,
      );
      const r = await prepare([
        {
          tool: "save_technician_productivity",
          args: {
            business_date: "2020-01-17",
            technician: "JOSH",
            period_scope: "monthly",
            productivity_pct: 0,
          },
        },
      ]);
      assert.equal(r.records[0].target.business_date, "2020-01-31");
      await commit(r.preview_id);
      await admin();
      const row = (
        await sql(
          "select technician,business_date::text,productivity_pct,revision from public.technician_productivity where period_scope='monthly'",
        )
      ).rows[0];
      assert.equal(row.technician, "Josh");
      assert.equal(row.business_date, "2020-01-31");
      assert.equal(row.productivity_pct, "0");
      assert.equal(row.revision, 2);
    });
    await test("imports preserve sales, omitted fields and full correction history", async () => {
      const r = await prepare([
        action({ sales: 100, gross_profit: 10, tires_sold: 3, car_count: 5 }),
      ]);
      await commit(r.preview_id);
      await admin();
      const id = crypto.randomUUID();
      await sql("insert into public.imports values($1,$2,'extracted','Fixture import',NULL,NULL)", [
        id,
        shop,
      ]);
      await signIn("manager");
      const p = (
        await sql("select public.prepare_import_metric_write($1,$2,$3,NULL) as result", [
          id,
          [{ business_date: "2020-01-01", scope: "daily", sales: 200, gross_profit: null }],
          crypto.randomUUID(),
        ])
      ).rows[0].result;
      assert.equal((await commit(p.preview_id, "manager")).ok, true);
      let row = await current();
      assert.equal(row.sales, "200");
      assert.equal(row.gross_profit, null);
      assert.equal(row.tires_sold, 3);
      assert.equal(row.source, "import");
      assert.equal(row.import_id, id);
      await admin();
      assert.equal(
        (await sql("select status from public.imports where id=$1", [id])).rows[0].status,
        "accepted",
      );
      const fields = (
        await sql("select field from public.metric_corrections order by field")
      ).rows.map((r) => r.field);
      assert.deepEqual(fields, ["gross_profit", "sales"]);
      assert.equal((await commit(p.preview_id, "manager")).alreadySaved, true);
    });
    await test("old raw routes, fake receipts and denied roles cannot bypass checked writes", async () => {
      await signIn("staff");
      await assert.rejects(
        sql(
          "select public.save_shop_metrics($1,'2020-01-01','daily',100,10,3,5,'manual',NULL,NULL,'[]',NULL)",
          [shop],
        ),
        /permission denied/,
      );
      await assert.rejects(
        sql(
          "insert into public.technician_productivity(shop_id,business_date,technician) values($1,'2020-01-01','Josh')",
          [shop],
        ),
        /permission denied/,
      );
      await assert.rejects(
        sql(
          "insert into public.metric_write_previews(shop_id,prepared_by,origin,request_id,request_actions,records) values($1,$2,'manual',$3,'[]','[]')",
          [shop, ids.staff, crypto.randomUUID()],
        ),
        /permission denied/,
      );
      for (const user of ["display", "outsider"])
        await assert.rejects(prepare([action({ sales: 1 })], user), /permission/);
      const r = await prepare([action({ sales: 1 })]);
      await assert.rejects(commit(r.preview_id, "manager"), /preparing user/);
      await admin();
      await sql(
        "insert into public.role_permissions values($1,'staff','edit_dashboard_numbers',false)",
        [shop],
      );
      await assert.rejects(commit(r.preview_id), /permission/);
    });

    await test("all unfinished target CAS checks precede every write", async () => {
      let r = await prepare([
        action({ gross_profit: 10 }, "2020-01-01"),
        action({ gross_profit: 10 }, "2020-01-02"),
      ]);
      await commit(r.preview_id);
      const old = await prepare([
        action({ gross_profit: 20 }, "2020-01-01"),
        action({ gross_profit: 20 }, "2020-01-02"),
      ]);
      r = await prepare([action({ gross_profit: 999 }, "2020-01-02")], "manager");
      await commit(r.preview_id, "manager");
      const result = await commit(old.preview_id);
      assert.equal(result.conflict, true);
      assert.equal(result.dataChanged, false);
      assert.equal((await current("2020-01-01")).gross_profit, "10");
      assert.equal((await current("2020-01-02")).gross_profit, "999");
      await admin();
      assert.equal(
        (
          await sql(
            "select count(*)::int as n from public.metric_write_receipts where preview_id=$1",
            [old.preview_id],
          )
        ).rows[0].n,
        0,
      );
    });
    await test("second import record fault rolls back all snapshots corrections receipts and status", async () => {
      let r = await prepare([
        action({ sales: 100, gross_profit: 10 }, "2020-01-01"),
        action({ sales: 100, gross_profit: 10 }, "2020-01-02"),
      ]);
      await commit(r.preview_id);
      await admin();
      const id = crypto.randomUUID();
      await sql("insert into public.imports values($1,$2,'extracted','Fault fixture',NULL,NULL)", [
        id,
        shop,
      ]);
      await signIn("manager");
      const p = (
        await sql("select public.prepare_import_metric_write($1,$2,$3,NULL) as result", [
          id,
          [
            { business_date: "2020-01-01", scope: "daily", sales: 200, gross_profit: 20 },
            { business_date: "2020-01-02", scope: "daily", sales: 300, gross_profit: 30 },
          ],
          crypto.randomUUID(),
        ])
      ).rows[0].result;
      await admin();
      await db.exec(
        "CREATE FUNCTION public.reject_import_receipt() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.origin='import' AND NEW.record_index=1 THEN RAISE EXCEPTION 'second import receipt offline'; END IF;RETURN NEW;END;$$;CREATE TRIGGER import_receipt_offline BEFORE INSERT ON public.metric_write_receipts FOR EACH ROW EXECUTE FUNCTION public.reject_import_receipt();",
      );
      await assert.rejects(commit(p.preview_id, "manager"), /second import receipt offline/);
      await admin();
      assert.equal(
        (await sql("select count(*)::int as n from public.metric_snapshots")).rows[0].n,
        2,
      );
      assert.equal(
        (await sql("select count(*)::int as n from public.metric_corrections")).rows[0].n,
        0,
      );
      assert.equal(
        (
          await sql(
            "select count(*)::int as n from public.metric_write_receipts where origin='import'",
          )
        ).rows[0].n,
        0,
      );
      assert.equal(
        (await sql("select status from public.imports where id=$1", [id])).rows[0].status,
        "extracted",
      );
      await db.exec(
        "DROP TRIGGER import_receipt_offline ON public.metric_write_receipts;DROP FUNCTION public.reject_import_receipt()",
      );
      assert.equal((await commit(p.preview_id, "manager")).ok, true);
      assert.equal((await current("2020-01-01")).sales, "200");
      assert.equal((await current("2020-01-02")).sales, "300");
    });
    await test("manual partial failure retains only atomic records and resumes the same review", async () => {
      const p = await prepare([
        action({ sales: 100 }, "2020-01-01"),
        action({ sales: 200 }, "2020-01-02"),
      ]);
      await admin();
      await db.exec(
        "CREATE FUNCTION public.reject_manual_receipt() RETURNS trigger LANGUAGE plpgsql AS $$BEGIN IF NEW.origin='manual' AND NEW.record_index=1 THEN RAISE EXCEPTION 'second receipt offline'; END IF;RETURN NEW;END;$$;CREATE TRIGGER manual_receipt_offline BEFORE INSERT ON public.metric_write_receipts FOR EACH ROW EXECUTE FUNCTION public.reject_manual_receipt();",
      );
      const first = await commit(p.preview_id);
      assert.equal(first.ok, false);
      assert.equal(first.dataChanged, true);
      assert.equal(first.saved, 1);
      assert.equal(await current("2020-01-02"), undefined);
      await admin();
      await db.exec(
        "DROP TRIGGER manual_receipt_offline ON public.metric_write_receipts;DROP FUNCTION public.reject_manual_receipt()",
      );
      const retry = await commit(p.preview_id);
      assert.equal(retry.ok, true);
      assert.equal(retry.saved, 1);
      await admin();
      assert.equal(
        (await sql("select count(*)::int as n from public.metric_snapshots")).rows[0].n,
        2,
      );
      assert.equal((await commit(p.preview_id)).alreadySaved, true);
    });
    await test("manual period corrections preserve true prior asof omissions and notes", async () => {
      for (const scope of ["mtd", "ytd"]) {
        let p = await prepare([
          action({ sales: 100, gross_profit: 50, note: "Prior asof" }, "2020-09-15", scope),
        ]);
        await commit(p.preview_id);
        p = await prepare([
          {
            tool: "correct_period_numbers",
            args: {
              business_date: scope === "mtd" ? "2020-09-30" : "2020-12-31",
              scope,
              gross_profit: 0,
            },
          },
        ]);
        assert.equal(p.records[0].target.business_date, "2020-09-15");
        assert.equal(p.records[0].after.sales, 100);
        assert.equal(p.records[0].after.note, "Prior asof");
        await commit(p.preview_id);
        assert.equal((await current("2020-09-15", scope)).gross_profit, "0");
      }
    });
    await test("partial monthly Hank preserves historical asof and conflicts on a newer dated sibling", async () => {
      const base = await prepare([
        action(
          { sales: 100, gross_profit: 50, tires_sold: 3, car_count: 5, note: "Partial September" },
          "2020-09-15",
          "mtd",
        ),
      ]);
      await commit(base.preview_id);
      const card = await hank([
        {
          tool: "save_monthly_numbers",
          args: { months: [{ year: 2020, month: 9, gross_profit: 20 }] },
        },
      ]);
      assert.equal(card.review.records[0].target.business_date, "2020-09-15");
      assert.equal(card.review.records[0].after.sales, 100);
      const newer = await prepare(
        [action({ sales: 200, gross_profit: 999 }, "2020-09-20", "mtd")],
        "manager",
      );
      await commit(newer.preview_id, "manager");
      assert.equal((await confirmHank(card.id)).conflict, true);
      assert.equal((await current("2020-09-15", "mtd")).gross_profit, "50");
      const full = await hank([
        {
          tool: "save_monthly_numbers",
          args: {
            months: [
              { year: 2020, month: 9, sales: 300, gross_profit: 30, tires_sold: 4, car_count: 9 },
            ],
          },
        },
      ]);
      assert.equal(full.review.records[0].target.business_date, "2020-09-30");
      await confirmHank(full.id);
      assert.equal((await current("2020-09-30", "mtd")).sales, "300");
    });
    await test("stable prepare request identity never silently rebases and different reuse fails", async () => {
      const id = crypto.randomUUID(),
        actions = [action({ sales: 100 })];
      const first = await prepare(actions, "staff", id);
      assert.equal((await prepare(actions, "staff", id)).preview_id, first.preview_id);
      const newer = await prepare([action({ sales: 999 })], "manager");
      await commit(newer.preview_id, "manager");
      assert.equal((await prepare(actions, "staff", id)).preview_id, first.preview_id);
      assert.equal((await commit(first.preview_id)).conflict, true);
      await assert.rejects(prepare([action({ sales: 200 })], "staff", id), /different changes/);
    });
    await test("invalid dates duplicate resolved periods lifecycle and forged correction kind fail closed", async () => {
      await assert.rejects(prepare([action({ sales: 1 }, "9999-01-01")]), /Future/);
      await assert.rejects(prepare([action({ sales: "1" })]), /numeric/);
      await assert.rejects(prepare([action({ car_count: 1.5 })]), /Whole/);
      await assert.rejects(prepare([action({ sales: 1 }), action({ sales: 2 })]), /repeats/);
      await admin();
      const id = crypto.randomUUID();
      await sql("insert into public.imports values($1,$2,'failed','Failed fixture',NULL,NULL)", [
        id,
        shop,
      ]);
      await signIn("manager");
      await assert.rejects(
        sql("select public.prepare_import_metric_write($1,$2,$3,NULL)", [
          id,
          [{ business_date: "2020-01-01", scope: "daily", sales: 1 }],
          crypto.randomUUID(),
        ]),
        /extracted/,
      );
      await assert.rejects(
        hank([
          {
            tool: "correct_period_numbers",
            args: { business_date: "2020-01-01", scope: "mtd", sales: 1 },
          },
        ]),
        /manual review action/,
      );
    });
    await test("explicit productivity deny blocks new cached reviews and commits without leaking notes", async () => {
      const action = {
        tool: "save_technician_productivity",
        args: {
          business_date: "2020-01-01",
          technician: "Josh",
          period_scope: "daily",
          productivity_pct: 90,
          note: "Private existing note",
        },
      };
      const base = await prepare([action], "manager");
      await commit(base.preview_id, "manager");
      const request = crypto.randomUUID(),
        patch = {
          ...action,
          args: {
            business_date: "2020-01-01",
            technician: "Josh",
            period_scope: "daily",
            productivity_pct: 95,
          },
        };
      const review = await prepare([patch], "staff", request);
      assert.equal(Object.hasOwn(review.records[0].before, "note"), false);
      assert.equal(Object.hasOwn(review.records[0].after, "note"), false);
      assert.equal(JSON.stringify(review).includes("Private existing note"), false);
      await commit(review.preview_id);
      await admin();
      await sql(
        "insert into public.role_permissions values($1,'staff','view_productivity',false)",
        [shop],
      );
      await assert.rejects(prepare([patch], "staff", request), /Productivity access is disabled/);
      await assert.rejects(commit(review.preview_id), /Productivity access is disabled/);
      await admin();
      assert.equal(
        (await sql("select productivity_pct,note from public.technician_productivity")).rows[0]
          .productivity_pct,
        "95",
      );
      assert.equal(
        (await sql("select note from public.technician_productivity")).rows[0].note,
        "Private existing note",
      );
      await signIn("owner");
      assert.equal(
        (await sql("select public.can_view_dashboard_productivity($1) as allowed", [shop])).rows[0]
          .allowed,
        true,
      );
    });
    await test("explicit dashboard view denial blocks new cached metric reviews and receipt replay", async () => {
      const request = crypto.randomUUID(),
        actions = [action({ sales: 100 })];
      const review = await prepare(actions, "staff", request);
      await commit(review.preview_id);
      await admin();
      await sql("insert into public.role_permissions values($1,'staff','view_dashboard',false)", [
        shop,
      ]);
      await assert.rejects(
        prepare(actions, "staff", request),
        /Dashboard view permission required/,
      );
      await assert.rejects(commit(review.preview_id), /Dashboard view permission required/);
      await signIn("owner");
      assert.equal(
        (await sql("select public.can_view_shop_metrics($1) as allowed", [shop])).rows[0].allowed,
        true,
      );
    });
    await test("queued duplicate preparation and commit share one immutable receipt", async () => {
      const request = crypto.randomUUID(),
        actions = [action({ sales: 100 })];
      await signIn("staff");
      const reviews = await Promise.all([
        sql("select public.prepare_metric_write($1,$2,$3) as result", [shop, actions, request]),
        sql("select public.prepare_metric_write($1,$2,$3) as result", [shop, actions, request]),
      ]);
      assert.equal(reviews[0].rows[0].result.preview_id, reviews[1].rows[0].result.preview_id);
      const id = reviews[0].rows[0].result.preview_id;
      const results = await Promise.all([
        sql("select public.commit_metric_write($1) as result", [id]),
        sql("select public.commit_metric_write($1) as result", [id]),
      ]);
      assert.equal(results.filter((r) => r.rows[0].result.dataChanged).length, 1);
      assert.equal(results.filter((r) => r.rows[0].result.alreadySaved).length, 1);
      await admin();
      assert.equal(
        (await sql("select count(*)::int as n from public.metric_snapshots")).rows[0].n,
        1,
      );
      assert.equal(
        (await sql("select count(*)::int as n from public.metric_write_receipts")).rows[0].n,
        1,
      );
    });
    await test("period and checked metric target keys remain stable across DateStyle", async () => {
      await signIn("staff");
      await db.exec("SET DateStyle TO ISO,MDY");
      const first = (
        await sql(
          "select public.metric_productivity_period_key('2020-01-02'::date,'daily') daily,public.metric_productivity_period_key('2020-01-02'::date,'historic') legacy",
        )
      ).rows[0];
      const a = await prepare([action({ sales: 100 }, "2020-01-02")]);
      await commit(a.preview_id);
      await db.exec("SET DateStyle TO German,DMY");
      const second = (
        await sql(
          "select public.metric_productivity_period_key('2020-01-02'::date,'daily') daily,public.metric_productivity_period_key('2020-01-02'::date,'historic') legacy",
        )
      ).rows[0];
      const b = await prepare([action({ sales: 200 }, "2020-01-02")]);
      assert.deepEqual(second, first);
      assert.equal(first.daily, "daily:2020-01-02");
      assert.equal(a.records[0].target.key, b.records[0].target.key);
      await db.exec("SET DateStyle TO ISO,MDY");
    });
    await test("annual imported daily reports fit the 500 record limit", async () => {
      await admin();
      const id = crypto.randomUUID();
      await sql(
        "insert into public.imports values($1,$2,'extracted','Leap annual fixture',NULL,NULL)",
        [id, shop],
      );
      const rows = Array.from({ length: 366 }, (_, i) => ({
        business_date: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10),
        scope: "daily",
        sales: i,
        gross_profit: i,
      }));
      await signIn("manager");
      const p = (
        await sql("select public.prepare_import_metric_write($1,$2,$3,NULL) as result", [
          id,
          rows,
          crypto.randomUUID(),
        ])
      ).rows[0].result;
      assert.equal(p.records.length, 366);
      assert.equal((await commit(p.preview_id, "manager")).ok, true);
      await admin();
      assert.equal(
        (await sql("select count(*)::int as n from public.metric_snapshots where source='import'"))
          .rows[0].n,
        366,
      );
    });
    return { passed: tests.length, tests };
  } finally {
    await db.close();
  }
}

export async function checkAmbiguousHistoricalProductivity() {
  const db = new PGlite();
  try {
    await db.exec(
      "\nCREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;\nCREATE SCHEMA auth; CREATE SCHEMA storage;\nGRANT USAGE ON SCHEMA public,auth,storage TO anon,authenticated,service_role;\nCREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$\n SELECT NULLIF(current_setting('request.jwt.claim.sub',true),'')::uuid;\n$$;\nCREATE TABLE public.shops(id uuid PRIMARY KEY,timezone text);\nCREATE TABLE public.shop_members(shop_id uuid,user_id uuid,role text,status text);\nCREATE TABLE public.role_permissions(shop_id uuid,role text,permission text,allowed boolean,UNIQUE(shop_id,role,permission));\nCREATE FUNCTION public.has_shop_access(_shop_id uuid,_user_id uuid DEFAULT auth.uid())\n RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$\n SELECT EXISTS(SELECT 1 FROM public.shop_members WHERE shop_id=_shop_id AND user_id=auth.uid() AND status='approved');\n$$;\nCREATE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$\n SELECT (string_to_array(name,'/'))[1:array_length(string_to_array(name,'/'),1)-1];\n$$;\nCREATE TABLE storage.objects(bucket_id text,name text);\nALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;\nCREATE TYPE public.report_scope AS ENUM ('daily','mtd','ytd');\nCREATE TYPE public.metric_source AS ENUM ('manual','import');\nCREATE TABLE public.imports(id uuid PRIMARY KEY,shop_id uuid,status text,file_name text,reviewed_by uuid,reviewed_at timestamptz);\nCREATE TABLE public.metric_snapshots(\n id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop_id uuid,business_date date,scope public.report_scope,\n sales numeric,gross_profit numeric,tires_sold integer,car_count integer,source public.metric_source,\n import_id uuid,entered_by uuid,note text,flags jsonb,is_current boolean,\n superseded_at timestamptz,superseded_by uuid,created_at timestamptz DEFAULT now());\nCREATE UNIQUE INDEX metric_current_unique ON public.metric_snapshots(shop_id,business_date,scope) WHERE is_current;\nCREATE TABLE public.metric_corrections(\n id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop_id uuid,business_date date,scope public.report_scope,\n field text,previous_value text,new_value text,previous_snapshot_id uuid,new_snapshot_id uuid,\n corrected_by uuid,note text,corrected_at timestamptz DEFAULT now());\nCREATE TABLE public.technician_productivity(\n id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop_id uuid,business_date date,technician text,\n productivity_pct numeric,hours_billed numeric,hours_worked numeric,cars integer,note text,\n entered_by uuid,period_scope text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),\n UNIQUE(shop_id,business_date,technician));\nALTER TABLE public.metric_snapshots ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.metric_corrections ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.technician_productivity ENABLE ROW LEVEL SECURITY;\nGRANT SELECT,INSERT,UPDATE,DELETE ON public.metric_snapshots,public.metric_corrections,public.technician_productivity TO authenticated;\nCREATE POLICY \"shop members read metrics\" ON public.metric_snapshots FOR SELECT TO authenticated USING(public.has_shop_access(shop_id));\nCREATE POLICY \"shop members read productivity\" ON public.technician_productivity FOR SELECT TO authenticated USING(public.has_shop_access(shop_id));\nCREATE POLICY \"shop members create productivity\" ON public.technician_productivity FOR INSERT TO authenticated WITH CHECK(public.has_shop_access(shop_id));\nCREATE POLICY \"shop members update productivity\" ON public.technician_productivity FOR UPDATE TO authenticated USING(public.has_shop_access(shop_id)) WITH CHECK(public.has_shop_access(shop_id));\nCREATE TABLE public.ai_settings(shop_id uuid PRIMARY KEY,disabled_tools text[] DEFAULT '{}');\nCREATE TABLE public.assistant_messages(\n id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop_id uuid,user_id uuid,role text,content text,sources jsonb,\n created_at timestamptz DEFAULT clock_timestamp());\nCREATE TABLE public.ai_actions(\n id uuid PRIMARY KEY DEFAULT gen_random_uuid(),shop_id uuid,user_id uuid,tool text,status text,\n confirmation_required boolean DEFAULT false,confirmed boolean DEFAULT false,source_type text,\n target_table text,target_id text,args jsonb DEFAULT '{}',before_values jsonb,after_values jsonb,error text,\n proposal jsonb,created_at timestamptz DEFAULT clock_timestamp());\nALTER TABLE public.assistant_messages ENABLE ROW LEVEL SECURITY;\nALTER TABLE public.ai_actions ENABLE ROW LEVEL SECURITY;\nGRANT SELECT,INSERT,UPDATE ON public.assistant_messages,public.ai_actions TO authenticated;\nGRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;\n",
    );
    for (const filename of ["0030_private_hank_access.sql", "0032_hank_metric_integrity.sql"])
      await db.exec(
        readFileSync(new URL("../../../drizzle/migrations/" + filename, import.meta.url), "utf8"),
      );
    await db.exec(
      "INSERT INTO public.technician_productivity(shop_id,business_date,technician,period_scope,productivity_pct,note) VALUES('00000000-0000-4000-8000-000000000001','2020-01-01','Josh','monthly',90,'Historical one'),('00000000-0000-4000-8000-000000000001','2020-01-02','JOSH','monthly',95,'Historical two')",
    );
    await assert.rejects(
      db.exec(
        readFileSync(
          new URL(
            "../../../drizzle/migrations/0033_metric_source_consistency.sql",
            import.meta.url,
          ),
          "utf8",
        ),
      ),
      /Ambiguous mechanic period/,
    );
    const rows = (
      await db.query(
        "SELECT technician,productivity_pct,note FROM public.technician_productivity ORDER BY business_date",
      )
    ).rows;
    assert.deepEqual(rows, [
      { technician: "Josh", productivity_pct: "90", note: "Historical one" },
      { technician: "JOSH", productivity_pct: "95", note: "Historical two" },
    ]);
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::int n FROM pg_constraint WHERE conrelid='public.technician_productivity'::regclass AND conname='technician_productivity_shop_id_business_date_technician_key'",
        )
      ).rows[0].n,
      1,
    );
    assert.equal(
      (
        await db.query(
          "SELECT count(*)::int n FROM information_schema.columns WHERE table_schema='public' AND table_name='technician_productivity' AND column_name='revision'",
        )
      ).rows[0].n,
      0,
    );
  } finally {
    await db.close();
  }
}
