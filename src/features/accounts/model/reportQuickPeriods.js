/**
 * Short periods for reports that are read day to day (Reports › Sales, cashier commission):
 * Today, This week (from Monday), This month and Last month, in India time.
 */
const parse = iso => new Date(`${iso}T00:00:00Z`);
const fmt = date => date.toISOString().slice(0, 10);
const addDays = (iso, days) => {
  const date = parse(iso);
  date.setUTCDate(date.getUTCDate() + days);
  return fmt(date);
};

export function quickReportPeriods(today) {
  const date = parse(today);
  const weekday = (date.getUTCDay() + 6) % 7; // Monday = 0
  const monthStart = `${today.slice(0, 8)}01`;
  const lastMonthEnd = addDays(monthStart, -1);
  return [
    { id: "today", label: "Today", from: today, to: today },
    { id: "week", label: "This week", from: addDays(today, -weekday), to: today },
    { id: "month", label: "This month", from: monthStart, to: today },
    { id: "last_month", label: "Last month", from: `${lastMonthEnd.slice(0, 8)}01`, to: lastMonthEnd },
  ];
}
