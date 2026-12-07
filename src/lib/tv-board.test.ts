import { describe, expect, it } from "vitest";
import {
  buildTodaySchedule,
  buildTvBoard,
  checkinElapsed,
  tvTime,
  withinNextTwelveHours,
  workflowStatus,
  type TvBoardJob,
  type TvWorkflowLike,
} from "./tv-board";
const now = Date.parse("2026-09-23T21:00:00Z");
const row = (id: string, extras: Partial<TvBoardJob> = {}): TvBoardJob => ({
  id,
  customer_name: null,
  vehicle_label: null,
  requested_service: null,
  appointment_at: null,
  arrival_at: null,
  job_status: null,
  local_status: null,
  ...extras,
});
describe("TV workflow", () => {
  it("maps check-in to in shop and keeps appointments upcoming", () => {
    expect(workflowStatus(row("a", { job_status: "Checkin" }))).toBe("in_shop");
    expect(workflowStatus(row("a", { job_status: "checked in" }))).toBe("in_shop");
    expect(workflowStatus(row("a", { job_status: "Appointment" }))).toBe("upcoming");
    expect(workflowStatus(row("a", { job_status: "scheduled" }))).toBe("upcoming");
  });
  it("maps checked in, every service stage, and ready", () => {
    expect(workflowStatus(row("a", { job_status: "Checkin" }))).toBe("in_shop");
    for (const status of [
      "Inspecting",
      "(Estimating)",
      "Waiting Approval",
      "(Waiting parts)",
      "Servicing",
      "Parts received",
      "Parts/tires received",
    ])
      expect(workflowStatus(row("a", { job_status: status }))).toBe("in_shop");
    for (const status of ["Ready", "Close", "Closed"])
      expect(workflowStatus(row("a", { job_status: status }))).toBe("done");
    expect(workflowStatus(row("a", { job_status: "New custom stage" }))).toBe("in_shop");
    expect(workflowStatus(row("a", { job_status: "Not completed" }))).toBe("in_shop");
  });
  it("uses a rolling 12-hour window across midnight with exact boundaries", () => {
    expect(withinNextTwelveHours("2026-09-24T09:00:00Z", now)).toBe(true);
    expect(withinNextTwelveHours("2026-09-24T09:00:01Z", now)).toBe(false);
    expect(withinNextTwelveHours("2026-09-23T20:59:59Z", now)).toBe(false);
    expect(withinNextTwelveHours(null, now)).toBe(false);
  });
  it("retains old unfinished visits, removes completed ones, and deduplicates by visit ID", () => {
    const result = buildTvBoard(
      {
        appointments: [
          row("active", { appointment_at: "2026-09-23T22:00:00Z" }),
          row("future", { appointment_at: "2026-09-23T23:00:00Z" }),
          row("tomorrow", { appointment_at: "2026-09-24T13:00:00Z" }),
        ],
        jobs: [row("active", { arrival_at: "2026-09-20T13:00:00Z", job_status: "Inspecting" })],
        jobsWithoutArrival: [row("walkin", { job_status: "Checkin" })],
        done: [row("done", { job_status: "Ready" })],
        timezone: "America/Chicago",
      },
      now,
    );
    expect(result.nextUp.map((r) => r.id)).toEqual(["active", "walkin", "future"]);
    expect(result.counts).toEqual({ inShop: 2, upcoming: 1, done: 1 });
  });
  it("counts only vehicles awaiting pickup, including imports and previously cached rows", () => {
    const ready = row("autoflow:ready", { job_status: "Ready for pickup" });
    const departed = row("autoflow:departed", { job_status: "Picked up" });
    const imported = row("import", { job_status: "Ready" });
    const local = row("staff", { job_status: "Servicing", local_status: "Ready" });
    const board = buildTvBoard(
      {
        appointments: [],
        jobs: [imported],
        jobsWithoutArrival: [local],
        done: [
          ready,
          departed,
          row("closed", { job_status: "Close" }),
          row("cancelled", { job_status: "Cancelled" }),
          row("paid", { job_status: "Paid" }),
          row("local-pickup", { job_status: "Ready", local_status: "Picked up" }),
          row("already-delivered", { job_status: "Delivered", local_status: "Ready" }),
        ],
        timezone: "America/Chicago",
      },
      now,
    );
    expect(board.done.map((job) => job.id).sort()).toEqual(["autoflow:ready", "import", "staff"]);
    expect(board.nextUp.map((job) => job.id)).toEqual(["paid"]);
    expect(board.counts).toEqual({ inShop: 0, upcoming: 0, done: 3 });
  });
  it("does not count a financial-only or conflicted visit as physically present or booked", () => {
    const paid = row("paid", { record_kind: "job", job_status: "Paid" });
    const conflict = row("conflict", { record_kind: "job", job_status: null, needs_review: true });
    const booked = row("booked", {
      record_kind: "appointment",
      appointment_at: "2026-09-23T23:10:00Z",
    });
    const board = buildTvBoard(
      {
        appointments: [booked],
        jobs: [],
        jobsWithoutArrival: [paid, conflict],
        done: [],
        timezone: "UTC",
      },
      now,
    );
    expect(workflowStatus(paid)).toBe("unconfirmed");
    expect(workflowStatus(conflict)).toBe("unconfirmed");
    expect(board.nextUp.map((visit) => visit.id)).toEqual(["paid", "conflict", "booked"]);
    expect(board.counts).toEqual({ upcoming: 1, inShop: 0, done: 0 });
  });
  it("keeps a timed financial-only visit out of the next booked appointment", () => {
    const billed = row("invoiced", {
      record_kind: "job",
      job_status: "Invoiced",
      appointment_at: "2026-09-23T22:00:00Z",
    });
    const screen = buildTvBoard(
      {
        appointments: [],
        jobs: [],
        jobsWithoutArrival: [billed],
        done: [],
        scheduleToday: [billed],
        timezone: "UTC",
      },
      now,
    );
    expect(screen.nextAppointment).toBeNull();
  });
  it("shows explicit shop AM/PM and never fabricates a check-in", () => {
    expect(tvTime("2026-09-24T13:00:00Z", "America/Chicago")).toBe("8:00 AM");
    expect(checkinElapsed(null, now)).toBe("Not checked in");
    expect(checkinElapsed("bad", now)).toBe("Check-in time unavailable");
    expect(checkinElapsed("2026-09-23T19:58:57Z", now)).toBe("1:01:03");
  });
  it("counts the displayed scheduled customers and walk-ins once in their workflow columns", () => {
    const scheduled = row("scheduled", {
      appointment_at: "2026-09-23T14:00:00Z",
      job_status: "Servicing",
    });
    const linked = row("linked", {
      appointment_at: "2026-09-23T22:00:00Z",
      job_status: "Inspecting",
    });
    const future = row("future", { appointment_at: "2026-09-23T23:00:00Z" });
    const ready = row("ready", { job_status: "Ready" });
    const result = buildTvBoard(
      {
        appointments: [linked, future, row("tomorrow", { appointment_at: "2026-09-24T13:00:00Z" })],
        scheduleToday: [scheduled, linked, future, ready, row("closed", { job_status: "Closed" })],
        jobs: [
          linked,
          row("walk-in", { job_status: "Servicing", arrival_at: "2026-09-23T20:00:00Z" }),
        ],
        jobsWithoutArrival: [row("walk-in-checkin", { job_status: "Checkin" })],
        done: [ready],
        timezone: "America/Chicago",
      },
      now,
    );
    expect(result.nextUp.map((job) => job.id)).toEqual([
      "linked",
      "walk-in",
      "walk-in-checkin",
      "future",
      "scheduled",
    ]);
    expect(result.counts).toEqual({ inShop: 4, upcoming: 1, done: 1 });
  });
  it("keeps an unlinked past appointment visible for today's schedule and upcoming queue", () => {
    const past = row("past", { appointment_at: "2026-09-23T14:00:00Z" });
    const result = buildTvBoard(
      {
        appointments: [past],
        jobs: [],
        jobsWithoutArrival: [],
        done: [],
        scheduleToday: [past],
        timezone: "America/Chicago",
      },
      now,
    );
    expect(result.schedule).toEqual([]);
    expect(result.nextUp.map((job) => job.id)).toEqual(["past"]);
    expect(result.nextAppointment).toBeNull();
  });
});

