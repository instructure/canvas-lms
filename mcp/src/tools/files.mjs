import fs from "node:fs";
import path from "node:path";
import { omitUndefined, requireParam } from "../helpers.mjs";

const MIME_BY_EXT = {
  ".pdf": "application/pdf",
  ".md": "text/markdown",
  ".txt": "text/plain",
  ".html": "text/html",
  ".css": "text/css",
  ".js": "text/javascript",
  ".json": "application/json",
  ".csv": "text/csv",
  ".py": "text/x-python",
  ".rb": "text/x-ruby",
  ".ts": "text/typescript",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  ".zip": "application/zip",
};

function guessContentType(filename) {
  const ext = path.extname(filename || "").toLowerCase();
  return MIME_BY_EXT[ext] || "application/octet-stream";
}

function summarizeFile(f) {
  if (!f) return null;
  return omitUndefined({
    id: f.id,
    folder_id: f.folder_id,
    display_name: f.display_name,
    filename: f.filename,
    content_type: f["content-type"] || f.content_type,
    size: f.size,
    url: f.url,
    created_at: f.created_at,
    updated_at: f.updated_at,
  });
}

export function createFileTools(client) {
  return [
    {
      name: "list_files",
      description: "List files uploaded to a course.",
      annotations: { readOnlyHint: true },
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer" },
          search_term: { type: "string" },
          content_types: { type: "array", items: { type: "string" } },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");
        const files = await client.paginate(
          `/courses/${courseId}/files`,
          omitUndefined({
            search_term: args.search_term,
            content_types: args.content_types,
          }),
        );
        return {
          count: files.length,
          files: files.map(summarizeFile),
        };
      },
    },

    {
      name: "upload_file",
      description:
        "Upload a file (PDF, slides, notes, starter code, dataset) to a course from either a local file_path or inline content + filename. Optionally attaches the uploaded file to a module.",
      inputSchema: {
        type: "object",
        required: ["course_id"],
        properties: {
          course_id: { type: "integer" },
          file_path: {
            type: "string",
            description: "Absolute local file path on disk to upload.",
          },
          filename: {
            type: "string",
            description: "Filename in OpenLMS (required when using inline content; optional override for file_path).",
          },
          content: {
            type: "string",
            description: "Inline file content (UTF-8 text, or base64 if encoding='base64').",
          },
          encoding: {
            type: "string",
            enum: ["utf8", "base64"],
            description: "Encoding of inline content (default: 'utf8').",
          },
          content_type: { type: "string", description: "Optional MIME type override." },
          folder_path: {
            type: "string",
            description: "Optional course subfolder path (e.g., 'readings/week1').",
          },
          module_id: {
            type: "integer",
            description: "Optional module ID to attach the uploaded file to.",
          },
          module_position: { type: "integer" },
        },
      },
      handler: async (args) => {
        const courseId = requireParam(args, "course_id");

        let buffer;
        let filename;

        if (args.file_path) {
          buffer = fs.readFileSync(args.file_path);
          filename = args.filename || path.basename(args.file_path);
        } else if (args.content !== undefined) {
          filename = requireParam(args, "filename");
          buffer = Buffer.from(args.content, args.encoding === "base64" ? "base64" : "utf8");
        } else {
          throw new Error("Provide either file_path or content + filename.");
        }

        const contentType = args.content_type || guessContentType(filename);
        const uploaded = await client.uploadCourseFile(courseId, {
          filename,
          buffer,
          contentType,
          folderPath: args.folder_path,
        });

        let moduleItem = null;
        if (args.module_id && uploaded?.id) {
          moduleItem = await client.post(
            `/courses/${courseId}/modules/${args.module_id}/items`,
            {
              module_item: omitUndefined({
                type: "File",
                content_id: uploaded.id,
                position: args.module_position,
              }),
            },
          );
        }

        return omitUndefined({
          file: summarizeFile(uploaded),
          module_item_id: moduleItem?.id,
        });
      },
    },

    {
      name: "delete_file",
      description: "Delete a file from OpenLMS.",
      annotations: { destructiveHint: true },
      inputSchema: {
        type: "object",
        required: ["file_id"],
        properties: {
          file_id: { type: "integer" },
        },
      },
      handler: async (args) => {
        const fileId = requireParam(args, "file_id");
        await client.delete(`/files/${fileId}`);
        return { deleted: true, file_id: fileId };
      },
    },
  ];
}
