import {
  omitUndefined,
  requireParam,
  summarizeModule,
  summarizeModuleItem,
} from "../helpers.mjs";

export function createModuleTools(client) {
  return [
    {
      name: "list_modules",
      description:
        "List all modules in a course, including their items and content details (due dates, points, types).",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer", description: "Course ID." },
          include_items: {
            type: "boolean",
            description: "Include module items (default: true).",
          },
          search_term: { type: "string", description: "Filter modules by name." },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const include = args.include_items === false ? [] : ["items", "content_details"];
        const modules = await client.paginate(
          `/courses/${courseId}/modules`,
          omitUndefined({
            include: include.length ? include : undefined,
            search_term: args.search_term,
          }),
        );
        return {
          count: modules.length,
          modules: modules.map(summarizeModule),
        };
      },
    },

    {
      name: "create_module",
      description:
        "Create a new module (e.g., 'Week 1: Foundations') in a course. Published by default.",
      inputSchema: {
        type: "object",
        required: ["course_id", "name"],
        properties: {
          course_id: { type: "integer", description: "Course ID." },
          name: { type: "string", description: "Module title." },
          position: { type: "integer", description: "1-based position in the course." },
          unlock_at: { type: "string", description: "ISO 8601 date/time when module unlocks." },
          require_sequential_progress: { type: "boolean" },
          prerequisite_module_ids: {
            type: "array",
            items: { type: "integer" },
            description: "IDs of modules that must be completed before this one.",
          },
          published: {
            type: "boolean",
            description: "Publish the module immediately (default: true).",
          },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const name = requireParam(args, "name");
        const created = await client.post(`/courses/${courseId}/modules`, {
          module: omitUndefined({
            name,
            position: args.position,
            unlock_at: args.unlock_at,
            require_sequential_progress: args.require_sequential_progress,
            prerequisite_module_ids: args.prerequisite_module_ids,
          }),
        });
        // Canvas ignores published on create; explicitly publish if requested (default true)
        if (args.published !== false && !created.published) {
          const published = await client.put(`/courses/${courseId}/modules/${created.id}`, {
            module: { published: true },
          });
          return summarizeModule(published);
        }
        return summarizeModule(created);
      },
    },

    {
      name: "update_module",
      description:
        "Update a module's name, position (reorder), unlock_at date, prerequisites, sequential progress, or published state.",
      inputSchema: {
        type: "object",
        required: ["course_id", "module_id"],
        properties: {
          course_id: { type: "integer" },
          module_id: { type: "integer" },
          name: { type: "string" },
          position: { type: "integer", description: "New 1-based position." },
          unlock_at: { type: ["string", "null"], description: "ISO 8601 unlock date or null to clear." },
          require_sequential_progress: { type: "boolean" },
          prerequisite_module_ids: { type: "array", items: { type: "integer" } },
          published: { type: "boolean" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const moduleId = requireParam(args, "module_id");
        const updated = await client.put(`/courses/${courseId}/modules/${moduleId}`, {
          module: omitUndefined({
            name: args.name,
            position: args.position,
            unlock_at: args.unlock_at,
            require_sequential_progress: args.require_sequential_progress,
            prerequisite_module_ids: args.prerequisite_module_ids,
            published: args.published,
          }),
        });
        return summarizeModule(updated);
      },
    },

    {
      name: "delete_module",
      description: "Delete a module (does not delete the underlying assignments/pages/quizzes).",
      annotations: { destructiveHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "module_id"],
        properties: {
          course_id: { type: "integer" },
          module_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const moduleId = requireParam(args, "module_id");
        const deleted = await client.delete(`/courses/${courseId}/modules/${moduleId}`);
        return { deleted: true, id: deleted?.id ?? moduleId, name: deleted?.name };
      },
    },

    {
      name: "add_module_item",
      description:
        "Add an item to a module (Page, Assignment, Quiz, Discussion, File, SubHeader, or ExternalUrl).",
      inputSchema: {
        type: "object",
        required: ["course_id", "module_id", "type"],
        properties: {
          course_id: { type: "integer" },
          module_id: { type: "integer" },
          type: {
            type: "string",
            enum: [
              "Page",
              "Assignment",
              "Quiz",
              "Discussion",
              "File",
              "SubHeader",
              "ExternalUrl",
            ],
            description: "Module item type.",
          },
          content_id: {
            type: "integer",
            description: "Required for Assignment, Quiz, Discussion, and File.",
          },
          page_url: {
            type: "string",
            description: "Required for Page (the page's URL slug, e.g. 'lecture-1-notes').",
          },
          title: {
            type: "string",
            description: "Title (required for SubHeader and ExternalUrl; optional override otherwise).",
          },
          external_url: {
            type: "string",
            description: "Required for ExternalUrl.",
          },
          new_tab: { type: "boolean", description: "Open ExternalUrl in a new tab." },
          position: { type: "integer", description: "1-based position within the module." },
          indent: { type: "integer", description: "Indentation level (0-5)." },
          completion_requirement_type: {
            type: "string",
            enum: ["must_view", "must_contribute", "must_submit", "min_score", "must_mark_done"],
          },
          completion_min_score: { type: "number" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const moduleId = requireParam(args, "module_id");
        const type = requireParam(args, "type");

        const item = omitUndefined({
          type,
          content_id: args.content_id,
          page_url: args.page_url,
          title: args.title,
          external_url: args.external_url,
          new_tab: args.new_tab,
          position: args.position,
          indent: args.indent,
        });
        if (args.completion_requirement_type) {
          item.completion_requirement = omitUndefined({
            type: args.completion_requirement_type,
            min_score: args.completion_min_score,
          });
        }

        const created = await client.post(
          `/courses/${courseId}/modules/${moduleId}/items`,
          { module_item: item },
        );
        return summarizeModuleItem(created);
      },
    },

    {
      name: "update_module_item",
      description:
        "Update a module item: reorder its position, move it to another module (move_to_module_id), change indent/title, or publish/unpublish.",
      inputSchema: {
        type: "object",
        required: ["course_id", "module_id", "item_id"],
        properties: {
          course_id: { type: "integer" },
          module_id: { type: "integer", description: "Current module ID." },
          item_id: { type: "integer", description: "Module item ID." },
          move_to_module_id: {
            type: "integer",
            description: "Target module ID to move this item into.",
          },
          position: { type: "integer", description: "New 1-based position." },
          indent: { type: "integer", description: "Indentation level (0-5)." },
          title: { type: "string" },
          external_url: { type: "string" },
          published: { type: "boolean" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const moduleId = requireParam(args, "module_id");
        const itemId = requireParam(args, "item_id");

        const updated = await client.put(
          `/courses/${courseId}/modules/${moduleId}/items/${itemId}`,
          {
            module_item: omitUndefined({
              module_id: args.move_to_module_id,
              position: args.position,
              indent: args.indent,
              title: args.title,
              external_url: args.external_url,
              published: args.published,
            }),
          },
        );
        return summarizeModuleItem(updated);
      },
    },

    {
      name: "delete_module_item",
      description: "Remove an item from a module (keeps the underlying page/assignment/quiz).",
      annotations: { destructiveHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id", "module_id", "item_id"],
        properties: {
          course_id: { type: "integer" },
          module_id: { type: "integer" },
          item_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const moduleId = requireParam(args, "module_id");
        const itemId = requireParam(args, "item_id");
        await client.delete(`/courses/${courseId}/modules/${moduleId}/items/${itemId}`);
        return { deleted: true, item_id: itemId };
      },
    },
  ];
}
