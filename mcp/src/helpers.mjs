export function requireParam(args, key) {
  const val = args?.[key];
  if (val === undefined || val === null || val === "") {
    throw new Error(`Missing required parameter: ${key}`);
  }
  return val;
}

export function omitUndefined(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

export function shiftIsoDate(isoString, deltaDays) {
  if (!isoString) return null;
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  date.setTime(date.getTime() + deltaDays * 24 * 60 * 60 * 1000);
  return date.toISOString();
}

export function summarizeCourse(c) {
  if (!c) return null;
  return omitUndefined({
    id: c.id,
    name: c.name,
    course_code: c.course_code,
    workflow_state: c.workflow_state,
    default_view: c.default_view,
    start_at: c.start_at,
    end_at: c.end_at,
    time_zone: c.time_zone,
    syllabus_body: c.syllabus_body,
    total_students: c.total_students,
    enrollments: c.enrollments,
    html_url: c.html_url,
  });
}

export function summarizeAssignment(a) {
  if (!a) return null;
  return omitUndefined({
    id: a.id,
    course_id: a.course_id,
    name: a.name,
    description: a.description,
    points_possible: a.points_possible,
    grading_type: a.grading_type,
    submission_types: a.submission_types,
    allowed_extensions: a.allowed_extensions,
    assignment_group_id: a.assignment_group_id,
    position: a.position,
    due_at: a.due_at,
    unlock_at: a.unlock_at,
    lock_at: a.lock_at,
    published: a.published,
    workflow_state: a.workflow_state,
    quiz_id: a.quiz_id,
    discussion_topic_id: a.discussion_topic?.id,
    rubric: a.rubric,
    rubric_settings: a.rubric_settings,
    html_url: a.html_url,
  });
}

export function summarizeQuiz(q) {
  if (!q) return null;
  return omitUndefined({
    id: q.id,
    title: q.title,
    description: q.description,
    quiz_type: q.quiz_type,
    assignment_id: q.assignment_id,
    assignment_group_id: q.assignment_group_id,
    points_possible: q.points_possible,
    question_count: q.question_count,
    time_limit: q.time_limit,
    shuffle_answers: q.shuffle_answers,
    show_correct_answers: q.show_correct_answers,
    allowed_attempts: q.allowed_attempts,
    scoring_policy: q.scoring_policy,
    due_at: q.due_at,
    unlock_at: q.unlock_at,
    lock_at: q.lock_at,
    published: q.published,
    html_url: q.html_url,
  });
}

export function summarizeModule(m) {
  if (!m) return null;
  return omitUndefined({
    id: m.id,
    name: m.name,
    position: m.position,
    unlock_at: m.unlock_at,
    require_sequential_progress: m.require_sequential_progress,
    prerequisite_module_ids: m.prerequisite_module_ids,
    published: m.published,
    workflow_state: m.workflow_state,
    items_count: m.items_count,
    items: Array.isArray(m.items) ? m.items.map(summarizeModuleItem) : undefined,
  });
}

export function summarizeModuleItem(item) {
  if (!item) return null;
  return omitUndefined({
    id: item.id,
    module_id: item.module_id,
    position: item.position,
    title: item.title,
    indent: item.indent,
    type: item.type,
    content_id: item.content_id,
    page_url: item.page_url,
    external_url: item.external_url,
    published: item.published,
    completion_requirement: item.completion_requirement,
    content_details: item.content_details,
    html_url: item.html_url,
  });
}

export function summarizeSubmission(s) {
  if (!s) return null;
  return omitUndefined({
    id: s.id,
    assignment_id: s.assignment_id,
    user_id: s.user_id,
    user: s.user ? { id: s.user.id, name: s.user.name, email: s.user.email } : undefined,
    assignment: s.assignment
      ? { id: s.assignment.id, name: s.assignment.name, points_possible: s.assignment.points_possible, due_at: s.assignment.due_at }
      : undefined,
    workflow_state: s.workflow_state,
    submission_type: s.submission_type,
    attempt: s.attempt,
    submitted_at: s.submitted_at,
    graded_at: s.graded_at,
    grade: s.grade,
    score: s.score,
    excused: s.excused,
    late: s.late,
    missing: s.missing,
    body: s.body,
    url: s.url,
    attachments: Array.isArray(s.attachments)
      ? s.attachments.map((att) => ({
          id: att.id,
          display_name: att.display_name,
          filename: att.filename,
          content_type: att["content-type"] || att.content_type,
          size: att.size,
          url: att.url,
        }))
      : undefined,
    submission_comments: Array.isArray(s.submission_comments)
      ? s.submission_comments.map((c) => ({
          id: c.id,
          author_id: c.author_id,
          author_name: c.author_name,
          comment: c.comment,
          created_at: c.created_at,
        }))
      : undefined,
    rubric_assessment: s.rubric_assessment,
    preview_url: s.preview_url,
  });
}
