import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

export const commitMetricWrite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ previewId: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    const { commitPreparedMetricWrite } = await import("./metric-write.server");
    return commitPreparedMetricWrite(context.supabase, data.previewId);
  });
