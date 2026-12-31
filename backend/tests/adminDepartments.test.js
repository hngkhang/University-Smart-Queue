const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const express = require("express");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
require("dotenv").config({ quiet: true });
const User = require("../models/User");
const Department = require("../models/Department");
const Queue = require("../models/Queue");
const QueueTicket = require("../models/QueueTicket");
const QueueSequence = require("../models/QueueSequence");
const Appointment = require("../models/Appointment");

const databaseName = `sq_dept_test_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
process.env.JWT_SECRET = randomUUID();
let server, base, adminToken, studentToken;
const payload = {
  name: "Academic Services", vietnameseName: "Dịch vụ học vụ",
  description: "Student support", location: "A1-101",
  workingHours: "07:30 - 11:30 | 13:00 - 16:30",
  isActive: true, bookingEnabled: true, bookingWeekdays: [1, 2, 3, 4, 5],
  bookingExcludedDates: [], services: [{ name: "Consultation", estimatedDuration: 15 }],
};
async function request(path, auth, method = "GET", body) {
  const response = await fetch(base + path, {
    method,
    headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: response.status, data: await response.json() };
}

before(async () => {
  await mongoose.connect(process.env.TEST_MONGODB_URI || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/smart_queue",
    { dbName: databaseName, serverSelectionTimeoutMS: 5000 });
  await Promise.all([QueueTicket.init(), QueueSequence.init(), User.init()]);
  const [admin, student] = await User.create([
    { fullName: "Admin", email: "admin@example.test", role: "admin", password: "unused" },
    { fullName: "Student", email: "student@example.test", role: "student", password: "unused" },
  ]);
  adminToken = jwt.sign({ id: String(admin._id), sessionVersion: 0 }, process.env.JWT_SECRET);
  studentToken = jwt.sign({ id: String(student._id), sessionVersion: 0 }, process.env.JWT_SECRET);
  const app = express();
  app.use(express.json());
  app.use("/admin", require("../routes/adminRoutes"));
  app.use("/departments", require("../routes/departmentRoutes"));
  app.use("/queue", require("../routes/queueRoutes"));
  app.use((error, _req, res, _next) => res.status(500).json({ message: error.message }));
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  try {
    if (mongoose.connection.readyState === 1 && mongoose.connection.name === databaseName && databaseName.startsWith("sq_dept_test_"))
      await mongoose.connection.dropDatabase();
  } finally { await mongoose.disconnect(); }
});

test("only admins can manage departments", async () => {
  for (const method of ["GET", "POST"]) {
    assert.equal((await request("/admin/departments", null, method, method === "POST" ? payload : undefined)).status, 401);
    assert.equal((await request("/admin/departments", studentToken, method, method === "POST" ? payload : undefined)).status, 403);
  }
});

test("create, validate, update and archive a department", async () => {
  assert.equal((await request("/admin/departments", adminToken, "POST", { ...payload, workingHours: "invalid" })).status, 400);
  const created = await request("/admin/departments", adminToken, "POST", payload);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.department.id;
  assert.equal((await request("/admin/departments", adminToken, "POST", { ...payload, name: "academic services" })).status, 409);
  assert.equal((await request("/admin/departments", adminToken)).data.departments.length, 1);
  assert.equal(await Queue.countDocuments({ department: id }), 1);
  assert.equal((await Queue.findOne({ department: id }).lean()).isOpen, true);
  const updated = await request(`/admin/departments/${id}`, adminToken, "PUT", { ...payload, name: "Student Services", isActive: false });
  assert.equal(updated.status, 200, JSON.stringify(updated.data));
  assert.equal(updated.data.department.name, "Student Services");
  assert.equal((await Queue.findOne({ department: id }).lean()).isOpen, false);
  const deleted = await request(`/admin/departments/${id}`, adminToken, "DELETE");
  assert.equal(deleted.status, 200, JSON.stringify(deleted.data));
  assert.equal((await request("/admin/departments", adminToken)).data.departments.length, 0);
  assert.equal((await Department.findById(id).lean()).isArchived, true);
  assert.equal((await request(`/admin/departments/${id}`, adminToken, "PUT", payload)).status, 404);
});

test("future appointments prevent department deletion", async () => {
  const created = await request("/admin/departments", adminToken, "POST", { ...payload, name: "Scheduled Office" });
  const id = created.data.department.id;
  const student = await User.findOne({ role: "student" }).lean();
  const startsAt = new Date(Date.now() + 86400000);
  const endsAt = new Date(startsAt.getTime() + 15 * 60000);
  await Appointment.create({ student: student._id, department: id, departmentName: "Scheduled Office",
    location: "A1-101", services: [{ name: "Consultation", estimatedDuration: 15 }],
    estimatedServiceTime: 15, startsAt, endsAt, reservedMinutes: [startsAt.getTime() / 60000] });
  assert.equal((await request(`/admin/departments/${id}`, adminToken, "DELETE")).status, 409);
  assert.equal((await request(`/admin/departments/${id}`, adminToken, "PUT", { ...payload, name: "Scheduled Office", isActive: false })).status, 409);
  assert.equal((await Department.findById(id).lean()).isArchived, false);
});

test("service descriptions survive editing and reject malformed values", async () => {
  const services = [{ ...payload.services[0], description: "  Tư vấn học vụ, không sửa thông tin hóa đơn.  " }];
  const created = await request("/admin/departments", adminToken, "POST", { ...payload, name: "Described Office", services });
  assert.equal(created.status, 201);
  assert.equal(created.data.department.services[0].description, services[0].description.trim());
  const id = created.data.department.id;
  const updated = await request(`/admin/departments/${id}`, adminToken, "PUT", { ...payload, name: "Described Office", services: created.data.department.services });
  assert.equal(updated.status, 200);
  assert.equal((await Department.findById(id).lean()).services[0].description, services[0].description.trim());
  for (const description of [null, 123, "x".repeat(1001)]) {
    assert.equal((await request(`/admin/departments/${id}`, adminToken, "PUT", { ...payload, services: [{ ...payload.services[0], description }] })).status, 400);
  }
});

test("creating an inactive department initializes a closed queue", async () => {
  const created = await request("/admin/departments", adminToken, "POST", {
    ...payload,
    name: "Initially Inactive Office",
    workingHours: "00:00 - 23:59",
    isActive: false,
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.department.id;
  const queue = await Queue.findOne({ department: id }).lean();
  assert.equal(queue.isOpen, false);
  assert.equal(queue.isPaused, false);
  assert.equal((await request(`/departments/${id}`)).data.department.status, "closed");
});

test("deactivating and reactivating a department reopens its queue for students", async () => {
  const basePayload = { ...payload, name: "Faculty of Advanced Education", workingHours: "00:00 - 23:59" };
  const created = await request("/admin/departments", adminToken, "POST", basePayload);
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const id = created.data.department.id;
  assert.equal((await request(`/departments/${id}`)).data.department.status, "open");

  const deactivated = await request(`/admin/departments/${id}`, adminToken, "PUT", { ...basePayload, isActive: false });
  assert.equal(deactivated.status, 200, JSON.stringify(deactivated.data));
  assert.equal((await Queue.findOne({ department: id }).lean()).isOpen, false);
  assert.equal((await request(`/departments/${id}`)).data.department.status, "closed");
  assert.equal((await request("/queue", studentToken, "POST", { departmentId: id, services: ["Consultation"] })).status, 409);

  const reactivated = await request(`/admin/departments/${id}`, adminToken, "PUT", { ...basePayload, isActive: true });
  assert.equal(reactivated.status, 200, JSON.stringify(reactivated.data));
  const queue = await Queue.findOne({ department: id }).lean();
  assert.equal(queue.isOpen, true);
  assert.equal(queue.isPaused, false);
  assert.equal((await request(`/departments/${id}`)).data.department.status, "open");

  const joined = await request("/queue", studentToken, "POST", { departmentId: id, services: ["Consultation"] });
  assert.equal(joined.status, 201, JSON.stringify(joined.data));
  assert.equal((await request(`/queue/${joined.data.ticket._id}/cancel`, studentToken, "PATCH")).status, 200);
});

test("editing an active department preserves paused state and repairs stuck or missing queues", async () => {
  const basePayload = { ...payload, name: "Paused Repair Office", workingHours: "00:00 - 23:59" };
  const created = await request("/admin/departments", adminToken, "POST", basePayload);
  const id = created.data.department.id;

  // Editing an already-active paused office must not unpause it.
  await Queue.updateOne({ department: id }, { $set: { isOpen: true, isPaused: true } });
  const edited = await request(`/admin/departments/${id}`, adminToken, "PUT", { ...basePayload, description: "Updated details" });
  assert.equal(edited.status, 200, JSON.stringify(edited.data));
  let queue = await Queue.findOne({ department: id }).lean();
  assert.equal(queue.isOpen, true);
  assert.equal(queue.isPaused, true);
  assert.equal((await request(`/departments/${id}`)).data.department.status, "paused");

  // Self-heal a department left stuck with isActive=true and queue.isOpen=false.
  await Queue.updateOne({ department: id }, { $set: { isOpen: false, isPaused: false } });
  assert.equal((await request(`/departments/${id}`)).data.department.status, "closed");
  assert.equal((await request(`/admin/departments/${id}`, adminToken, "PUT", basePayload)).status, 200);
  queue = await Queue.findOne({ department: id }).lean();
  assert.equal(queue.isOpen, true);
  assert.equal(queue.isPaused, false);
  assert.equal((await request(`/departments/${id}`)).data.department.status, "open");

  // Recreate a missing queue document on save when active.
  await Queue.deleteMany({ department: id });
  assert.equal((await request(`/departments/${id}`)).data.department.status, "closed");
  assert.equal((await request(`/admin/departments/${id}`, adminToken, "PUT", basePayload)).status, 200);
  assert.equal(await Queue.countDocuments({ department: id }), 1);
  queue = await Queue.findOne({ department: id }).lean();
  assert.equal(queue.isOpen, true);
  assert.equal(queue.isPaused, false);
});

test("reactivating a department after working hours keeps its public status closed", async (t) => {
  const basePayload = { ...payload, name: "After Hours Office", workingHours: "07:30 - 11:30 | 13:00 - 16:30" };
  const created = await request("/admin/departments", adminToken, "POST", { ...basePayload, isActive: false });
  const id = created.data.department.id;

  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-10-12T17:00:00+07:00").getTime() });
  const reactivated = await request(`/admin/departments/${id}`, adminToken, "PUT", { ...basePayload, isActive: true });
  assert.equal(reactivated.status, 200, JSON.stringify(reactivated.data));
  assert.equal((await Queue.findOne({ department: id }).lean()).isOpen, true);
  assert.equal((await request(`/departments/${id}`)).data.department.status, "closed");
});
