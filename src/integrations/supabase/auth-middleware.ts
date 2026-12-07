import { createMiddleware } from "@tanstack/react-start";
import { demoClient, DEMO_USER_ID } from "@/demo/client";
export const requireSupabaseAuth = createMiddleware({ type: "function" }).server(
  ({ next }) => next({context:{supabase:demoClient,userId:DEMO_USER_ID,claims:{sub:DEMO_USER_ID}}}),
);
