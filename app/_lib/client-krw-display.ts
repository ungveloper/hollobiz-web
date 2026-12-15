// Display only: USD remains the authoritative unit for every budget calculation.
export function approximateKrw(usd: string | null, rate: number | null): string | null {
  if (usd === null || rate === null || !Number.isFinite(rate) || rate < 100 || rate > 10000 || !/^-?\d+(\.\d{1,9})?$/.test(usd)) return null;
  const amount = Number(usd)*rate;
  if (!Number.isFinite(amount) || Math.abs(amount)>Number.MAX_SAFE_INTEGER) return null;
  if (amount !== 0 && Math.abs(amount)<1) return amount<0 ? "0원 미만(1원 미만 차감)" : "1원 미만";
  return `${new Intl.NumberFormat("ko-KR",{maximumFractionDigits:0}).format(amount)}원`;
}
