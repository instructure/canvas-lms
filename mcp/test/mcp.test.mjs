import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { OpenLMSClient } from "../src/client.mjs";
import { MCPServer } from "../src/server.mjs";
import { registerFacultyCapabilities } from "../src/tools/index.mjs";

function startMockCanvas(routes) {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const rawBody = Buffer.concat(chunks).toString("utf8");
    let jsonBody = null;
    if (rawBody && (req.headers["content-type"] || "").includes("application/json")) {
      jsonBody = JSON.parse(rawBody);
    }
    const url = new URL(req.url, "http://127.0.0.1");
    requests.push({
      method: req.method,
      path: url.pathname,
      search: url.search,
      headers: req.headers,
      body: jsonBody,
      rawBody,
    });

    const key = `${req.method} ${url.pathname}`;
    const handler = routes[key];
    if (!handler) {
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ errors: [{ message: `No mock for ${key}` }] }));
      return;
    }

    const result = typeof handler === "function" ? handler({ url, body: jsonBody, req }) : handler;
    const status = result?.status || 200;
    const headers = { "content-type": "application/json", ...(result?.headers || {}) };
    const payload = result && "data" in result ? result.data : result;
    res.writeHead(status, headers);
    res.end(JSON.stringify(payload));
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        requests,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

function createTestServer(baseUrl) {
  const client = new OpenLMSClient({ baseUrl, token: "test-token-123" });
  const server = new MCPServer({ name: "openlms-faculty", version: "0.1.0" });
  registerFacultyCapabilities(server, client);
  return server;
}

test("MCP protocol handshake, tools/list, resources/list, prompts/list", async () => {
  const server = createTestServer("http://127.0.0.1:1");

  const init = await server.handleMessage({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1.0" } },
  });
  assert.equal(init.result.protocolVersion, "2025-03-26");
  assert.equal(init.result.serverInfo.name, "openlms-faculty");
  assert.ok(init.result.capabilities.tools);
  assert.ok(init.result.capabilities.resources);
  assert.ok(init.result.capabilities.prompts);

  const notif = await server.handleMessage({
    jsonrpc: "2.0",
    method: "notifications/initialized",
  });
  assert.equal(notif, null);

  const toolsResp = await server.handleMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const names = toolsResp.result.tools.map((t) => t.name);
  assert.ok(names.length >= 50, `Expected >= 50 tools, got ${names.length}`);
  assert.equal(new Set(names).size, names.length, "All tool names must be unique");

  for (const required of [
    "create_course",
    "set_syllabus",
    "create_module",
    "update_module_item",
    "create_page",
    "create_assignment",
    "move_assignment",
    "bulk_update_dates",
    "shift_course_dates",
    "create_quiz",
    "create_quiz_question",
    "grade_submission",
    "get_gradebook",
    "create_rubric",
    "create_announcement",
    "create_calendar_event",
    "upload_file",
  ]) {
    assert.ok(names.includes(required), `Missing expected tool: ${required}`);
  }

  const resResp = await server.handleMessage({ jsonrpc: "2.0", id: 3, method: "resources/list" });
  assert.equal(resResp.result.resources[0].uri, "openlms://overview");

  const promptsResp = await server.handleMessage({ jsonrpc: "2.0", id: 4, method: "prompts/list" });
  assert.ok(promptsResp.result.prompts.some((p) => p.name === "design_course"));
  assert.ok(promptsResp.result.prompts.some((p) => p.name === "grade_pending_submissions"));
});

test("create_course publishes and auto-enrolls local learner", async () => {
  const mock = await startMockCanvas({
    "POST /api/v1/accounts/1/courses": ({ body }) => ({
      id: 42,
      name: body.course.name,
      course_code: body.course.course_code,
      workflow_state: body.offer ? "available" : "unpublished",
      default_view: body.course.default_view,
    }),
    "GET /api/v1/users/self": { id: 1, name: "Kevin", email: "you@openlms.local" },
    "POST /api/v1/courses/42/enrollments": ({ body }) => ({
      id: 99,
      course_id: 42,
      user_id: body.enrollment.user_id,
      type: body.enrollment.type,
      enrollment_state: body.enrollment.enrollment_state,
    }),
  });

  try {
    const server = createTestServer(mock.baseUrl);
    const resp = await server.handleMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: {
        name: "create_course",
        arguments: { name: "Systems Engineering", course_code: "SYS101" },
      },
    });
    assert.equal(resp.result.isError, false);
    const parsed = JSON.parse(resp.result.content[0].text);
    assert.equal(parsed.course.id, 42);
    assert.equal(parsed.course.workflow_state, "available");
    assert.equal(parsed.learner_enrollment.type, "StudentEnrollment");
    assert.equal(mock.requests[0].headers.authorization, "Bearer test-token-123");
  } finally {
    await mock.close();
  }
});

