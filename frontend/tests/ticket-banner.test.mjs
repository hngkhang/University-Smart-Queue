import assert from "node:assert/strict";
import test from "node:test";
import { getTicketStatusBanner } from "../src/services/ticketBanner.ts";

test("called tickets always show only the called instruction, even when the department is paused or closed", () => {
  for (const queueStatus of ["open", "paused", "closed"]) {
    const banner = getTicketStatusBanner({ status: "called", queueStatus });
    assert.deepEqual(banner, {
      tone: "info",
      message: "Your number has been called. Please go to the department now.",
    });
  }
});

test("serving tickets always show only the serving instruction, even when the department is paused or closed", () => {
  for (const queueStatus of ["open", "paused", "closed"]) {
    const banner = getTicketStatusBanner({ status: "serving", queueStatus });
    assert.deepEqual(banner, {
      tone: "info",
      message: "Your services are being handled by the department.",
    });
  }
});

test("waiting tickets show the department paused or closed warning when the queue is not open", () => {
  assert.equal(getTicketStatusBanner({ status: "waiting", queueStatus: "open" }), null);
  for (const queueStatus of ["paused", "closed"]) {
    assert.deepEqual(getTicketStatusBanner({ status: "waiting", queueStatus }), {
      tone: "warning",
      message: `The department is currently ${queueStatus}. Your ticket is still saved; please check with the department for service availability.`,
    });
  }
});

test("terminal tickets show no active status banner", () => {
  for (const status of ["completed", "cancelled", "no_show"]) {
    for (const queueStatus of ["open", "paused", "closed"]) {
      assert.equal(getTicketStatusBanner({ status, queueStatus }), null);
    }
  }
});
