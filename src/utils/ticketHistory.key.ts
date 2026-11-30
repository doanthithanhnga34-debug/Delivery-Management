export function getTicketHistoryKey(
  shipperName: string,
): string | null {
  const name = shipperName.trim().toUpperCase();

  return name
    ? `/api/tickets?shipperName=${encodeURIComponent(name)}`
    : null;
}