test("move_assignment moves group, dates, and module item", async () => {
  const mock = await startMockCanvas({
    "PUT /api/v1/courses/10/assignments/7": ({ body }) => ({
      id: 7,
      course_id: 10,
      name: "HW 1",
      assignment_group_id: body.assignment.assignment_group_id,
      position: body.assignment.position,
      due_at: body.assignment.due_at,
    }),
    "GET /api/v1/courses/10/modules": [
      {
        id: 100,
        name: "Week 1",
        items: [{ id: 501, module_id: 100, type: "Assignment", content_id: 7, position: 1 }],
      },
      { id: 200, name: "Week 2", items: [] },
    ],
    "PUT /api/v1/courses/10/modules/100/items/501": ({ body }) => ({
      id: 501,
      module_id: body.module_item.module_id,
      position: body.module_item.position,
    }),
  });

  try {
    const server = createTestServer(mock.baseUrl);
    const resp = await server.handleMessage({
      jsonrpc: "2.0",
      id: 11,
      method: "tools/call",
      params: {
        name: "move_assignment",
        arguments: {
          course_id: 10,
          assignment_id: 7,
          assignment_group_id: 5,
          position: 2,
          target_module_id: 200,
          module_position: 1,
          due_at: "2026-12-20T23:59:00Z",
        },
      },
    });
    assert.equal(resp.result.isError, false);
    const parsed = JSON.parse(resp.result.content[0].text);
    assert.equal(parsed.assignment.assignment_group_id, 5);
    assert.equal(parsed.assignment.due_at, "2026-12-20T23:59:00Z");
    assert.equal(parsed.module_item.module_id, 200);
  } finally {
    await mock.close();
  }
});

test("shift_course_dates shifts assignments, modules, and calendar events", async () => {
  const updated = [];
  const mock = await startMockCanvas({
    "GET /api/v1/courses/10/assignments": [
      { id: 1, name: "Lab 1", due_at: "2026-12-10T23:59:00.000Z" },
    ],
    "PUT /api/v1/courses/10/assignments/1": ({ body }) => {
      updated.push(["assignment", body.assignment.due_at]);
      return { id: 1, ...body.assignment };
    },
    "GET /api/v1/courses/10/modules": [
      { id: 2, name: "Week 2", unlock_at: "2026-12-08T09:00:00.000Z" },
    ],
    "PUT /api/v1/courses/10/modules/2": ({ body }) => {
      updated.push(["module", body.module.unlock_at]);
      return { id: 2, ...body.module };
    },
    "GET /api/v1/calendar_events": [
      {
        id: 3,
        title: "Lecture 2",
        start_at: "2026-12-09T14:00:00.000Z",
        end_at: "2026-12-09T15:00:00.000Z",
      },
    ],
    "PUT /api/v1/calendar_events/3": ({ body }) => {
      updated.push(["event", body.calendar_event.start_at]);
      return { id: 3, ...body.calendar_event };
    },
  });

  try {
    const server = createTestServer(mock.baseUrl);
    const resp = await server.handleMessage({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/call",
      params: {
        name: "shift_course_dates",
        arguments: { course_id: 10, delta_days: 7 },
      },
    });
    assert.equal(resp.result.isError, false);
    assert.deepEqual(updated, [
      ["assignment", "2026-12-17T23:59:00.000Z"],
      ["module", "2026-12-15T09:00:00.000Z"],
      ["event", "2026-12-16T14:00:00.000Z"],
    ]);
  } finally {
    await mock.close();
  }
});

test("create_quiz creates quiz with questions and publishes", async () => {
  const mock = await startMockCanvas({
    "POST /api/v1/courses/10/quizzes": ({ body }) => ({
      id: 55,
      title: body.quiz.title,
      published: body.quiz.published,
    }),
    "POST /api/v1/courses/10/quizzes/55/questions": ({ body }) => ({
      id: 88,
      quiz_id: 55,
      question_text: body.question.question_text,
      points_possible: body.question.points_possible,
    }),
    "PUT /api/v1/courses/10/quizzes/55": ({ body }) => ({
      id: 55,
      title: "Quiz 1",
      published: body.quiz.published,
      question_count: 1,
      points_possible: 5,
    }),
  });

  try {
    const server = createTestServer(mock.baseUrl);
    const resp = await server.handleMessage({
      jsonrpc: "2.0",
      id: 13,
      method: "tools/call",
      params: {
        name: "create_quiz",
        arguments: {
          course_id: 10,
          title: "Quiz 1",
          questions: [
            {
              question_text: "<p>2 + 2 = ?</p>",
              question_type: "multiple_choice_question",
              points_possible: 5,
              answers: [
                { answer_text: "4", answer_weight: 100 },
                { answer_text: "5", answer_weight: 0 },
              ],
            },
          ],
        },
      },
    });
    assert.equal(resp.result.isError, false);
    const parsed = JSON.parse(resp.result.content[0].text);
    assert.equal(parsed.quiz.published, true);
    assert.equal(parsed.questions.length, 1);
    assert.equal(parsed.questions[0].points_possible, 5);
  } finally {
    await mock.close();
  }
});

