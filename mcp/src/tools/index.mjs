import { createCourseTools } from "./courses.mjs";
import { createModuleTools } from "./modules.mjs";
import { createPageTools } from "./pages.mjs";
import { createAssignmentTools } from "./assignments.mjs";
import { createQuizTools } from "./quizzes.mjs";
import { createGradingTools } from "./grading.mjs";
import { createCommunicationTools } from "./communications.mjs";
import { createCalendarTools } from "./calendar.mjs";
import { createFileTools } from "./files.mjs";

export function createFacultyTools(client) {
  return [
    ...createCourseTools(client),
    ...createModuleTools(client),
    ...createPageTools(client),
    ...createAssignmentTools(client),
    ...createQuizTools(client),
    ...createGradingTools(client),
    ...createCommunicationTools(client),
    ...createCalendarTools(client),
    ...createFileTools(client),
  ];
}

export function registerFacultyCapabilities(server, client) {
  server.registerTools(createFacultyTools(client));

  server.registerResource({
    uri: "openlms://overview",
    name: "OpenLMS Overview",
    description: "Current OpenLMS learner profile, active courses, and connection status.",
    mimeType: "application/json",
    handler: async () => {
      const [self, courses] = await Promise.all([
        client.getSelf(),
        client.paginate(`/accounts/${client.defaultAccountId}/courses`, {
          include: ["total_students"],
        }),
      ]);
      return {
        base_url: client.baseUrl,
        learner: { id: self.id, name: self.name, email: self.email || self.login_id },
        courses: courses.map((c) => ({
          id: c.id,
          name: c.name,
          course_code: c.course_code,
          workflow_state: c.workflow_state,
          start_at: c.start_at,
          end_at: c.end_at,
        })),
      };
    },
  });

  server.registerPrompt({
    name: "design_course",
    description:
      "Structured faculty workflow to design and build a complete course in OpenLMS (syllabus, modules, pages, assignments, quizzes, and calendar).",
    arguments: [
      { name: "topic", description: "Subject or course title to teach", required: true },
      { name: "weeks", description: "Duration in weeks (default: 4)", required: false },
      { name: "level", description: "Learner level (e.g., beginner, intermediate, graduate)", required: false },
    ],
    handler: async (args) => {
      const topic = args.topic || "the requested subject";
      const weeks = args.weeks || "4";
      const level = args.level || "intermediate";
      return {
        description: `Build a ${weeks}-week ${level} course on ${topic} in OpenLMS`,
        messages: [
          {
            role: "user",
            content: {
              type: "text",
              text: [
                `You are the AI Faculty designing a ${weeks}-week ${level} course on "${topic}" in OpenLMS.`,
                "Follow this workflow using the OpenLMS MCP tools:",
                "1. Call create_course (with publish=true, enroll_learner=true) and set_syllabus with a clear HTML syllabus including learning objectives, schedule, and grading breakdown.",
                "2. Create assignment groups matching your grading breakdown (create_assignment_group) and enable weighted grading via update_course(apply_assignment_group_weights=true).",
                "3. For each week, call create_module, add rich lecture/reading notes with create_page(module_id=...), add hands-on assignments with create_assignment(module_id=..., due_at=...) and rubrics (create_rubric), and add a Classic Quiz with create_quiz(module_id=..., questions=[...]).",
                "4. Populate key study sessions or milestones via create_calendar_event and post a welcoming announcement via create_announcement.",
              ].join("\n"),
            },
          },
        ],
      };
    },
  });

  server.registerPrompt({
    name: "grade_pending_submissions",
    description:
      "Faculty workflow to find ungraded student submissions in a course, evaluate them against assignment prompts and rubrics, and post grades + feedback.",
    arguments: [
      { name: "course_id", description: "OpenLMS course ID", required: true },
    ],
    handler: async (args) => ({
      description: `Grade pending submissions for course ${args.course_id}`,
      messages: [
        {
          role: "user",
          content: {
            type: "text",
            text: [
              `Review and grade all pending submissions in OpenLMS course ${args.course_id}:`,
              "1. Call list_submissions(course_id, workflow_state='submitted') to find work awaiting grading.",
              "2. For each submission, call get_assignment to read the prompt/rubric and get_submission to inspect the learner's work.",
              "3. Evaluate thoroughly and call grade_submission with a fair score/grade, constructive feedback comment, and rubric_assessment (if a rubric is attached).",
              "4. Summarize the grades and key feedback for the learner.",
            ].join("\n"),
          },
        },
      ],
    }),
  });
}
