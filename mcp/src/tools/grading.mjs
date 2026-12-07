import { omitUndefined, requireParam, summarizeSubmission } from "../helpers.mjs";

export function createGradingTools(client) {
  return [
    {
      name: "list_submissions",
      description:
        "List submissions for a specific assignment OR across an entire course (use workflow_state='submitted' to find work waiting to be graded).",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer" },
          assignment_id: {
            type: "integer",
            description:
              "If provided, list submissions for this assignment. If omitted, list submissions across the entire course.",
          },
          workflow_state: {
            type: "string",
            enum: ["submitted", "unsubmitted", "graded", "pending_review"],
            description: "Filter by submission state (e.g., 'submitted' for grading queue).",
          },
          student_ids: {
            type: "array",
            items: { type: "string" },
            description: "Student IDs (defaults to ['all'] when listing course-wide).",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const include = ["submission_comments", "rubric_assessment", "user", "assignment"];

        let submissions;
        if (args.assignment_id) {
          submissions = await client.paginate(
            `/courses/${courseId}/assignments/${args.assignment_id}/submissions`,
            { include },
          );
          if (args.workflow_state) {
            submissions = submissions.filter(
              (s) => s.workflow_state === args.workflow_state,
            );
          }
        } else {
          submissions = await client.paginate(
            `/courses/${courseId}/students/submissions`,
            omitUndefined({
              student_ids: args.student_ids || ["all"],
              workflow_state: args.workflow_state,
              include,
            }),
          );
        }

        return {
          count: submissions.length,
          submissions: submissions.map(summarizeSubmission),
        };
      },
    },

    {
      name: "get_submission",
      description:
        "Read a student's submission in full (text body, URL, file attachment metadata, comments, rubric assessment, and attempt history). Defaults to the local learner if user_id is omitted.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "assignment_id"],
        properties: {
          course_id: { type: "integer" },
          assignment_id: { type: "integer" },
          user_id: {
            type: "integer",
            description: "Student user ID (defaults to local learner).",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const assignmentId = requireParam(args, "assignment_id");
        const userId = args.user_id || (await client.getSelf()).id;
        const sub = await client.get(
          `/courses/${courseId}/assignments/${assignmentId}/submissions/${userId}`,
          {
            include: [
              "submission_comments",
              "rubric_assessment",
              "submission_history",
              "user",
            ],
          },
        );
        return summarizeSubmission(sub);
      },
    },

    {
      name: "grade_submission",
      description:
        "Grade a student's submission: record a score/grade (points, percentage, letter, or pass/fail), leave feedback comments, excuse the assignment, and/or record rubric criterion scores.",
      inputSchema: {
        type: "object",
        required: ["course_id", "assignment_id"],
        properties: {
          course_id: { type: "integer" },
          assignment_id: { type: "integer" },
          user_id: {
            type: "integer",
            description: "Student user ID (defaults to local learner).",
          },
          grade: {
            type: ["string", "number"],
            description:
              "Posted grade (e.g., 92, '92%', 'A-', 'complete', 'incomplete'). Optional if only posting a comment or rubric_assessment.",
          },
          comment: {
            type: "string",
            description: "Feedback comment visible to the student.",
          },
          excuse: {
            type: "boolean",
            description: "Mark submission as excused.",
          },
          rubric_assessment: {
            type: "object",
            description:
              "Map of criterion_id -> { points: number, rating_id?: string, comments?: string }.",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const assignmentId = requireParam(args, "assignment_id");
        const userId = args.user_id || (await client.getSelf()).id;

        const payload = {};
        const submission = omitUndefined({
          posted_grade:
            args.grade !== undefined && args.grade !== null
              ? String(args.grade)
              : undefined,
          excuse: args.excuse,
        });
        if (Object.keys(submission).length > 0) {
          payload.submission = submission;
        }
        if (args.comment) {
          payload.comment = { text_comment: args.comment };
        }
        if (args.rubric_assessment) {
          payload.rubric_assessment = args.rubric_assessment;
        }

        if (Object.keys(payload).length === 0) {
          throw new Error(
            "Provide at least one of grade, comment, excuse, or rubric_assessment.",
          );
        }

        const updated = await client.put(
          `/courses/${courseId}/assignments/${assignmentId}/submissions/${userId}`,
          payload,
        );
        return summarizeSubmission(updated);
      },
    },

    {
      name: "get_gradebook",
      description:
        "Get a course gradebook summary: overall student grade/score plus per-assignment scores, statuses, and missing/late flags.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const [enrollments, assignments, submissions] = await Promise.all([
          client.paginate(`/courses/${courseId}/enrollments`, {
            type: ["StudentEnrollment"],
          }),
          client.paginate(`/courses/${courseId}/assignments`),
          client.paginate(`/courses/${courseId}/students/submissions`, {
            student_ids: ["all"],
          }),
        ]);

        const subByKey = new Map();
        for (const s of submissions) {
          subByKey.set(`${s.user_id}:${s.assignment_id}`, s);
        }

        return {
          course_id: courseId,
          students: enrollments.map((e) => ({
            user_id: e.user_id,
            name: e.user?.name,
            current_score: e.grades?.current_score ?? null,
            current_grade: e.grades?.current_grade ?? null,
            final_score: e.grades?.final_score ?? null,
            final_grade: e.grades?.final_grade ?? null,
            assignments: assignments.map((a) => {
              const sub = subByKey.get(`${e.user_id}:${a.id}`);
              return {
                assignment_id: a.id,
                name: a.name,
                points_possible: a.points_possible,
                due_at: a.due_at,
                workflow_state: sub?.workflow_state || "unsubmitted",
                score: sub?.score ?? null,
                grade: sub?.grade ?? null,
                late: Boolean(sub?.late),
                missing: Boolean(sub?.missing),
                excused: Boolean(sub?.excused),
              };
            }),
          })),
        };
      },
    },

    {
      name: "list_rubrics",
      description: "List rubrics defined in a course.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const rubrics = await client.paginate(`/courses/${courseId}/rubrics`);
        return {
          count: rubrics.length,
          rubrics: rubrics.map((r) => ({
            id: r.id,
            title: r.title,
            points_possible: r.points_possible,
            criteria: r.data,
          })),
        };
      },
    },

    {
      name: "create_rubric",
      description:
        "Create a grading rubric with criteria and rating levels, and optionally attach it to an assignment for grading.",
      inputSchema: {
        type: "object",
        required: ["course_id", "title", "criteria"],
        properties: {
          course_id: { type: "integer" },
          title: { type: "string", description: "Rubric title." },
          assignment_id: {
            type: "integer",
            description: "Optional assignment ID to associate this rubric with.",
          },
          use_for_grading: {
            type: "boolean",
            description: "Use rubric score for assignment grading (default: true when assignment_id is given).",
          },
          free_form_criterion_comments: { type: "boolean" },
          criteria: {
            type: "array",
            description: "List of rubric criteria.",
            items: {
              type: "object",
              required: ["description", "points"],
              properties: {
                description: { type: "string", description: "Short criterion name." },
                long_description: { type: "string" },
                points: { type: "number" },
                ratings: {
                  type: "array",
                  description:
                    "Rating levels (defaults to Full Marks / Partial / No Marks if omitted).",
                  items: {
                    type: "object",
                    required: ["description", "points"],
                    properties: {
                      description: { type: "string" },
                      long_description: { type: "string" },
                      points: { type: "number" },
                    },
                  },
                },
              },
            },
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const title = requireParam(args, "title");
        const criteriaList = requireParam(args, "criteria");
        if (!Array.isArray(criteriaList) || criteriaList.length === 0) {
          throw new Error("criteria must be a non-empty array");
        }

        const criteriaObj = {};
        criteriaList.forEach((c, idx) => {
          const ratingsList =
            Array.isArray(c.ratings) && c.ratings.length > 0
              ? c.ratings
              : [
                  { description: "Full Marks", points: c.points },
                  { description: "No Marks", points: 0 },
                ];
          const ratingsObj = {};
          ratingsList.forEach((r, rIdx) => {
            ratingsObj[String(rIdx)] = omitUndefined({
              description: r.description,
              long_description: r.long_description,
              points: r.points,
            });
          });

          criteriaObj[String(idx)] = omitUndefined({
            description: c.description,
            long_description: c.long_description,
            points: c.points,
            ratings: ratingsObj,
          });
        });

        const payload = {
          rubric: omitUndefined({
            title,
            free_form_criterion_comments: args.free_form_criterion_comments,
            criteria: criteriaObj,
          }),
        };

        if (args.assignment_id) {
          payload.rubric_association = {
            association_id: args.assignment_id,
            association_type: "Assignment",
            use_for_grading: args.use_for_grading !== false,
            purpose: "grading",
          };
        }

        const created = await client.post(`/courses/${courseId}/rubrics`, payload);
        const rubric = created.rubric || created;
        return {
          id: rubric.id,
          title: rubric.title,
          points_possible: rubric.points_possible,
          criteria: rubric.data,
          rubric_association: created.rubric_association,
        };
      },
    },

    {
      name: "delete_rubric",
      description: "Delete a rubric from a course.",
      annotations: { destructiveHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "rubric_id"],
        properties: {
          course_id: { type: "integer" },
          rubric_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const rubricId = requireParam(args, "rubric_id");
        await client.delete(`/courses/${courseId}/rubrics/${rubricId}`);
        return { deleted: true, rubric_id: rubricId };
      },
    },
  ];
}