test("grade_submission sends grade, comment, and rubric_assessment", async () => {
  const mock = await startMockCanvas({
    "GET /api/v1/users/self": { id: 1, name: "Kevin" },
    "PUT /api/v1/courses/10/assignments/7/submissions/1": ({ body }) => ({
      id: 300,
      assignment_id: 7,
      user_id: 1,
      grade: body.submission.posted_grade,
      score: Number(body.submission.posted_grade),
      workflow_state: "graded",
      submission_comments: [{ id: 1, comment: body.comment.text_comment }],
      rubric_assessment: body.rubric_assessment,
    }),
  });

  try {
    const server = createTestServer(mock.baseUrl);
    const resp = await server.handleMessage({
      jsonrpc: "2.0",
      id: 14,
      method: "tools/call",
      params: {
        name: "grade_submission",
        arguments: {
          course_id: 10,
          assignment_id: 7,
          grade: 95,
          comment: "Strong analysis of consensus protocols.",
          rubric_assessment: { _1234: { points: 50, comments: "Clear proof" } },
        },
      },
    });
    assert.equal(resp.result.isError, false);
    const parsed = JSON.parse(resp.result.content[0].text);
    assert.equal(parsed.score, 95);
    assert.equal(parsed.submission_comments[0].comment, "Strong analysis of consensus protocols.");
    assert.equal(parsed.rubric_assessment._1234.points, 50);
  } finally {
    await mock.close();
  }
});

test("API errors surface cleanly as MCP tool isError=true", async () => {
  const mock = await startMockCanvas({
    "GET /api/v1/courses/9999": {
      status: 404,
      data: { errors: [{ message: "The specified resource does not exist." }] },
    },
  });

  try {
    const server = createTestServer(mock.baseUrl);
    const resp = await server.handleMessage({
      jsonrpc: "2.0",
      id: 15,
      method: "tools/call",
      params: { name: "get_course", arguments: { course_id: 9999 } },
    });
    assert.equal(resp.result.isError, true);
    assert.match(resp.result.content[0].text, /404/);
    assert.match(resp.result.content[0].text, /does not exist/);
  } finally {
    await mock.close();
  }
});

test("announcements, discussions, and replies hit discussion_topics endpoints", async () => {
  const mock = await startMockCanvas({
    "POST /api/v1/courses/10/discussion_topics": ({ body }) => ({
      id: body.is_announcement ? 701 : 702,
      title: body.title,
      message: body.message,
      is_announcement: Boolean(body.is_announcement),
      published: body.published,
    }),
    "POST /api/v1/courses/10/discussion_topics/702/entries": ({ body }) => ({
      id: 801,
      message: body.message,
    }),
  });

  try {
    const server = createTestServer(mock.baseUrl);
    const ann = await server.handleMessage({
      jsonrpc: "2.0",
      id: 16,
      method: "tools/call",
      params: {
        name: "create_announcement",
        arguments: { course_id: 10, title: "Welcome", message: "<p>Hi</p>" },
      },
    });
    assert.equal(ann.result.isError, false);
    assert.equal(JSON.parse(ann.result.content[0].text).is_announcement, true);

    const disc = await server.handleMessage({
      jsonrpc: "2.0",
      id: 17,
      method: "tools/call",
      params: {
        name: "create_discussion",
        arguments: { course_id: 10, title: "Week 1 Q&A", message: "<p>Ask here</p>" },
      },
    });
    assert.equal(disc.result.isError, false);
    assert.equal(JSON.parse(disc.result.content[0].text).topic.id, 702);

    const reply = await server.handleMessage({
      jsonrpc: "2.0",
      id: 18,
      method: "tools/call",
      params: {
        name: "reply_to_discussion",
        arguments: { course_id: 10, topic_id: 702, message: "<p>Great question!</p>" },
      },
    });
    assert.equal(reply.result.isError, false);
    assert.equal(JSON.parse(reply.result.content[0].text).id, 801);
  } finally {
    await mock.close();
  }
});
