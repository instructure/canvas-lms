import { omitUndefined, requireParam } from "../helpers.mjs";

function summarizeTopic(t) {
  if (!t) return null;
  return omitUndefined({
    id: t.id,
    title: t.title,
    message: t.message,
    is_announcement: Boolean(t.is_announcement),
    discussion_type: t.discussion_type,
    published: t.published,
    pinned: t.pinned,
    locked: t.locked,
    posted_at: t.posted_at,
    delayed_post_at: t.delayed_post_at,
    assignment_id: t.assignment_id,
    discussion_subentry_count: t.discussion_subentry_count,
    html_url: t.html_url,
  });
}

export function createCommunicationTools(client) {
  return [
    {
      name: "list_discussions",
      description:
        "List discussion topics or announcements in a course (set only_announcements=true for announcements only).",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer" },
          only_announcements: { type: "boolean" },
          search_term: { type: "string" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const topics = await client.paginate(
          `/courses/${courseId}/discussion_topics`,
          omitUndefined({
            only_announcements: args.only_announcements,
            search_term: args.search_term,
          }),
        );
        return {
          count: topics.length,
          topics: topics.map(summarizeTopic),
        };
      },
    },

    {
      name: "get_discussion",
      description:
        "Read a discussion topic or announcement and optionally all student/faculty replies in its thread.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "topic_id"],
        properties: {
          course_id: { type: "integer" },
          topic_id: { type: "integer" },
          include_entries: { type: "boolean", description: "Default: true." },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const topicId = requireParam(args, "topic_id");
        const topic = await client.get(
          `/courses/${courseId}/discussion_topics/${topicId}`,
        );
        const result = summarizeTopic(topic);
        if (args.include_entries !== false) {
          const view = await client.get(
            `/courses/${courseId}/discussion_topics/${topicId}/view`,
          );
          result.entries = view?.view || [];
          result.participants = view?.participants || [];
        }
        return result;
      },
    },

    {
      name: "create_announcement",
      description: "Post a course announcement to notify the learner.",
      inputSchema: {
        type: "object",
        required: ["course_id", "title", "message"],
        properties: {
          course_id: { type: "integer" },
          title: { type: "string" },
          message: { type: "string", description: "HTML announcement body." },
          delayed_post_at: {
            type: "string",
            description: "Optional ISO 8601 date/time to schedule the announcement.",
          },
          pinned: { type: "boolean" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const title = requireParam(args, "title");
        const message = requireParam(args, "message");
        const created = await client.post(
          `/courses/${courseId}/discussion_topics`,
          omitUndefined({
            title,
            message,
            is_announcement: true,
            published: true,
            delayed_post_at: args.delayed_post_at,
            pinned: args.pinned,
          }),
        );
        return summarizeTopic(created);
      },
    },

    {
      name: "create_discussion",
      description:
        "Create a course discussion topic (ungraded or graded) and optionally attach it to a module.",
      inputSchema: {
        type: "object",
        required: ["course_id", "title", "message"],
        properties: {
          course_id: { type: "integer" },
          title: { type: "string" },
          message: { type: "string", description: "HTML discussion prompt." },
          discussion_type: {
            type: "string",
            enum: ["threaded", "side_comment"],
            description: "Default: 'threaded'.",
          },
          published: { type: "boolean", description: "Default: true." },
          pinned: { type: "boolean" },
          points_possible: {
            type: "number",
            description: "If provided, makes this a graded discussion worth this many points.",
          },
          due_at: { type: "string", description: "ISO 8601 due date (for graded discussions)." },
          assignment_group_id: { type: "integer" },
          module_id: { type: "integer", description: "Optional module ID to attach to." },
          module_position: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const title = requireParam(args, "title");
        const message = requireParam(args, "message");

        const body = omitUndefined({
          title,
          message,
          discussion_type: args.discussion_type || "threaded",
          published: args.published !== false,
          pinned: args.pinned,
        });

        if (args.points_possible !== undefined || args.due_at) {
          body.assignment = omitUndefined({
            points_possible: args.points_possible ?? 10,
            due_at: args.due_at,
            assignment_group_id: args.assignment_group_id,
          });
        }

        const created = await client.post(
          `/courses/${courseId}/discussion_topics`,
          body,
        );

        let moduleItem = null;
        if (args.module_id) {
          moduleItem = await client.post(
            `/courses/${courseId}/modules/${args.module_id}/items`,
            {
              module_item: omitUndefined({
                type: "Discussion",
                content_id: created.id,
                position: args.module_position,
              }),
            },
          );
        }

        return omitUndefined({
          topic: summarizeTopic(created),
          module_item_id: moduleItem?.id,
        });
      },
    },

    {
      name: "reply_to_discussion",
      description:
        "Post a faculty entry to a discussion topic, or reply directly to a specific entry_id.",
      inputSchema: {
        type: "object",
        required: ["course_id", "topic_id", "message"],
        properties: {
          course_id: { type: "integer" },
          topic_id: { type: "integer" },
          message: { type: "string", description: "HTML reply text." },
          entry_id: {
            type: "integer",
            description: "Optional existing entry ID to reply under.",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const topicId = requireParam(args, "topic_id");
        const message = requireParam(args, "message");
        const apiPath = args.entry_id
          ? `/courses/${courseId}/discussion_topics/${topicId}/entries/${args.entry_id}/replies`
          : `/courses/${courseId}/discussion_topics/${topicId}/entries`;
        return client.post(apiPath, { message });
      },
    },

    {
      name: "update_discussion",
      description: "Update an announcement or discussion topic.",
      inputSchema: {
        type: "object",
        required: ["course_id", "topic_id"],
        properties: {
          course_id: { type: "integer" },
          topic_id: { type: "integer" },
          title: { type: "string" },
          message: { type: "string" },
          published: { type: "boolean" },
          pinned: { type: "boolean" },
          locked: { type: "boolean" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const topicId = requireParam(args, "topic_id");
        const updated = await client.put(
          `/courses/${courseId}/discussion_topics/${topicId}`,
          omitUndefined({
            title: args.title,
            message: args.message,
            published: args.published,
            pinned: args.pinned,
            locked: args.locked,
          }),
        );
        return summarizeTopic(updated);
      },
    },

    {
      name: "delete_discussion",
      description: "Delete a discussion topic or announcement.",
      annotations: { destructiveHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "topic_id"],
        properties: {
          course_id: { type: "integer" },
          topic_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const topicId = requireParam(args, "topic_id");
        await client.delete(`/courses/${courseId}/discussion_topics/${topicId}`);
        return { deleted: true, topic_id: topicId };
      },
    },
  ];
}
