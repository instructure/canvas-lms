import { omitUndefined, requireParam } from "../helpers.mjs";

function summarizeEvent(ev) {
  if (!ev) return null;
  return omitUndefined({
    id: ev.id,
    title: ev.title,
    description: ev.description,
    start_at: ev.start_at,
    end_at: ev.end_at,
    all_day: ev.all_day,
    location_name: ev.location_name,
    context_code: ev.context_code,
    context_name: ev.context_name,
    type: ev.type,
    workflow_state: ev.workflow_state,
    html_url: ev.html_url,
  });
}

export function createCalendarTools(client) {
  return [
    {
      name: "list_calendar_events",
      description:
        "List calendar events and/or assignment due dates across one or more courses within an optional date range.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        properties: {
          course_ids: {
            type: "array",
            items: { type: "integer" },
            description: "Filter to these course IDs. If omitted, queries the learner's default calendar.",
          },
          type: {
            type: "string",
            enum: ["event", "assignment"],
            description: "Return calendar events ('event', default) or assignment due dates ('assignment').",
          },
          start_date: { type: "string", description: "ISO 8601 start date (YYYY-MM-DD)." },
          end_date: { type: "string", description: "ISO 8601 end date (YYYY-MM-DD)." },
          all_events: {
            type: "boolean",
            description: "Return all events regardless of date window (default: true when no dates specified).",
          },
        },
      },
      handler: async (args) => {
        const contextCodes = Array.isArray(args.course_ids) && args.course_ids.length
          ? args.course_ids.map((id) => `course_${id}`)
          : undefined;
        const allEvents =
          args.all_events !== undefined
            ? args.all_events
            : !args.start_date && !args.end_date;

        const events = await client.paginate(
          "/calendar_events",
          omitUndefined({
            context_codes: contextCodes,
            type: args.type,
            start_date: args.start_date,
            end_date: args.end_date,
            all_events: allEvents || undefined,
          }),
        );

        return {
          count: events.length,
          events: events.map(summarizeEvent),
        };
      },
    },

    {
      name: "create_calendar_event",
      description:
        "Create a calendar event (lecture, study session, office hours, project milestone) on a course or personal calendar.",
      inputSchema: {
        type: "object",
        required: ["title", "start_at"],
        properties: {
          course_id: {
            type: "integer",
            description: "Course ID to attach the event to. If omitted, creates on the learner's personal calendar.",
          },
          title: { type: "string" },
          description: { type: "string", description: "HTML or plain-text description." },
          start_at: { type: "string", description: "ISO 8601 start date/time." },
          end_at: { type: "string", description: "ISO 8601 end date/time." },
          all_day: { type: "boolean" },
          location_name: { type: "string" },
        },
      },
      handler: async (args) => {
        const title = requireParam(args, "title");
        const startAt = requireParam(args, "start_at");
        const contextCode = args.course_id
          ? `course_${args.course_id}`
          : `user_${(await client.getSelf()).id}`;

        const created = await client.post("/calendar_events", {
          calendar_event: omitUndefined({
            context_code: contextCode,
            title,
            description: args.description,
            start_at: startAt,
            end_at: args.end_at,
            all_day: args.all_day,
            location_name: args.location_name,
          }),
        });
        return summarizeEvent(created);
      },
    },

    {
      name: "update_calendar_event",
      description: "Move/reschedule or edit an existing calendar event.",
      inputSchema: {
        type: "object",
        required: ["event_id"],
        properties: {
          event_id: { type: "integer" },
          title: { type: "string" },
          description: { type: "string" },
          start_at: { type: "string" },
          end_at: { type: "string" },
          all_day: { type: "boolean" },
          location_name: { type: "string" },
        },
      },
      handler: async (args) => {
        const eventId = requireParam(args, "event_id");
        const updated = await client.put(`/calendar_events/${eventId}`, {
          calendar_event: omitUndefined({
            title: args.title,
            description: args.description,
            start_at: args.start_at,
            end_at: args.end_at,
            all_day: args.all_day,
            location_name: args.location_name,
          }),
        });
        return summarizeEvent(updated);
      },
    },

    {
      name: "delete_calendar_event",
      description: "Delete a calendar event.",
      annotations: { destructiveHint: true },
      inputSchema: {
        type: "object",
        required: ["event_id"],
        properties: {
          event_id: { type: "integer" },
          cancel_reason: { type: "string" },
        },
      },
      handler: async (args) => {
        const eventId = requireParam(args, "event_id");
        await client.delete(
          `/calendar_events/${eventId}`,
          omitUndefined({ cancel_reason: args.cancel_reason }),
        );
        return { deleted: true, event_id: eventId };
      },
    },
  ];
}
