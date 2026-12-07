#!/usr/bin/env node
/**
 * Live end-to-end integration test against the local OpenLMS server (127.0.0.1:3939).
 * Spawns mcp/bin/openlms-mcp over stdio, exercises all major faculty workflows,
 * and deletes the temporary test course on exit.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BIN = path.resolve(__dirname, "../bin/openlms-mcp");

class StdioMCPClient {
  constructor(binPath) {
    this.proc = spawn(process.execPath, [binPath], {
      stdio: ["pipe", "pipe", "pipe"],
      env: process.env,
    });
    this.nextId = 1;
    this.pending = new Map();
    this.stderr = "";

    this.proc.stderr.on("data", (chunk) => {
      this.stderr += chunk.toString();
    });

    const rl = readline.createInterface({ input: this.proc.stdout });
    rl.on("line", (line) => {
      if (!line.trim()) return;
      const msg = JSON.parse(line);
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        resolve(msg);
      }
    });
  }

  request(method, params = {}) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout waiting for ${method} (stderr: ${this.stderr})`));
      }, 20000);
      this.pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      });
      this.proc.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  async callTool(name, args = {}) {
    const resp = await this.request("tools/call", { name, arguments: args });
    assert.ok(!resp.error, `JSON-RPC error calling ${name}: ${JSON.stringify(resp.error)}`);
    const text = resp.result?.content?.[0]?.text || "";
    assert.equal(resp.result?.isError, false, `Tool ${name} failed: ${text}`);
    return JSON.parse(text);
  }

  close() {
    this.proc.stdin.end();
    this.proc.kill();
  }
}

async function run() {
  const mcp = new StdioMCPClient(BIN);
  let courseId = null;

  try {
    console.log("1. Initialize MCP over stdio...");
    const init = await mcp.request("initialize", {
      protocolVersion: "2025-03-26",
      capabilities: {},
      clientInfo: { name: "openlms-live-test", version: "1.0" },
    });
    assert.equal(init.result.serverInfo.name, "openlms-faculty");

    console.log("2. Check LMS status...");
    const status = await mcp.callTool("get_lms_status");
    assert.equal(status.status, "connected");
    console.log(`   Connected as ${status.user.name} (${status.user.email}) at ${status.base_url}`);

    console.log("3. Create course + auto-enroll learner...");
    const created = await mcp.callTool("create_course", {
      name: "[MCP Test] Distributed Systems",
      course_code: "MCP-TEST",
      default_view: "modules",
    });
    courseId = created.course.id;
    assert.ok(courseId, "Expected course_id");
    assert.equal(created.learner_enrollment.type, "StudentEnrollment");
    console.log(`   Created course #${courseId}`);

    console.log("4. Set syllabus...");
    const syl = await mcp.callTool("set_syllabus", {
      course_id: courseId,
      syllabus_html: "<h2>Course Overview</h2><p>Consensus, replication, and fault tolerance.</p>",
    });
    assert.ok(syl.syllabus_length > 20);

    console.log("5. Create assignment groups...");
    const hwGroup = await mcp.callTool("create_assignment_group", {
      course_id: courseId,
      name: "Homework",
      group_weight: 60,
    });
    const examGroup = await mcp.callTool("create_assignment_group", {
      course_id: courseId,
      name: "Exams",
      group_weight: 40,
    });
    assert.ok(hwGroup.id && examGroup.id);

    console.log("6. Create modules & lecture page...");
    const mod1 = await mcp.callTool("create_module", {
      course_id: courseId,
      name: "Week 1: Raft Consensus",
      unlock_at: "2026-12-10T09:00:00Z",
    });
    const mod2 = await mcp.callTool("create_module", {
      course_id: courseId,
      name: "Week 2: Replication",
      unlock_at: "2026-12-17T09:00:00Z",
    });
    const page = await mcp.callTool("create_page", {
      course_id: courseId,
      title: "Lecture 1 Notes",
      body: "<h1>Raft Overview</h1><p>Leader election and log replication.</p>",
      module_id: mod1.id,
    });
    assert.ok(page.page.url && page.module_item_id);

    console.log("7. Create assignment, rubric, and move assignment across group & module...");
    const asgn = await mcp.callTool("create_assignment", {
      course_id: courseId,
      name: "Lab 1: Leader Election",
      description: "<p>Implement Raft leader election.</p>",
      points_possible: 100,
      due_at: "2026-12-15T23:59:00Z",
      assignment_group_id: hwGroup.id,
      module_id: mod1.id,
    });
    const assignmentId = asgn.assignment.id;
    assert.ok(assignmentId);

    const rubric = await mcp.callTool("create_rubric", {
      course_id: courseId,
      title: "Lab 1 Rubric",
      assignment_id: assignmentId,
      criteria: [
        { description: "Correctness", points: 60 },
        { description: "Code Clarity", points: 40 },
      ],
    });
    assert.ok(rubric.id);

    const moved = await mcp.callTool("move_assignment", {
      course_id: courseId,
      assignment_id: assignmentId,
      assignment_group_id: examGroup.id,
      target_module_id: mod2.id,
      due_at: "2026-12-18T23:59:00Z",
    });
    assert.equal(moved.assignment.assignment_group_id, examGroup.id);
    assert.equal(moved.module_item.module_id, mod2.id);

    console.log("8. Bulk update dates & shift course dates...");
    const bulk = await mcp.callTool("bulk_update_dates", {
      course_id: courseId,
      updates: [{ assignment_id: assignmentId, due_at: "2026-12-19T23:59:00Z" }],
    });
    assert.equal(bulk.updated_count, 1);

    const shifted = await mcp.callTool("shift_course_dates", {
      course_id: courseId,
      delta_days: 3,
    });
    assert.ok(shifted.assignments_shifted.length >= 1);
    assert.ok(shifted.modules_shifted.length >= 2);

    console.log("9. Create Classic Quiz with questions...");
    const quiz = await mcp.callTool("create_quiz", {
      course_id: courseId,
      title: "Quiz 1: Consensus Basics",
      description: "<p>Quick check on Raft fundamentals.</p>",
      module_id: mod1.id,
      questions: [
        {
          question_name: "Quorum",
          question_text: "<p>In a 5-node Raft cluster, what is the minimum quorum size?</p>",
          question_type: "multiple_choice_question",
          points_possible: 5,
          answers: [
            { answer_text: "3", answer_weight: 100 },
            { answer_text: "2", answer_weight: 0 },
            { answer_text: "4", answer_weight: 0 },
          ],
        },
      ],
    });
    assert.equal(quiz.quiz.published, true);
    assert.equal(quiz.questions.length, 1);

    console.log("10. Grade submission & verify gradebook...");
    const graded = await mcp.callTool("grade_submission", {
      course_id: courseId,
      assignment_id: assignmentId,
      grade: 94,
      comment: "Great Raft implementation! Edge case on split votes handled cleanly.",
    });
    assert.equal(graded.score, 94);

    const gradebook = await mcp.callTool("get_gradebook", { course_id: courseId });
    assert.ok(gradebook.students.length >= 1);
    const gradedEntry = gradebook.students[0].assignments.find(
      (a) => a.assignment_id === assignmentId,
    );
    assert.equal(gradedEntry.score, 94);

    console.log("11. Post announcement, discussion & reply...");
    const ann = await mcp.callTool("create_announcement", {
      course_id: courseId,
      title: "Welcome to Distributed Systems!",
      message: "<p>Week 1 materials are now live.</p>",
    });
    assert.equal(ann.is_announcement, true);

    const disc = await mcp.callTool("create_discussion", {
      course_id: courseId,
      title: "CAP Theorem Debate",
      message: "<p>Share an example of AP vs CP tradeoffs.</p>",
    });
    const reply = await mcp.callTool("reply_to_discussion", {
      course_id: courseId,
      topic_id: disc.topic.id,
      message: "<p>Great starting point: compare DynamoDB and Spanner.</p>",
    });
    assert.ok(reply.id);

    console.log("12. Create & move calendar event...");
    const ev = await mcp.callTool("create_calendar_event", {
      course_id: courseId,
      title: "Office Hours",
      start_at: "2026-12-12T17:00:00Z",
      end_at: "2026-12-12T18:00:00Z",
    });
    const movedEv = await mcp.callTool("update_calendar_event", {
      event_id: ev.id,
      start_at: "2026-12-13T17:00:00Z",
      end_at: "2026-12-13T18:00:00Z",
    });
    assert.equal(movedEv.id, ev.id);

    console.log("13. Upload course file...");
    const file = await mcp.callTool("upload_file", {
      course_id: courseId,
      filename: "starter-notes.md",
      content: "# Raft Notes\n\nTerms, election timeouts, and heartbeats.\n",
      module_id: mod1.id,
    });
    assert.ok(file.file.id && file.module_item_id);

    console.log("14. Read MCP resource openlms://overview...");
    const overview = await mcp.request("resources/read", { uri: "openlms://overview" });
    assert.ok(!overview.error);
    const overviewData = JSON.parse(overview.result.contents[0].text);
    assert.ok(overviewData.courses.some((c) => c.id === courseId));

    console.log("ALL 14 LIVE INTEGRATION CHECKS PASSED!");
  } finally {
    if (courseId) {
      try {
        console.log(`Cleaning up temporary test course #${courseId}...`);
        await mcp.callTool("delete_course", { course_id: courseId, event: "delete" });
      } catch (err) {
        console.error(`Cleanup warning: ${err.message}`);
      }
    }
    mcp.close();
  }
}

run().catch((err) => {
  console.error("LIVE INTEGRATION TEST FAILED:", err);
  process.exit(1);
});
