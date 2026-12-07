import { omitUndefined, requireParam, summarizeQuiz } from "../helpers.mjs";

function formatQuizQuestionPayload(q) {
  return omitUndefined({
    question_name: q.question_name || "Question",
    question_text: q.question_text,
    question_type: q.question_type || "multiple_choice_question",
    position: q.position,
    points_possible: q.points_possible ?? 1,
    correct_comments: q.correct_comments,
    incorrect_comments: q.incorrect_comments,
    neutral_comments: q.neutral_comments,
    answers: q.answers,
  });
}

function summarizeQuestion(q) {
  if (!q) return null;
  return omitUndefined({
    id: q.id,
    quiz_id: q.quiz_id,
    position: q.position,
    question_name: q.question_name,
    question_type: q.question_type,
    question_text: q.question_text,
    points_possible: q.points_possible,
    answers: q.answers,
    correct_comments: q.correct_comments,
    incorrect_comments: q.incorrect_comments,
    neutral_comments: q.neutral_comments,
  });
}

const QUESTION_TYPE_ENUM = [
  "multiple_choice_question",
  "true_false_question",
  "short_answer_question",
  "fill_in_multiple_blanks_question",
  "multiple_answers_question",
  "multiple_dropdowns_question",
  "matching_question",
  "numerical_question",
  "essay_question",
  "file_upload_question",
  "text_only_question",
];

const ANSWER_SCHEMA = {
  type: "object",
  description:
    "Canvas quiz answer object. For multiple_choice/true_false/multiple_answers use { answer_text, answer_weight: 100 (correct) or 0 (incorrect), answer_comments }. For matching use { answer_match_left, answer_match_right }. For numerical use { numerical_answer_type: 'exact_answer'|'range_answer', answer_exact, answer_error_margin }.",
  properties: {
    answer_text: { type: "string" },
    answer_html: { type: "string" },
    answer_weight: { type: "number", description: "100 for correct, 0 for incorrect." },
    answer_comments: { type: "string" },
    blank_id: { type: "string" },
    answer_match_left: { type: "string" },
    answer_match_right: { type: "string" },
    numerical_answer_type: { type: "string" },
    answer_exact: { type: "number" },
    answer_error_margin: { type: "number" },
    answer_range_start: { type: "number" },
    answer_range_end: { type: "number" },
  },
};

