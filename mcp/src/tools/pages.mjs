import { omitUndefined, requireParam } from "../helpers.mjs";

function summarizePage(p) {
  if (!p) return null;
  return omitUndefined({
    page_id: p.page_id,
    url: p.url,
    title: p.title,
    body: p.body,
    published: p.published,
    front_page: p.front_page,
    todo_date: p.todo_date,
    created_at: p.created_at,
    updated_at: p.updated_at,
    html_url: p.html_url,
  });
}

export function createPageTools(client) {
  return [
    {
      name: "list_pages",
      description: "List wiki pages (lecture notes, readings, guides) in a course.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer" },
          search_term: { type: "string" },
          sort: { type: "string", enum: ["title", "created_at", "updated_at"] },
          published: { type: "boolean" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const pages = await client.paginate(
          `/courses/${courseId}/pages`,
          omitUndefined({
            search_term: args.search_term,
            sort: args.sort,
            published: args.published,
          }),
        );
        return {
          count: pages.length,
          pages: pages.map(summarizePage),
        };
      },
    },

    {
      name: "get_page",
      description: "Read a course wiki page including its full HTML body.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "page_url"],
        properties: {
          course_id: { type: "integer" },
          page_url: {
            type: "string",
            description: "The page's URL slug (e.g., 'week-1-lecture-notes') or numeric page_id.",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const pageUrl = requireParam(args, "page_url");
        const page = await client.get(
          `/courses/${courseId}/pages/${encodeURIComponent(String(pageUrl))}`,
        );
        return summarizePage(page);
      },
    },

    {
      name: "create_page",
      description:
        "Create a course wiki page (lecture notes, reading guide, study sheet) and optionally attach it directly to a module.",
      inputSchema: {
        type: "object",
        required: ["course_id", "title", "body"],
        properties: {
          course_id: { type: "integer" },
          title: { type: "string", description: "Page title." },
          body: { type: "string", description: "HTML content of the page." },
          published: { type: "boolean", description: "Publish immediately (default: true)." },
          front_page: { type: "boolean", description: "Set as the course front page." },
          todo_date: {
            type: "string",
            description: "Optional ISO 8601 date to show this reading on the learner's To-Do list.",
          },
          module_id: {
            type: "integer",
            description: "Optional module ID to automatically add this page to.",
          },
          module_position: { type: "integer", description: "Optional position in the module." },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const title = requireParam(args, "title");
        const body = requireParam(args, "body");

        const page = await client.post(`/courses/${courseId}/pages`, {
          wiki_page: omitUndefined({
            title,
            body,
            published: args.published !== false,
            front_page: args.front_page,
            todo_date: args.todo_date,
            editing_roles: "teachers",
          }),
        });

        let moduleItem = null;
        if (args.module_id) {
          moduleItem = await client.post(
            `/courses/${courseId}/modules/${args.module_id}/items`,
            {
              module_item: omitUndefined({
                type: "Page",
                page_url: page.url,
                title: page.title,
                position: args.module_position,
              }),
            },
          );
        }

        return omitUndefined({
          page: summarizePage(page),
          module_item_id: moduleItem?.id,
        });
      },
    },

    {
      name: "update_page",
      description: "Update a course page's title, HTML body, published state, front_page flag, or todo_date.",
      inputSchema: {
        type: "object",
        required: ["course_id", "page_url"],
        properties: {
          course_id: { type: "integer" },
          page_url: { type: "string", description: "Page URL slug or numeric ID." },
          title: { type: "string" },
          body: { type: "string", description: "Updated HTML content." },
          published: { type: "boolean" },
          front_page: { type: "boolean" },
          todo_date: { type: ["string", "null"] },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const pageUrl = requireParam(args, "page_url");
        const updated = await client.put(
          `/courses/${courseId}/pages/${encodeURIComponent(String(pageUrl))}`,
          {
            wiki_page: omitUndefined({
              title: args.title,
              body: args.body,
              published: args.published,
              front_page: args.front_page,
              todo_date: args.todo_date,
            }),
          },
        );
        return summarizePage(updated);
      },
    },

    {
      name: "delete_page",
      description: "Delete a wiki page from a course.",
      annotations: { destructiveHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "page_url"],
        properties: {
          course_id: { type: "integer" },
          page_url: { type: "string" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const pageUrl = requireParam(args, "page_url");
        await client.delete(
          `/courses/${courseId}/pages/${encodeURIComponent(String(pageUrl))}`,
        );
        return { deleted: true, page_url: pageUrl };
      },
    },
  ];
}