describe("Today's Schedule", () => {
  const workflow = (id: string, extras: Partial<TvWorkflowLike> = {}): TvWorkflowLike => ({
    id,
    customer_name: null,
    vehicle_label: null,
    requested_service: null,
    arrival_at: null,
    job_status: null,
    local_status: null,
    ...extras,
  });

  it("retains a workflow visit's own work-order number in today's schedule", () => {
    const [scheduled] = buildTodaySchedule(
      [],
      [
        workflow("autoflow:visit", {
          repair_order_number: "123456",
          requested_service: "Flat repair",
          appointment_at: "2026-09-23T14:00:00Z",
          record_kind: "job",
          job_status: "Checkin",
        }),
      ],
      "America/Chicago",
      "2026-09-23",
    );
    expect(scheduled).toMatchObject({
      repair_order_number: "123456",
      requested_service: "Flat repair",
    });
  });

  it("does not link imported records that merely share an ID", () => {
    const [scheduled] = buildTodaySchedule(
      [row("42", { appointment_at: "2026-09-23T14:00:00Z" })],
      [workflow("42", { repair_order_number: "other-visit-wo", job_status: "Servicing" })],
      "America/Chicago",
      "2026-09-23",
    );
    expect(scheduled?.repair_order_number).toBeUndefined();
    expect(scheduled?.record_kind).toBe("appointment");
  });

  it("keeps an appointment for the whole shop day, even after its time passes", () => {
    // Shop day 2026-09-23 in America/Chicago runs 2026-09-23T05:00Z .. 2026-09-24T05:00Z.
    const result = buildTodaySchedule(
      [
        row("morning", { appointment_at: "2026-09-23T14:00:00Z" }), // 9am shop time, already past
        row("evening", { appointment_at: "2026-09-24T00:00:00Z" }), // 7pm shop time, still today
        row("tomorrow", { appointment_at: "2026-09-24T14:00:00Z" }), // 9am shop time, next shop day
      ],
      [],
      "America/Chicago",
      "2026-09-23",
    );
    expect(result.map((r) => r.id)).toEqual(["morning", "evening"]);
  });

  it("overlays an AutoFlow ticket onto its booking (shared ID), keeping the booking time", () => {
    const result = buildTodaySchedule(
      [
        row("autoflow:1", {
          record_kind: "appointment",
          customer_name: "Jane Doe",
          vehicle_label: "2020 Ford Explorer",
          requested_service: "Brake service",
          appointment_at: "2026-09-23T14:00:00Z",
          retained_appointment: "fallback",
          needs_review: true,
        }),
      ],
      [
        workflow("autoflow:1", {
          record_kind: "job",
          arrival_at: "2026-09-23T14:05:00Z",
          job_status: "Servicing",
          repair_order_number: "5501",
          requested_service: null,
          needs_review: false,
        }),
      ],
      "America/Chicago",
      "2026-09-23",
    );
    expect(result).toEqual([
      {
        id: "autoflow:1",
        record_kind: "job",
        customer_name: "Jane Doe",
        vehicle_label: "2020 Ford Explorer",
        requested_service: "Brake service",
        appointment_at: "2026-09-23T14:00:00Z",
        arrival_at: "2026-09-23T14:05:00Z",
        job_status: "Servicing",
        local_status: null,
        repair_order_number: "5501",
        needs_review: false,
      },
    ]);
  });

  it("prefers the ticket's own service text over the booking reason", () => {
    const [scheduled] = buildTodaySchedule(
      [row("autoflow:2", { appointment_at: "2026-09-23T14:00:00Z", requested_service: "Booked" })],
      [workflow("autoflow:2", { job_status: "Checkin", requested_service: "RO line items" })],
      "America/Chicago",
      "2026-09-23",
    );
    expect(scheduled?.requested_service).toBe("RO line items");
  });

  it("drops a booking whose shared-ID ticket is closed, with or without a check-in", () => {
    const result = buildTodaySchedule(
      [
        row("autoflow:3", { appointment_at: "2026-09-23T14:00:00Z" }),
        row("autoflow:4", { appointment_at: "2026-09-23T22:00:00Z" }),
        row("autoflow:5", { appointment_at: "2026-09-23T23:00:00Z" }),
      ],
      [
        workflow("autoflow:3", { job_status: "Close", arrival_at: "2026-09-23T14:03:00Z" }),
        workflow("autoflow:4", { job_status: "Close", arrival_at: null }),
      ],
      "America/Chicago",
      "2026-09-23",
    );
    expect(result.map((item) => item.id)).toEqual(["autoflow:5"]);
  });

  it("drops a visit once it is Ready for pickup or closed, and keeps in-shop work", () => {
    const result = buildTodaySchedule(
      [],
      [
        workflow("ready", { appointment_at: "2026-09-23T14:00:00Z", job_status: "Ready" }),
        workflow("closed", { appointment_at: "2026-09-23T14:00:00Z", job_status: "Picked Up" }),
        workflow("close", { appointment_at: "2026-09-23T14:00:00Z", job_status: "Close" }),
        workflow("open", { appointment_at: "2026-09-23T14:00:00Z", job_status: "Servicing" }),
      ],
      "America/Chicago",
      "2026-09-23",
    );
    expect(result.map((r) => r.id)).toEqual(["open"]);
  });

  it("drops a today's booking whose linked ticket is Ready for pickup", () => {
    const result = buildTodaySchedule(
      [
        row("autoflow:32270926", {
          record_kind: "appointment",
          appointment_at: "2026-12-03T21:30:00.000Z",
        }),
      ],
      [
        workflow("autoflow:32270926", {
          record_kind: "job",
          job_status: "Ready",
          arrival_at: "2026-12-03T21:35:49.000Z",
        }),
      ],
      "America/Chicago",
      "2026-12-03",
    );
    expect(result).toEqual([]);
  });
  it("retains the scheduled time when a checked-in visit leaves the active appointments API", () => {
    const result = buildTodaySchedule(
      [],
      [
        workflow("checked-in", {
          appointment_at: "2026-09-23T14:00:00Z",
          arrival_at: "2026-09-23T14:05:00Z",
          job_status: "Servicing",
          record_kind: "job",
          needs_review: false,
        }),
      ],
      "America/Chicago",
      "2026-09-23",
    );
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: "checked-in",
      appointment_at: "2026-09-23T14:00:00Z",
      arrival_at: "2026-09-23T14:05:00Z",
      record_kind: "job",
    });
  });

  it("honors a staff completion override consistently until it is cleared", () => {
    const visit = workflow("staff-closed", {
      appointment_at: "2026-09-23T14:00:00Z",
      job_status: "Servicing",
      local_status: "closed",
    });
    expect(workflowStatus(visit)).toBe("done");
    expect(buildTodaySchedule([], [visit], "America/Chicago", "2026-09-23")).toEqual([]);
    const reopened = { ...visit, local_status: null };
    expect(workflowStatus(reopened)).toBe("in_shop");
    expect(buildTodaySchedule([], [reopened], "America/Chicago", "2026-09-23")).toHaveLength(1);
  });
});

