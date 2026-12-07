import { omitUndefined, requireParam, summarizeCourse } from "../helpers.mjs";

export function createCourseTools(client) {
  return [
    {
      name: "get_lms_status",
      description:
        "Check connectivity to the local OpenLMS instance and return the current user, default account, and course count.",
      annotations: { readOnlyHint: true },
      inputSchema: { type: "object", properties: {} },
      handler: async () => {
        const [self, accounts, courses] = await Promise.all([
          client.getSelf(),
          client.get("/accounts"),
          client.paginate(`/accounts/${client.defaultAccountId}/courses`, {
            state: ["unpublished", "available", "completed"],
          }),
        ]);
        const defaultAccount =
          accounts.find((a) => a.id === client.defaultAccountId) || accounts[0];
        return {
          status: "connected",
          base_url: client.baseUrl,
          user: {
            id: self.id,
            name: self.name,
            email: self.email || self.login_id,
          },
          account: defaultAccount
            ? {
                id: defaultAccount.id,
                name: defaultAccount.name,
                default_time_zone: defaultAccount.default_time_zone,
              }
            : null,
          courses_count: courses.length,
        };
      },
    },

    {
      name: "list_courses",
      description:
        "List courses in OpenLMS (defaults to all courses in the local account, including unpublished drafts).",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: {
          account_id: {
            type: "integer",
            description: "Account ID (defaults to local OpenLMS root account 1).",
          },
          search_term: {
            type: "string",
            description: "Filter courses by name or course code.",
          },
          published_only: {
            type: "boolean",
            description: "If true, only return published courses.",
          },
          include_syllabus: {
            type: "boolean",
            description: "Include syllabus_body HTML in results.",
          },
        },
      },
      handler: async (args) => {
        const accountId = args.account_id || client.defaultAccountId;
        const query = omitUndefined({
          search_term: args.search_term,
          published: args.published_only ? true : undefined,
          include: [
            "total_students",
            "term",
            ...(args.include_syllabus ? ["syllabus_body"] : []),
          ],
        });
        const courses = await client.paginate(`/accounts/${accountId}/courses`, query);
        return {
          count: courses.length,
          courses: courses.map(summarizeCourse),
        };
      },
    },

    {
      name: "get_course",
      description:
        "Get detailed information for a course, including its syllabus_body, dates, default view, and optionally a structural overview of modules and assignments.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer", description: "Course ID." },
          include_overview: {
            type: "boolean",
            description:
              "If true, also return counts and summaries of modules, assignments, quizzes, and assignment groups.",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const course = await client.get(`/courses/${courseId}`, {
          include: ["syllabus_body", "term", "total_students", "course_progress"],
        });
        const result = summarizeCourse(course);

        if (args.include_overview) {
          const [modules, assignments, quizzes, groups] = await Promise.all([
            client.paginate(`/courses/${courseId}/modules`, { include: ["items"] }),
            client.paginate(`/courses/${courseId}/assignments`),
            client.paginate(`/courses/${courseId}/quizzes`),
            client.paginate(`/courses/${courseId}/assignment_groups`),
          ]);
          result.overview = {
            modules_count: modules.length,
            assignments_count: assignments.length,
            quizzes_count: quizzes.length,
            assignment_groups: groups.map((g) => ({
              id: g.id,
              name: g.name,
              group_weight: g.group_weight,
            })),
            modules: modules.map((m) => ({
              id: m.id,
              name: m.name,
              position: m.position,
              published: m.published,
              items_count: m.items_count,
            })),
          };
        }
        return result;
      },
    },

    {
      name: "create_course",
      description:
        "Create a new course in OpenLMS. By default, publishes the course and enrolls the local learner as an active Student so it appears immediately on their Dashboard.",
      inputSchema: {
        type: "object",
        required: ["name"],
        properties: {
          name: { type: "string", description: "Course title (e.g., 'CS 101: Distributed Systems')." },
          course_code: { type: "string", description: "Short course code (e.g., 'CS101')." },
          syllabus_body: { type: "string", description: "HTML syllabus content." },
          start_at: { type: "string", description: "ISO 8601 course start date/time." },
          end_at: { type: "string", description: "ISO 8601 course end date/time." },
          default_view: {
            type: "string",
            enum: ["modules", "syllabus", "assignments", "wiki", "feed"],
            description: "Default landing page for the course (default: 'modules').",
          },
          time_zone: { type: "string", description: "IANA time zone (e.g., 'America/New_York')." },
          publish: {
            type: "boolean",
            description: "Publish the course immediately (default: true).",
          },
          enroll_learner: {
            type: "boolean",
            description:
              "Automatically enroll the local OpenLMS learner as a StudentEnrollment (default: true).",
          },
          account_id: { type: "integer", description: "Account ID (defaults to 1)." },
        },
      },
      handler: async (args) => {
        const name = requireParam(args, "name");
        const accountId = args.account_id || client.defaultAccountId;
        const publish = args.publish !== false;
        const enrollLearner = args.enroll_learner !== false;

        const payload = {
          offer: publish,
          course: omitUndefined({
            name,
            course_code: args.course_code || name.slice(0, 24),
            syllabus_body: args.syllabus_body,
            start_at: args.start_at,
            end_at: args.end_at,
            default_view: args.default_view || "modules",
            time_zone: args.time_zone,
          }),
        };

        const course = await client.post(`/accounts/${accountId}/courses`, payload);

        let enrollment = null;
        if (enrollLearner) {
          const self = await client.getSelf();
          enrollment = await client.post(`/courses/${course.id}/enrollments`, {
            enrollment: {
              user_id: self.id,
              type: "StudentEnrollment",
              enrollment_state: "active",
              notify: false,
            },
          });
        }

        return {
          course: summarizeCourse(course),
          learner_enrollment: enrollment
            ? {
                id: enrollment.id,
                user_id: enrollment.user_id,
                type: enrollment.type,
                enrollment_state: enrollment.enrollment_state,
              }
            : null,
        };
      },
    },

    {
      name: "update_course",
      description:
        "Update course metadata, dates, syllabus, default view, or lifecycle state (publish/unpublish/conclude).",
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer", description: "Course ID." },
          name: { type: "string" },
          course_code: { type: "string" },
          syllabus_body: { type: "string", description: "HTML syllabus content." },
          start_at: { type: ["string", "null"], description: "ISO 8601 start date or null to clear." },
          end_at: { type: ["string", "null"], description: "ISO 8601 end date or null to clear." },
          default_view: {
            type: "string",
            enum: ["modules", "syllabus", "assignments", "wiki", "feed"],
          },
          apply_assignment_group_weights: {
            type: "boolean",
            description: "Weight final grade based on assignment group percentages.",
          },
          event: {
            type: "string",
            enum: ["offer", "claim", "conclude", "delete", "undelete"],
            description:
              "Lifecycle transition: 'offer' = publish, 'claim' = unpublish, 'conclude' = finish course.",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const courseBody = omitUndefined({
          name: args.name,
          course_code: args.course_code,
          syllabus_body: args.syllabus_body,
          start_at: args.start_at,
          end_at: args.end_at,
          default_view: args.default_view,
          apply_assignment_group_weights: args.apply_assignment_group_weights,
          event: args.event,
        });
        const updated = await client.put(`/courses/${courseId}`, { course: courseBody });
        return summarizeCourse(updated);
      },
    },

    {
      name: "set_syllabus",
      description:
        "Create or replace a course's syllabus HTML and optionally set the course home page to the Syllabus view.",
      inputSchema: {
        type: "object",
        required: ["course_id", "syllabus_html"],
        properties: {
          course_id: { type: "integer", description: "Course ID." },
          syllabus_html: {
            type: "string",
            description: "Full HTML content of the course syllabus.",
          },
          set_as_home_view: {
            type: "boolean",
            description: "If true, sets default_view to 'syllabus'.",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const syllabusHtml = requireParam(args, "syllabus_html");
        const courseBody = { syllabus_body: syllabusHtml };
        if (args.set_as_home_view) {
          courseBody.default_view = "syllabus";
        }
        const updated = await client.put(
          `/courses/${courseId}`,
          { course: courseBody },
          { include: ["syllabus_body"] },
        );
        return {
          course_id: updated.id,
          name: updated.name,
          default_view: updated.default_view,
          syllabus_length: (updated.syllabus_body ?? syllabusHtml).length,
        };
      },
    },

    {
      name: "delete_course",
      description: "Delete or conclude a course.",
      annotations: { destructiveHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer", description: "Course ID." },
          event: {
            type: "string",
            enum: ["delete", "conclude"],
            description: "Action to take (default: 'delete').",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const event = args.event || "delete";
        return client.delete(`/courses/${courseId}`, { event });
      },
    },

    {
      name: "list_enrollments",
      description: "List enrollments (students, teachers, TAs) in a course, including current grades.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer", description: "Course ID." },
          type: {
            type: "array",
            items: {
              type: "string",
              enum: [
                "StudentEnrollment",
                "TeacherEnrollment",
                "TaEnrollment",
                "ObserverEnrollment",
                "DesignerEnrollment",
              ],
            },
            description: "Optional filter by enrollment type.",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const enrollments = await client.paginate(
          `/courses/${courseId}/enrollments`,
          omitUndefined({ type: args.type }),
        );
        return {
          count: enrollments.length,
          enrollments: enrollments.map((e) => ({
            id: e.id,
            user_id: e.user_id,
            user_name: e.user?.name,
            type: e.type,
            enrollment_state: e.enrollment_state,
            grades: e.grades,
          })),
        };
      },
    },

    {
      name: "enroll_user",
      description:
        "Enroll a user in a course (defaults to enrolling the local learner as an active StudentEnrollment).",
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer", description: "Course ID." },
          user_id: {
            type: "integer",
            description: "User ID to enroll (defaults to the local learner).",
          },
          role: {
            type: "string",
            enum: [
              "StudentEnrollment",
              "TeacherEnrollment",
              "TaEnrollment",
              "ObserverEnrollment",
              "DesignerEnrollment",
            ],
            description: "Enrollment role (default: 'StudentEnrollment').",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const userId = args.user_id || (await client.getSelf()).id;
        const enrollment = await client.post(`/courses/${courseId}/enrollments`, {
          enrollment: {
            user_id: userId,
            type: args.role || "StudentEnrollment",
            enrollment_state: "active",
            notify: false,
          },
        });
        return {
          id: enrollment.id,
          course_id: enrollment.course_id,
          user_id: enrollment.user_id,
          type: enrollment.type,
          enrollment_state: enrollment.enrollment_state,
        };
      },
    },

    {
      name: "manage_course_tabs",
      description:
        "List course navigation tabs, or update a specific tab's visibility/position (e.g., hide unused tabs or reorder Syllabus/Modules/Assignments/Quizzes/Grades).",
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer", description: "Course ID." },
          tab_id: {
            type: "string",
            description: "If provided, updates this tab instead of listing all tabs (e.g., 'syllabus', 'modules', 'assignments', 'quizzes', 'grades', 'pages', 'files').",
          },
          position: { type: "integer", description: "1-based position in course navigation." },
          hidden: { type: "boolean", description: "Whether to hide the tab from students." },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        if (args.tab_id) {
          return client.put(
            `/courses/${courseId}/tabs/${encodeURIComponent(args.tab_id)}`,
            omitUndefined({
              position: args.position,
              hidden: args.hidden,
            }),
          );
        }
        const tabs = await client.get(`/courses/${courseId}/tabs`);
        return {
          count: tabs.length,
          tabs: tabs.map((t) => ({
            id: t.id,
            label: t.label,
            position: t.position,
            hidden: Boolean(t.hidden),
            visibility: t.visibility,
          })),
        };
      },
    },
  ];
}
