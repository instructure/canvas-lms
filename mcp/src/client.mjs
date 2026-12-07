import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_OPENLMS_HOME = path.join(
  os.homedir(),
  "Library",
  "Application Support",
  "OpenLMS",
);

export class OpenLMSError extends Error {
  constructor(message, { status = null, body = null, url = null } = {}) {
    super(message);
    this.name = "OpenLMSError";
    this.status = status;
    this.body = body;
    this.url = url;
  }
}

export function resolveConfig(overrides = {}) {
  const openlmsHome =
    overrides.openlmsHome || process.env.OPENLMS_HOME || DEFAULT_OPENLMS_HOME;
  const webPort = process.env.OPENLMS_WEB_PORT || "3939";
  const baseUrl = (
    overrides.baseUrl ||
    process.env.OPENLMS_URL ||
    `http://127.0.0.1:${webPort}`
  ).replace(/\/+$/, "");

  let token = overrides.token || process.env.OPENLMS_API_TOKEN || "";
  let tokenSource = overrides.token
    ? "override"
    : process.env.OPENLMS_API_TOKEN
      ? "env:OPENLMS_API_TOKEN"
      : null;

  if (!token) {
    const candidates = [
      overrides.tokenFile,
      process.env.OPENLMS_TOKEN_FILE,
      path.join(openlmsHome, "tokens", "faculty.token"),
      path.join(openlmsHome, "tokens", "desktop.token"),
    ].filter(Boolean);

    for (const candidate of candidates) {
      try {
        const value = fs.readFileSync(candidate, "utf8").trim();
        if (value) {
          token = value;
          tokenSource = candidate;
          break;
        }
      } catch {
        // Try next token path
      }
    }
  }

  const defaultAccountId = Number(
    overrides.defaultAccountId || process.env.OPENLMS_ACCOUNT_ID || 1,
  );

  return { baseUrl, token, tokenSource, openlmsHome, defaultAccountId };
}

/**
 * Append nested Canvas query params (arrays as key[]=v, objects as key[sub]=v).
 */
export function appendQueryParams(searchParams, params, prefix = "") {
  if (!params || typeof params !== "object") return;
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const fullKey = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      const arrayKey = fullKey.endsWith("[]") ? fullKey : `${fullKey}[]`;
      for (const item of value) {
        if (item !== undefined && item !== null) {
          searchParams.append(arrayKey, String(item));
        }
      }
    } else if (typeof value === "object") {
      appendQueryParams(searchParams, value, fullKey);
    } else {
      searchParams.append(fullKey, String(value));
    }
  }
}

export function parseNextLink(linkHeader) {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    const match = part.match(/<([^>]+)>\s*;\s*rel="([^"]+)"/);
    if (match && match[2] === "next") {
      return match[1];
    }
  }
  return null;
}

function formatCanvasError(status, statusText, body, url) {
  let detail = "";
  if (body && typeof body === "object") {
    if (Array.isArray(body.errors)) {
      detail = body.errors
        .map((e) => (typeof e === "string" ? e : e.message || JSON.stringify(e)))
        .join("; ");
    } else if (body.errors && typeof body.errors === "object") {
      detail = Object.entries(body.errors)
        .map(([k, v]) => {
          const msgs = Array.isArray(v)
            ? v.map((item) => item.message || JSON.stringify(item)).join(", ")
            : String(v);
          return `${k}: ${msgs}`;
        })
        .join("; ");
    } else if (body.message) {
      detail = body.message;
    } else if (body.error) {
      detail = body.error;
    } else {
      detail = JSON.stringify(body);
    }
  } else if (typeof body === "string" && body.trim()) {
    detail = body.trim().slice(0, 400);
  }
  return `OpenLMS API ${status} ${statusText}${detail ? `: ${detail}` : ""} (${url})`;
}

export class OpenLMSClient {
  constructor(overrides = {}) {
    this.config = resolveConfig(overrides);
    this._selfCache = null;
  }

  get baseUrl() {
    return this.config.baseUrl;
  }

  get defaultAccountId() {
    return this.config.defaultAccountId;
  }

  ensureToken() {
    if (!this.config.token) {
      // Re-resolve in case token was provisioned after server start
      this.config = resolveConfig({
        baseUrl: this.config.baseUrl,
        openlmsHome: this.config.openlmsHome,
        defaultAccountId: this.config.defaultAccountId,
      });
    }
    if (!this.config.token) {
      throw new OpenLMSError(
        `No OpenLMS API token found. Set OPENLMS_API_TOKEN or run "script/openlms/setup db" to generate tokens in ${path.join(this.config.openlmsHome, "tokens")}.`,
      );
    }
    return this.config.token;
  }

  buildUrl(apiPath, query) {
    const isAbsolute = /^https?:\/\//i.test(apiPath);
    const normalizedPath = isAbsolute
      ? apiPath
      : apiPath.startsWith("/api/")
        ? `${this.config.baseUrl}${apiPath}`
        : `${this.config.baseUrl}/api/v1${apiPath.startsWith("/") ? "" : "/"}${apiPath}`;
    const url = new URL(normalizedPath);
    if (query) {
      appendQueryParams(url.searchParams, query);
    }
    return url.toString();
  }