it("normalizes ready aliases while keeping local closure authoritative", async () => {
  const { isReadyStatus, workflowStatus } = await import("./tv-board");
  for (const job_status of [
    "Ready",
    "Ready for pickup",
    " READY_for_pickup ",
    "Ready (for pickup)",
  ]) {
    expect(isReadyStatus(job_status)).toBe(true);
    expect(workflowStatus({ job_status, local_status: null })).toBe("done");
  }
  expect(isReadyStatus("Closed")).toBe(false);
});

describe("AutoFlow booking and ticket linked by shared ID", () => {
  const booking = row("autoflow:42", {
    record_kind: "appointment",
    appointment_at: "2026-09-23T15:00:00Z",
    requested_service: "Appointment service",
    retained_appointment: "fallback",
  });
  const later = row("autoflow:43", {
    record_kind: "appointment",
    appointment_at: "2026-09-23T23:00:00Z",
  });
  const board = (visit: TvBoardJob, column: "jobs" | "done" | "none") => {
    const workflowRows = [visit];
    return buildTvBoard(
      {
        appointments: [booking, later],
        scheduleToday: buildTodaySchedule([booking, later], workflowRows, "UTC", "2026-09-23"),
        jobs: column === "jobs" ? [visit] : [],
        jobsWithoutArrival: [],
        done: column === "done" ? [visit] : [],
        workflowRows,
        timezone: "UTC",
      },
      now,
    );
  };

  it("shows a booking plus its checked-in ticket as one In Shop card with WO and status", () => {
    const visit = row("autoflow:42", {
      record_kind: "job",
      job_status: "Checkin",
      arrival_at: "2026-09-23T15:02:00Z",
      repair_order_number: "7001",
    });
    const result = board(visit, "jobs");
    expect(result.counts).toEqual({ upcoming: 1, inShop: 1, done: 0 });
    const card = result.nextUp.filter((item) => item.id === "autoflow:42");
    expect(card).toHaveLength(1);
    expect(card[0]).toMatchObject({
      job_status: "Checkin",
      repair_order_number: "7001",
      requested_service: "Appointment service",
    });
    const scheduled = result.todaySchedule.find((item) => item.id === "autoflow:42");
    expect(scheduled).toMatchObject({
      record_kind: "job",
      job_status: "Checkin",
      repair_order_number: "7001",
      requested_service: "Appointment service",
      appointment_at: "2026-09-23T15:00:00Z",
    });
    expect(scheduled?.retained_appointment).toBeUndefined();
    expect(result.nextAppointment?.id).toBe("autoflow:43");
  });

  it("moves a Ready ticket's booking out of Upcoming and into Done", () => {
    const visit = row("autoflow:42", {
      record_kind: "job",
      job_status: "Ready",
      arrival_at: "2026-09-23T15:02:00Z",
    });
    const result = board(visit, "done");
    expect(result.counts).toEqual({ upcoming: 1, inShop: 0, done: 1 });
    expect(result.nextUp.map((item) => item.id)).toEqual(["autoflow:43"]);
  });

  it("removes a closed ticket's booking from Upcoming, the count and the next tile", () => {
    for (const arrival_at of ["2026-09-23T15:02:00Z", null]) {
      const visit = row("autoflow:42", { record_kind: "job", job_status: "Close", arrival_at });
      const result = board(visit, "none");
      expect(result.counts).toEqual({ upcoming: 1, inShop: 0, done: 0 });
      expect(result.nextUp.map((item) => item.id)).toEqual(["autoflow:43"]);
      expect(result.todaySchedule.map((item) => item.id)).toEqual(["autoflow:43"]);
      expect(result.nextAppointment?.id).toBe("autoflow:43");
    }
  });

  it("drops a still-scheduled booking from the rolling window once a closed ticket shares its ID", () => {
    const soon = row("autoflow:44", {
      record_kind: "appointment",
      appointment_at: "2026-09-23T22:00:00Z",
    });
    const visit = row("autoflow:44", { record_kind: "job", job_status: "Close" });
    const result = buildTvBoard(
      {
        appointments: [soon],
        scheduleToday: [],
        jobs: [],
        jobsWithoutArrival: [],
        done: [],
        workflowRows: [visit],
        timezone: "UTC",
      },
      now,
    );
    expect(result.counts.upcoming).toBe(0);
    expect(result.nextUp).toEqual([]);
  });
});
