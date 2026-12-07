import { describe, expect, it } from "vitest";
import {
  dashboardWeekFromReport,
  formatDashboardWeekRange,
  weeklyGoalNote,
  previousBusinessDay,
} from "./dashboard-week";
import type { NumbersReport } from "./numbers.server";

function report(cars: number | null): NumbersReport {
  return {
    kind: "weekly",
    range: { kind: "weekly", from: "2026-09-14", to: "2026-09-20", label: "Week of 2026-09-14" },
    previousRange: {
      kind: "weekly",
      from: "2025-09-15",
      to: "2025-09-21",
      label: "Week of 2025-09-15",
    },
    shopToday: "2026-09-16",
    basis: "daily-sum",
    as_of: "2026-09-16",
    covered_days: 3,
    complete: false,
    incomplete_months: [],
    comparison_as_of: "2025-09-17",
    comparison_note: "Same elapsed window",
    coverage_note: null,
    productivity_visible: true,
    rows: [
      {
        key: "gross_profit",
        label: "Gross profit",
        format: "currency",
        actual: 12_000,
        goal: 15_000,
        variance: -3_000,
        variance_pct: -20,
        previous: null,
        yoy_diff: null,
        yoy_pct: null,
        adjusted: false,
      },
      {
        key: "tires_sold",
        label: "Tires",
        format: "count",
        actual: 42,
        goal: 50,
        variance: -8,
        variance_pct: -16,
        previous: null,
        yoy_diff: null,
        yoy_pct: null,
        adjusted: false,
      },
      {
        key: "car_count",
        label: "Cars",
        format: "count",
        actual: cars,
        goal: null,
        variance: null,
        variance_pct: null,
        previous: null,
        yoy_diff: null,
        yoy_pct: null,
        adjusted: false,
      },
      {
        key: "mechanic_productivity",
        label: "Mechanic productivity",
        format: "percent",
        actual: 92.4,
        goal: 95,
        variance: -2.6,
        variance_pct: null,
        previous: null,
        yoy_diff: null,
        yoy_pct: null,
        adjusted: false,
      },
    ],
    technicians: [],
    entry_technicians: [],
    goal_rules: {},
    corrections: [],
  };
}

describe("dashboard weekly cards", () => {
  it("uses Friday on Monday and skips weekends throughout daily comparisons", () => {
    expect(previousBusinessDay("2026-09-28")).toBe("2026-09-25");
    expect(previousBusinessDay("2026-09-25")).toBe("2026-09-24");
    expect(previousBusinessDay("2026-09-27")).toBe("2026-09-25");
    expect(previousBusinessDay("2026-01-01")).toBe("2025-12-31");
  });
  it("uses weekly report totals and derives GP per car from aggregate GP and cars", () => {
    expect(dashboardWeekFromReport(report(60))).toMatchObject({
      from: "2026-09-14",
      through: "2026-09-16",
      gross_profit: 12_000,
      tires_sold: 42,
      car_count: 60,
      gp_per_car: 200,
      mechanic_productivity: 92.4,
      goals: { gross_profit: 15_000, tires_sold: 50, car_count: null, mechanic_productivity: 95 },
    });
  });

  it("keeps GP per car unavailable when weekly cars are zero or missing", () => {
    expect(dashboardWeekFromReport(report(0)).gp_per_car).toBeNull();
    expect(dashboardWeekFromReport(report(null)).gp_per_car).toBeNull();
  });

  it("shows progress only for configured positive goals", () => {
    expect(weeklyGoalNote(12_000, 15_000)).toBe("80% of weekly goal");
    expect(weeklyGoalNote(12_000, null)).toBeUndefined();
  });

  it("formats the represented accepted date range", () => {
    expect(formatDashboardWeekRange("2026-09-14", "2026-09-16")).toBe("Sep 14 – 16, 2026");
  });
});
