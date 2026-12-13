export function monthlyWindow(now = new Date()) {
  const kst = new Date(now.getTime() + 9 * 60 * 60 * 1000);
  const lastDay = new Date(Date.UTC(kst.getUTCFullYear(), kst.getUTCMonth() + 1, 0));
  return {
    startDate: kst.toISOString().slice(0, 8) + '01',
    endDate: lastDay.toISOString().slice(0, 10),
  };
}