  async request(method, apiPath, { query, body, headers = {} } = {}) {
    const token = this.ensureToken();
    const url = this.buildUrl(apiPath, query);

    const reqHeaders = {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Accept-Language": "en",
      ...headers,
    };

    const fetchOpts = { method, headers: reqHeaders };
    if (body !== undefined && body !== null) {
      if (body instanceof FormData) {
        fetchOpts.body = body;
      } else {
        reqHeaders["Content-Type"] = "application/json";
        fetchOpts.body = JSON.stringify(body);
      }
    }

    let response;
    try {
      response = await fetch(url, fetchOpts);
    } catch (err) {
      throw new OpenLMSError(
        `Cannot connect to OpenLMS at ${this.config.baseUrl} (${err.message}). Make sure OpenLMS.app or "script/openlms/run web" is running.`,
        { url },
      );
    }

    const contentType = response.headers.get("content-type") || "";
    let parsed = null;
    const text = await response.text();
    if (text) {
      if (contentType.includes("application/json")) {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      } else {
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = text;
        }
      }
    }

    if (!response.ok) {
      throw new OpenLMSError(
        formatCanvasError(response.status, response.statusText, parsed, url),
        { status: response.status, body: parsed, url },
      );
    }

    return { data: parsed, headers: response.headers, status: response.status };
  }

  async get(apiPath, query) {
    const { data } = await this.request("GET", apiPath, { query });
    return data;
  }

  async post(apiPath, body, query) {
    const { data } = await this.request("POST", apiPath, { body, query });
    return data;
  }

  async put(apiPath, body, query) {
    const { data } = await this.request("PUT", apiPath, { body, query });
    return data;
  }

  async delete(apiPath, query, body) {
    const { data } = await this.request("DELETE", apiPath, { query, body });
    return data;
  }

  /**
   * Paginate through a Canvas list endpoint following Link rel="next" headers.
   */
  async paginate(apiPath, query = {}, { maxPages = 10 } = {}) {
    const mergedQuery = { per_page: 100, ...query };
    const results = [];
    let nextUrl = this.buildUrl(apiPath, mergedQuery);
    let page = 0;

    while (nextUrl && page < maxPages) {
      page += 1;
      const { data, headers } = await this.request("GET", nextUrl);
      if (Array.isArray(data)) {
        results.push(...data);
      } else if (data !== null && data !== undefined) {
        return data;
      }
      nextUrl = parseNextLink(headers.get("link"));
    }

    return results;
  }

  async getSelf() {
    if (!this._selfCache) {
      this._selfCache = await this.get("/users/self");
    }
    return this._selfCache;
  }

  /**
   * Canvas 3-step file upload flow wrapped into one call.
   */
  async uploadCourseFile(courseId, { filename, buffer, contentType = "application/octet-stream", folderPath, onDuplicate = "overwrite" }) {
    const initBody = {
      name: filename,
      size: buffer.byteLength,
      content_type: contentType,
      on_duplicate: onDuplicate,
    };
    if (folderPath) {
      initBody.parent_folder_path = folderPath;
    }

    // Step 1: Notify Canvas and get upload target + params
    const preflight = await this.post(`/courses/${courseId}/files`, initBody);
    if (!preflight?.upload_url) {
      throw new OpenLMSError("Canvas file upload preflight did not return upload_url", {
        body: preflight,
      });
    }

    // Step 2: Upload bytes to upload_url as multipart/form-data
    const form = new FormData();
    if (preflight.upload_params && typeof preflight.upload_params === "object") {
      for (const [k, v] of Object.entries(preflight.upload_params)) {
        if (v !== undefined && v !== null) {
          form.append(k, String(v));
        }
      }
    }
    const blob = new Blob([buffer], { type: contentType });
    form.append("file", blob, filename);

    // Canvas local file uploads may target the same server with a relative or absolute URL
    const uploadUrl = /^https?:\/\//i.test(preflight.upload_url)
      ? preflight.upload_url
      : `${this.config.baseUrl}${preflight.upload_url.startsWith("/") ? "" : "/"}${preflight.upload_url}`;

    const uploadResp = await fetch(uploadUrl, {
      method: "POST",
      body: form,
      redirect: "manual",
    });

    // Step 3: Follow redirect / confirmation if 3xx, or parse JSON directly if 200/201
    if (uploadResp.status >= 300 && uploadResp.status < 400) {
      const location = uploadResp.headers.get("location");
      if (location) {
        const { data } = await this.request("GET", location);
        return data;
      }
    }

    const respText = await uploadResp.text();
    if (!uploadResp.ok) {
      throw new OpenLMSError(
        `File upload step 2 failed (${uploadResp.status}): ${respText.slice(0, 400)}`,
        { status: uploadResp.status, url: uploadUrl },
      );
    }

    return respText ? JSON.parse(respText) : null;
  }
}
