import {
  omitUndefined,
  requireParam,
  shiftIsoDate,
  summarizeAssignment,
} from "../helpers.mjs";

export function createAssignmentTools(client) {
  return [
    {
      name: "list_assignment_groups",
      description:
        "List assignment groups (grading categories and weights) in a course, optionally including their assignments.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer" },
          include_assignments: {
            type: "boolean",
            description: "Include assignments inside each group (default: false).",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const groups = await client.paginate(
          `/courses/${courseId}/assignment_groups`,
          args.include_assignments ? { include: ["assignments"] } : {},
        );
        return {
          count: groups.length,
          assignment_groups: groups.map((g) =>
            omitUndefined({
              id: g.id,
              name: g.name,
              position: g.position,
              group_weight: g.group_weight,
              rules: g.rules,
              assignments: Array.isArray(g.assignments)
                ? g.assignments.map(summarizeAssignment)
                : undefined,
            }),
          ),
        };
      },
    },

    {
      name: "create_assignment_group",
      description:
        "Create a grading category / assignment group (e.g., 'Homework', 'Exams', 'Projects') with optional weight and drop rules.",
      inputSchema: {
        type: "object",
        required: ["course_id", "name"],
        properties: {
          course_id: { type: "integer" },
          name: { type: "string" },
          group_weight: {
            type: "number",
            description: "Percentage weight of final grade (e.g., 30 for 30%).",
          },
          position: { type: "integer" },
          drop_lowest: { type: "integer", description: "Number of lowest scores to drop." },
          drop_highest: { type: "integer", description: "Number of highest scores to drop." },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const name = requireParam(args, "name");
        const rules = omitUndefined({
          drop_lowest: args.drop_lowest,
          drop_highest: args.drop_highest,
        });
        const body = omitUndefined({
          name,
          group_weight: args.group_weight,
          position: args.position,
          rules: Object.keys(rules).length ? rules : undefined,
        });
        return client.post(`/courses/${courseId}/assignment_groups`, body);
      },
    },

    {
      name: "update_assignment_group",
      description: "Update an assignment group's name, weight, position, or drop rules.",
      inputSchema: {
        type: "object",
        required: ["course_id", "assignment_group_id"],
        properties: {
          course_id: { type: "integer" },
          assignment_group_id: { type: "integer" },
          name: { type: "string" },
          group_weight: { type: "number" },
          position: { type: "integer" },
          drop_lowest: { type: "integer" },
          drop_highest: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const groupId = requireParam(args, "assignment_group_id");
        const rules = omitUndefined({
          drop_lowest: args.drop_lowest,
          drop_highest: args.drop_highest,
        });
        const body = omitUndefined({
          name: args.name,
          group_weight: args.group_weight,
          position: args.position,
          rules: Object.keys(rules).length ? rules : undefined,
        });
        return client.put(`/courses/${courseId}/assignment_groups/${groupId}`, body);
      },
    },

    {
      name: "delete_assignment_group",
      description:
        "Delete an assignment group, optionally moving its assignments to another group.",
      annotations: { destructiveHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "assignment_group_id"],
        properties: {
          course_id: { type: "integer" },
          assignment_group_id: { type: "integer" },
          move_assignments_to: {
            type: "integer",
            description: "Target assignment_group_id to move existing assignments into.",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const groupId = requireParam(args, "assignment_group_id");
        return client.delete(
          `/courses/${courseId}/assignment_groups/${groupId}`,
          omitUndefined({ move_assignments_to: args.move_assignments_to }),
        );
      },
    },

    {
      name: "list_assignments",
      description:
        "List assignments in a course, with optional filtering by bucket (upcoming, overdue, ungraded, etc.) or search term.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer" },
          search_term: { type: "string" },
          bucket: {
            type: "string",
            enum: [
              "past",
              "overdue",
              "undated",
              "ungraded",
              "unsubmitted",
              "upcoming",
              "future",
            ],
          },
          order_by: { type: "string", enum: ["position", "name", "due_at"] },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const assignments = await client.paginate(
          `/courses/${courseId}/assignments`,
          omitUndefined({
            search_term: args.search_term,
            bucket: args.bucket,
            order_by: args.order_by,
          }),
        );
        return {
          count: assignments.length,
          assignments: assignments.map(summarizeAssignment),
        };
      },
    },

    {
      name: "get_assignment",
      description: "Get full details of an assignment, including description, dates, and rubric.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "assignment_id"],
        properties: {
          course_id: { type: "integer" },
          assignment_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const assignmentId = requireParam(args, "assignment_id");
        const assignment = await client.get(
          `/courses/${courseId}/assignments/${assignmentId}`,
        );
        return summarizeAssignment(assignment);
      },
    },

    {
      name: "create_assignment",
      description:
        "Create an assignment in a course (defaults to published, online_text_entry + online_upload). Optionally adds it directly to a module.",
      inputSchema: {
        type: "object",
        required: ["course_id", "name"],
        properties: {
          course_id: { type: "integer" },
          name: { type: "string", description: "Assignment title." },
          description: { type: "string", description: "HTML prompt/instructions." },
          points_possible: { type: "number", description: "Maximum points (default: 100)." },
          grading_type: {
            type: "string",
            enum: ["points", "percent", "letter_grade", "pass_fail", "gpa_scale", "not_graded"],
            description: "Grading display type (default: 'points').",
          },
          submission_types: {
            type: "array",
            items: {
              type: "string",
              enum: [
                "online_text_entry",
                "online_upload",
                "online_url",
                "none",
                "on_paper",
              ],
            },
            description:
              "Allowed submission types (default: ['online_text_entry', 'online_upload']).",
          },
          allowed_extensions: {
            type: "array",
            items: { type: "string" },
            description: "Allowed file extensions for uploads (e.g., ['pdf', 'py', 'md']).",
          },
          due_at: { type: "string", description: "ISO 8601 due date/time." },
          unlock_at: { type: "string", description: "ISO 8601 unlock/available-from date/time." },
          lock_at: { type: "string", description: "ISO 8601 lock/available-until date/time." },
          assignment_group_id: { type: "integer" },
          position: { type: "integer" },
          published: { type: "boolean", description: "Publish immediately (default: true)." },
          omit_from_final_grade: { type: "boolean" },
          module_id: {
            type: "integer",
            description: "Optional module ID to automatically add this assignment to.",
          },
          module_position: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const name = requireParam(args, "name");

        const created = await client.post(`/courses/${courseId}/assignments`, {
          assignment: omitUndefined({
            name,
            description: args.description,
            points_possible: args.points_possible ?? 100,
            grading_type: args.grading_type || "points",
            submission_types: args.submission_types || [
              "online_text_entry",
              "online_upload",
            ],
            allowed_extensions: args.allowed_extensions,
            due_at: args.due_at,
            unlock_at: args.unlock_at,
            lock_at: args.lock_at,
            assignment_group_id: args.assignment_group_id,
            position: args.position,
            published: args.published !== false,
            omit_from_final_grade: args.omit_from_final_grade,
          }),
        });

        let moduleItem = null;
        if (args.module_id) {
          moduleItem = await client.post(
            `/courses/${courseId}/modules/${args.module_id}/items`,
            {
              module_item: omitUndefined({
                type: "Assignment",
                content_id: created.id,
                position: args.module_position,
              }),
            },
          );
        }

        return omitUndefined({
          assignment: summarizeAssignment(created),
          module_item_id: moduleItem?.id,
        });
      },
    },

    {
      name: "update_assignment",
      description:
        "Update an assignment's title, instructions, points, dates (due_at/unlock_at/lock_at), submission types, group, position, or publish state.",
      inputSchema: {
        type: "object",
        required: ["course_id", "assignment_id"],
        properties: {
          course_id: { type: "integer" },
          assignment_id: { type: "integer" },
          name: { type: "string" },
          description: { type: "string" },
          points_possible: { type: "number" },
          grading_type: {
            type: "string",
            enum: ["points", "percent", "letter_grade", "pass_fail", "gpa_scale", "not_graded"],
          },
          submission_types: { type: "array", items: { type: "string" } },
          allowed_extensions: { type: "array", items: { type: "string" } },
          due_at: { type: ["string", "null"], description: "ISO 8601 due date or null to clear." },
          unlock_at: { type: ["string", "null"], description: "ISO 8601 unlock date or null to clear." },
          lock_at: { type: ["string", "null"], description: "ISO 8601 lock date or null to clear." },
          assignment_group_id: { type: "integer" },
          position: { type: "integer" },
          published: { type: "boolean" },
          omit_from_final_grade: { type: "boolean" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const assignmentId = requireParam(args, "assignment_id");
        const updated = await client.put(
          `/courses/${courseId}/assignments/${assignmentId}`,
          {
            assignment: omitUndefined({
              name: args.name,
              description: args.description,
              points_possible: args.points_possible,
              grading_type: args.grading_type,
              submission_types: args.submission_types,
              allowed_extensions: args.allowed_extensions,
              due_at: args.due_at,
              unlock_at: args.unlock_at,
              lock_at: args.lock_at,
              assignment_group_id: args.assignment_group_id,
              position: args.position,
              published: args.published,
              omit_from_final_grade: args.omit_from_final_grade,
            }),
          },
        );
        return summarizeAssignment(updated);
      },
    },

    {
      name: "move_assignment",
      description:
        "Move an assignment to another assignment group, position, and/or module, and optionally update its due/unlock/lock dates in a single call.",
      inputSchema: {
        type: "object",
        required: ["course_id", "assignment_id"],
        properties: {
          course_id: { type: "integer" },
          assignment_id: { type: "integer" },
          assignment_group_id: { type: "integer", description: "Target assignment group ID." },
          position: { type: "integer", description: "New 1-based position within the group." },
          target_module_id: {
            type: "integer",
            description:
              "Target module ID. Moves the assignment's existing module item if found, or adds it to the target module.",
          },
          module_position: { type: "integer", description: "1-based position inside target_module_id." },
          due_at: { type: ["string", "null"] },
          unlock_at: { type: ["string", "null"] },
          lock_at: { type: ["string", "null"] },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const assignmentId = requireParam(args, "assignment_id");

        const assignmentPatch = omitUndefined({
          assignment_group_id: args.assignment_group_id,
          position: args.position,
          due_at: args.due_at,
          unlock_at: args.unlock_at,
          lock_at: args.lock_at,
        });

        let updatedAssignment = null;
        if (Object.keys(assignmentPatch).length > 0) {
          updatedAssignment = await client.put(
            `/courses/${courseId}/assignments/${assignmentId}`,
            { assignment: assignmentPatch },
          );
        }

        let moduleMove = null;
        if (args.target_module_id) {
          const modules = await client.paginate(`/courses/${courseId}/modules`, {
            include: ["items"],
          });
          let existingItem = null;
          for (const mod of modules) {
            const match = (mod.items || []).find(
              (item) =>
                item.type === "Assignment" &&
                Number(item.content_id) === Number(assignmentId),
            );
            if (match) {
              existingItem = { moduleId: mod.id, item: match };
              break;
            }
          }

          if (existingItem) {
            moduleMove = await client.put(
              `/courses/${courseId}/modules/${existingItem.moduleId}/items/${existingItem.item.id}`,
              {
                module_item: omitUndefined({
                  module_id: args.target_module_id,
                  position: args.module_position,
                }),
              },
            );
          } else {
            moduleMove = await client.post(
              `/courses/${courseId}/modules/${args.target_module_id}/items`,
              {
                module_item: omitUndefined({
                  type: "Assignment",
                  content_id: assignmentId,
                  position: args.module_position,
                }),
              },
            );
          }
        }

        return omitUndefined({
          assignment: updatedAssignment ? summarizeAssignment(updatedAssignment) : undefined,
          module_item: moduleMove
            ? {
                id: moduleMove.id,
                module_id: moduleMove.module_id,
                position: moduleMove.position,
              }
            : undefined,
        });
      },
    },

    {
      name: "bulk_update_dates",
      description:
        "Update due_at, unlock_at, and/or lock_at across multiple assignments in a course synchronously in one call.",
      inputSchema: {
        type: "object",
        required: ["course_id", "updates"],
        properties: {
          course_id: { type: "integer" },
          updates: {
            type: "array",
            description: "List of assignment date updates.",
            items: {
              type: "object",
              required: ["assignment_id"],
              properties: {
                assignment_id: { type: "integer" },
                due_at: { type: ["string", "null"] },
                unlock_at: { type: ["string", "null"] },
                lock_at: { type: ["string", "null"] },
              },
            },
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const updates = requireParam(args, "updates");
        if (!Array.isArray(updates) || updates.length === 0) {
          throw new Error("updates must be a non-empty array");
        }

        const results = await Promise.all(
          updates.map(async (item) => {
            const updated = await client.put(
              `/courses/${courseId}/assignments/${item.assignment_id}`,
              {
                assignment: omitUndefined({
                  due_at: item.due_at,
                  unlock_at: item.unlock_at,
                  lock_at: item.lock_at,
                }),
              },
            );
            return {
              id: updated.id,
              name: updated.name,
              due_at: updated.due_at,
              unlock_at: updated.unlock_at,
              lock_at: updated.lock_at,
            };
          }),
        );

        return { updated_count: results.length, assignments: results };
      },
    },

    {
      name: "shift_course_dates",
      description:
        "Shift all assignment due/unlock/lock dates, module unlock dates, and course calendar events in a course by a number of days (e.g., +7 to push everything out a week, -3 to pull earlier).",
      inputSchema: {
        type: "object",
        required: ["course_id", "delta_days"],
        properties: {
          course_id: { type: "integer" },
          delta_days: {
            type: "number",
            description: "Number of days to shift dates by (positive = later, negative = earlier).",
          },
          include_assignments: { type: "boolean", description: "Default: true." },
          include_modules: { type: "boolean", description: "Default: true." },
          include_calendar_events: { type: "boolean", description: "Default: true." },
          dry_run: {
            type: "boolean",
            description: "If true, preview the date shifts without modifying anything.",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const deltaDays = requireParam(args, "delta_days");
        const dryRun = Boolean(args.dry_run);
        const summary = {
          course_id: courseId,
          delta_days: deltaDays,
          dry_run: dryRun,
          assignments_shifted: [],
          modules_shifted: [],
          calendar_events_shifted: [],
        };

        if (args.include_assignments !== false) {
          const assignments = await client.paginate(`/courses/${courseId}/assignments`);
          for (const a of assignments) {
            if (!a.due_at && !a.unlock_at && !a.lock_at) continue;
            const patch = omitUndefined({
              due_at: a.due_at ? shiftIsoDate(a.due_at, deltaDays) : undefined,
              unlock_at: a.unlock_at ? shiftIsoDate(a.unlock_at, deltaDays) : undefined,
              lock_at: a.lock_at ? shiftIsoDate(a.lock_at, deltaDays) : undefined,
            });
            if (!dryRun) {
              await client.put(`/courses/${courseId}/assignments/${a.id}`, {
                assignment: patch,
              });
            }
            summary.assignments_shifted.push({ id: a.id, name: a.name, ...patch });
          }
        }

        if (args.include_modules !== false) {
          const modules = await client.paginate(`/courses/${courseId}/modules`);
          for (const m of modules) {
            if (!m.unlock_at) continue;
            const newUnlock = shiftIsoDate(m.unlock_at, deltaDays);
            if (!dryRun) {
              await client.put(`/courses/${courseId}/modules/${m.id}`, {
                module: { unlock_at: newUnlock },
              });
            }
            summary.modules_shifted.push({ id: m.id, name: m.name, unlock_at: newUnlock });
          }
        }

        if (args.include_calendar_events !== false) {
          const events = await client.paginate("/calendar_events", {
            context_codes: [`course_${courseId}`],
            all_events: true,
          });
          for (const ev of events) {
            if (!ev.start_at && !ev.end_at) continue;
            const patch = omitUndefined({
              start_at: ev.start_at ? shiftIsoDate(ev.start_at, deltaDays) : undefined,
              end_at: ev.end_at ? shiftIsoDate(ev.end_at, deltaDays) : undefined,
            });
            if (!dryRun) {
              await client.put(`/calendar_events/${ev.id}`, {
                calendar_event: patch,
              });
            }
            summary.calendar_events_shifted.push({
              id: ev.id,
              title: ev.title,
              ...patch,
            });
          }
        }

        return summary;
      },
    },

    {
      name: "delete_assignment",
      description: "Delete an assignment from a course.",
      annotations: { destructiveHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "assignment_id"],
        properties: {
          course_id: { type: "integer" },
          assignment_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const assignmentId = requireParam(args, "assignment_id");
        const deleted = await client.delete(
          `/courses/${courseId}/assignments/${assignmentId}`,
        );
        return { deleted: true, id: deleted?.id ?? assignmentId, name: deleted?.name };
      },
    },
  ];
}
