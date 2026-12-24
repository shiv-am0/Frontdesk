/** How a ticket is shown to people: TKT-1001. Shared by the bot and the UI. */
export function ticketRef(ticketNumber: number): string {
  return `TKT-${ticketNumber}`;
}
