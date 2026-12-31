import type { QueueTicket } from "../types";

export type TicketStatusBanner = {
  tone: "info" | "warning";
  message: string;
};

export function getTicketStatusBanner(
  ticket: Pick<QueueTicket, "status" | "queueStatus">,
): TicketStatusBanner | null {
  if (ticket.status === "called") {
    return {
      tone: "info",
      message: "Your number has been called. Please go to the department now.",
    };
  }
  if (ticket.status === "serving") {
    return {
      tone: "info",
      message: "Your services are being handled by the department.",
    };
  }
  if (ticket.status === "waiting" && ticket.queueStatus !== "open") {
    return {
      tone: "warning",
      message: `The department is currently ${ticket.queueStatus}. Your ticket is still saved; please check with the department for service availability.`,
    };
  }
  return null;
}