export function createQuizTools(client) {
  return [
    {
      name: "list_quizzes",
      description: "List Classic Quizzes in a course.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer" },
          search_term: { type: "string" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const quizzes = await client.paginate(
          `/courses/${courseId}/quizzes`,
          omitUndefined({ search_term: args.search_term }),
        );
        return {
          count: quizzes.length,
          quizzes: quizzes.map(summarizeQuiz),
        };
      },
    },

    {
      name: "get_quiz",
      description: "Get a Classic Quiz's details and optionally all of its questions.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "quiz_id"],
        properties: {
          course_id: { type: "integer" },
          quiz_id: { type: "integer" },
          include_questions: { type: "boolean", description: "Default: true." },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const quizId = requireParam(args, "quiz_id");
        const quiz = await client.get(`/courses/${courseId}/quizzes/${quizId}`);
        const result = summarizeQuiz(quiz);
        if (args.include_questions !== false) {
          const questions = await client.paginate(
            `/courses/${courseId}/quizzes/${quizId}/questions`,
          );
          result.questions = questions.map(summarizeQuestion);
        }
        return result;
      },
    },

    {
      name: "create_quiz",
      description:
        "Create a Classic Quiz (and optionally create all its questions and attach it to a module in a single call). Published by default after questions are added.",
      inputSchema: {
        type: "object",
        required: ["course_id", "title"],
        properties: {
          course_id: { type: "integer" },
          title: { type: "string" },
          description: { type: "string", description: "HTML instructions." },
          quiz_type: {
            type: "string",
            enum: ["practice_quiz", "assignment", "graded_survey", "survey"],
            description: "Default: 'assignment' (graded quiz).",
          },
          assignment_group_id: { type: "integer" },
          time_limit: { type: "integer", description: "Time limit in minutes." },
          shuffle_answers: { type: "boolean" },
          show_correct_answers: { type: "boolean" },
          allowed_attempts: {
            type: "integer",
            description: "Number of attempts (-1 for unlimited, 1 for single attempt).",
          },
          scoring_policy: { type: "string", enum: ["keep_highest", "keep_latest"] },
          due_at: { type: "string", description: "ISO 8601 due date." },
          unlock_at: { type: "string" },
          lock_at: { type: "string" },
          published: { type: "boolean", description: "Publish immediately (default: true)." },
          module_id: { type: "integer", description: "Optional module ID to attach this quiz to." },
          module_position: { type: "integer" },
          questions: {
            type: "array",
            description: "Optional list of questions to create immediately inside the quiz.",
            items: {
              type: "object",
              required: ["question_text"],
              properties: {
                question_name: { type: "string" },
                question_text: { type: "string", description: "HTML question prompt." },
                question_type: { type: "string", enum: QUESTION_TYPE_ENUM },
                points_possible: { type: "number" },
                correct_comments: { type: "string" },
                incorrect_comments: { type: "string" },
                neutral_comments: { type: "string" },
                answers: { type: "array", items: ANSWER_SCHEMA },
              },
            },
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const title = requireParam(args, "title");
        const shouldPublish = args.published !== false;
        const hasQuestions = Array.isArray(args.questions) && args.questions.length > 0;

        // Create unpublished first if adding questions so points_possible calculates cleanly before publishing
        let quiz = await client.post(`/courses/${courseId}/quizzes`, {
          quiz: omitUndefined({
            title,
            description: args.description,
            quiz_type: args.quiz_type || "assignment",
            assignment_group_id: args.assignment_group_id,
            time_limit: args.time_limit,
            shuffle_answers: args.shuffle_answers,
            show_correct_answers: args.show_correct_answers ?? true,
            allowed_attempts: args.allowed_attempts,
            scoring_policy: args.scoring_policy,
            due_at: args.due_at,
            unlock_at: args.unlock_at,
            lock_at: args.lock_at,
            published: hasQuestions ? false : shouldPublish,
          }),
        });

        const createdQuestions = [];
        if (hasQuestions) {
          for (let i = 0; i < args.questions.length; i += 1) {
            const q = await client.post(
              `/courses/${courseId}/quizzes/${quiz.id}/questions`,
              {
                question: formatQuizQuestionPayload({
                  ...args.questions[i],
                  position: args.questions[i].position ?? i + 1,
                }),
              },
            );
            createdQuestions.push(summarizeQuestion(q));
          }

          if (shouldPublish) {
            quiz = await client.put(`/courses/${courseId}/quizzes/${quiz.id}`, {
              quiz: { published: true },
            });
          } else {
            quiz = await client.get(`/courses/${courseId}/quizzes/${quiz.id}`);
          }
        }

        let moduleItem = null;
        if (args.module_id) {
          moduleItem = await client.post(
            `/courses/${courseId}/modules/${args.module_id}/items`,
            {
              module_item: omitUndefined({
                type: "Quiz",
                content_id: quiz.id,
                position: args.module_position,
              }),
            },
          );
        }

        return omitUndefined({
          quiz: summarizeQuiz(quiz),
          questions: hasQuestions ? createdQuestions : undefined,
          module_item_id: moduleItem?.id,
        });
      },
    },

    {
      name: "update_quiz",
      description: "Update a Classic Quiz's settings, dates, or published state.",
      inputSchema: {
        type: "object",
        required: ["course_id", "quiz_id"],
        properties: {
          course_id: { type: "integer" },
          quiz_id: { type: "integer" },
          title: { type: "string" },
          description: { type: "string" },
          quiz_type: {
            type: "string",
            enum: ["practice_quiz", "assignment", "graded_survey", "survey"],
          },
          assignment_group_id: { type: "integer" },
          time_limit: { type: ["integer", "null"] },
          shuffle_answers: { type: "boolean" },
          show_correct_answers: { type: "boolean" },
          allowed_attempts: { type: "integer" },
          scoring_policy: { type: "string", enum: ["keep_highest", "keep_latest"] },
          due_at: { type: ["string", "null"] },
          unlock_at: { type: ["string", "null"] },
          lock_at: { type: ["string", "null"] },
          published: { type: "boolean" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const quizId = requireParam(args, "quiz_id");
        const updated = await client.put(`/courses/${courseId}/quizzes/${quizId}`, {
          quiz: omitUndefined({
            title: args.title,
            description: args.description,
            quiz_type: args.quiz_type,
            assignment_group_id: args.assignment_group_id,
            time_limit: args.time_limit,
            shuffle_answers: args.shuffle_answers,
            show_correct_answers: args.show_correct_answers,
            allowed_attempts: args.allowed_attempts,
            scoring_policy: args.scoring_policy,
            due_at: args.due_at,
            unlock_at: args.unlock_at,
            lock_at: args.lock_at,
            published: args.published,
          }),
        });
        return summarizeQuiz(updated);
      },
    },

    {
      name: "delete_quiz",
      description: "Delete a Classic Quiz from a course.",
      annotations: { destructiveHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "quiz_id"],
        properties: {
          course_id: { type: "integer" },
          quiz_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const quizId = requireParam(args, "quiz_id");
        await client.delete(`/courses/${courseId}/quizzes/${quizId}`);
        return { deleted: true, quiz_id: quizId };
      },
    },

    {
      name: "list_quiz_questions",
      description: "List all questions in a Classic Quiz.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "quiz_id"],
        properties: {
          course_id: { type: "integer" },
          quiz_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const quizId = requireParam(args, "quiz_id");
        const questions = await client.paginate(
          `/courses/${courseId}/quizzes/${quizId}/questions`,
        );
        return {
          count: questions.length,
          questions: questions.map(summarizeQuestion),
        };
      },
    },

    {
      name: "create_quiz_question",
      description: "Add a question to an existing Classic Quiz.",
      inputSchema: {
        type: "object",
        required: ["course_id", "quiz_id", "question_text"],
        properties: {
          course_id: { type: "integer" },
          quiz_id: { type: "integer" },
          question_name: { type: "string" },
          question_text: { type: "string", description: "HTML question prompt." },
          question_type: { type: "string", enum: QUESTION_TYPE_ENUM },
          position: { type: "integer" },
          points_possible: { type: "number" },
          correct_comments: { type: "string" },
          incorrect_comments: { type: "string" },
          neutral_comments: { type: "string" },
          answers: { type: "array", items: ANSWER_SCHEMA },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const quizId = requireParam(args, "quiz_id");
        requireParam(args, "question_text");
        const created = await client.post(
          `/courses/${courseId}/quizzes/${quizId}/questions`,
          { question: formatQuizQuestionPayload(args) },
        );
        return summarizeQuestion(created);
      },
    },

    {
      name: "update_quiz_question",
      description: "Update an existing question in a Classic Quiz.",
      inputSchema: {
        type: "object",
        required: ["course_id", "quiz_id", "question_id"],
        properties: {
          course_id: { type: "integer" },
          quiz_id: { type: "integer" },
          question_id: { type: "integer" },
          question_name: { type: "string" },
          question_text: { type: "string" },
          question_type: { type: "string", enum: QUESTION_TYPE_ENUM },
          position: { type: "integer" },
          points_possible: { type: "number" },
          correct_comments: { type: "string" },
          incorrect_comments: { type: "string" },
          neutral_comments: { type: "string" },
          answers: { type: "array", items: ANSWER_SCHEMA },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const quizId = requireParam(args, "quiz_id");
        const questionId = requireParam(args, "question_id");
        const updated = await client.put(
          `/courses/${courseId}/quizzes/${quizId}/questions/${questionId}`,
          {
            question: omitUndefined({
              question_name: args.question_name,
              question_text: args.question_text,
              question_type: args.question_type,
              position: args.position,
              points_possible: args.points_possible,
              correct_comments: args.correct_comments,
              incorrect_comments: args.incorrect_comments,
              neutral_comments: args.neutral_comments,
              answers: args.answers,
            }),
          },
        );
        return summarizeQuestion(updated);
      },
    },

    {
      name: "delete_quiz_question",
      description: "Delete a question from a Classic Quiz.",
      annotations: { destructiveHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "quiz_id", "question_id"],
        properties: {
          course_id: { type: "integer" },
          quiz_id: { type: "integer" },
          question_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const quizId = requireParam(args, "quiz_id");
        const questionId = requireParam(args, "question_id");
        await client.delete(
          `/courses/${courseId}/quizzes/${quizId}/questions/${questionId}`,
        );
        return { deleted: true, question_id: questionId };
      },
    },

    {
      name: "list_quiz_submissions",
      description: "List student quiz attempts and scores for a Classic Quiz.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "quiz_id"],
        properties: {
          course_id: { type: "integer" },
          quiz_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const quizId = requireParam(args, "quiz_id");
        const res = await client.get(
          `/courses/${courseId}/quizzes/${quizId}/submissions`,
          { include: ["submission", "user"] },
        );
        return {
          quiz_submissions: res?.quiz_submissions || [],
        };
      },
    },
  ];
}
