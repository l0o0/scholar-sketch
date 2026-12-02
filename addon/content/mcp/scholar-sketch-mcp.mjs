import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { request } from "node:http";
import process from "node:process";
import { URL } from "node:url";
import { Buffer } from "node:buffer";
import { setTimeout, clearTimeout } from "node:timers";

const modern = "2026-07-28",
  legacy = "2025-11-25";
const supported = [modern, legacy];
const prefix = "io.modelcontextprotocol/";
const identity = { name: "scholar-sketch", version: "1.0.0" };
const caps = { tools: {}, resources: { subscribe: true } };
const maxBody = 24 * 1024 * 1024;
const isObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const problem = (code, message, data) =>
  Object.assign(new Error(message), { code, data });
const invalid = () => problem(-32602, "Invalid parameters");

async function config() {
  if (process.argv.length !== 4 || process.argv[2] !== "--config")
    throw new Error(
      "Use --config with the connection file saved by Scholar Sketch.",
    );
  const file = await open(
    process.argv[3],
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const stat = await file.stat();
    if (
      !stat.isFile() ||
      stat.size > 8192 ||
      (process.platform !== "win32" &&
        ((stat.mode & 0o077) !== 0 || stat.uid !== process.getuid()))
    )
      throw new Error("Connection file permissions are invalid.");
    const { endpoint, token } = JSON.parse(await file.readFile("utf8"));
    if (
      typeof endpoint !== "string" ||
      !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/scholar-sketch\/mcp$/.test(
        endpoint,
      ) ||
      typeof token !== "string" ||
      !/^[-a-zA-Z0-9._]{32,256}$/.test(token)
    )
      throw invalid();
    return { endpoint: new URL(endpoint), token };
  } finally {
    await file.close();
  }
}

async function main() {
  const { endpoint, token } = await config();
  const shutdown = new globalThis.AbortController();
  const subscriptions = new Map();
  const active = new Set();
  let initialized = false,
    closed = false;
  const emit = (envelope) => {
    if (!closed)
      process.stdout.write(
        JSON.stringify({ jsonrpc: "2.0", ...envelope }) + "\n",
      );
  };
  const complete = (id, result, isModern) =>
    emit({
      id,
      result: isModern
        ? {
            resultType: "complete",
            ...result,
            _meta: { [prefix + "serverInfo"]: identity, ...result._meta },
          }
        : result,
    });
  const sendError = (id, error) =>
    emit({
      id,
      error: {
        code: Number.isInteger(error.code) ? error.code : -32603,
        message: Number.isInteger(error.code)
          ? error.message
          : "Local service unavailable",
        ...(error.data ? { data: error.data } : {}),
      },
    });
  async function host(payload) {
    const body = Buffer.from(JSON.stringify(payload));
    if (body.byteLength > maxBody) throw invalid();
    return new Promise((resolve, reject) => {
      const req = request(
        endpoint,
        {
          method: "POST",
          agent: false,
          signal: shutdown.signal,
          headers: {
            "Content-Type": "application/json",
            "Content-Length": body.length,
            Authorization: "Bearer " + token,
          },
        },
        (res) => {
          const chunks = [];
          let length = 0;
          res.on("error", reject);
          res.on("data", (chunk) => {
            length += chunk.length;
            if (length > 32 * 1024 * 1024)
              res.destroy(new Error("Response size exceeded"));
            else chunks.push(chunk);
          });
          res.on("end", () => {
            try {
              const reply = JSON.parse(Buffer.concat(chunks).toString("utf8"));
              if (res.statusCode !== 200 || reply.error) {
                const reason = reply.error?.code;
                reject(
                  problem(-32001, "The Zotero service declined the request", {
                    reason:
                      typeof reason === "string" &&
                      /^[A-Z_]{1,64}$/.test(reason)
                        ? reason
                        : "UNAVAILABLE",
                    retryable: reply.error?.retryable === true,
                  }),
                );
                return;
              }
              if (!Object.hasOwn(reply, "result")) throw invalid();
              resolve(reply.result);
            } catch (error) {
              reject(error);
            }
          });
        },
      );
      req.on("error", () =>
        reject(problem(-32001, "The Zotero service is unavailable")),
      );
      req.setTimeout(30000, () => req.destroy());
      req.end(body);
    });
  }
  function endSubscription(key, done) {
    const sub = subscriptions.get(key);
    if (!sub) return;
    subscriptions.delete(key);
    clearTimeout(sub.timer);
    if (done && sub.modern)
      complete(key, { _meta: { [prefix + "subscriptionId"]: key } }, true);
  }
  async function listen(key, uris, isModern) {
    if (
      !Array.isArray(uris) ||
      uris.length > 32 ||
      uris.some((uri) => typeof uri !== "string") ||
      subscriptions.size >= 8
    )
      throw invalid();
    if (subscriptions.has(key)) throw invalid();
    const sub = { modern: isModern, stamps: new Map(), timer: undefined };
    subscriptions.set(key, sub);
    const meta = { [prefix + "subscriptionId"]: key };
    const check = async (first) => {
      const changes = await host({ operation: "changes", uris });
      if (subscriptions.get(key) !== sub || closed) return false;
      for (const { uri, stamp } of changes) {
        if (!first && sub.stamps.get(uri) !== stamp)
          emit({
            method: "notifications/resources/updated",
            params: { uri, ...(isModern ? { _meta: meta } : {}) },
          });
        sub.stamps.set(uri, stamp);
      }
      return true;
    };
    let retryDelay = 1100;
    const poll = async () => {
      try {
        if (await check(false)) {
          retryDelay = 1100;
          sub.timer = setTimeout(poll, retryDelay);
        }
      } catch (error) {
        if (subscriptions.get(key) !== sub) return;
        if (error.data?.retryable) {
          retryDelay = Math.min(retryDelay * 2, 16000);
          sub.timer = setTimeout(poll, retryDelay);
        } else endSubscription(key, true);
      }
    };
    try {
      if (!(await check(true))) return false;
      if (isModern)
        emit({
          method: "notifications/subscriptions/acknowledged",
          params: {
            _meta: meta,
            notifications: { resourceSubscriptions: uris },
          },
        });
      sub.timer = setTimeout(poll, 1100);
      return true;
    } catch (error) {
      endSubscription(key, false);
      throw error;
    }
  }
  async function handle(rpc) {
    if (
      !isObject(rpc) ||
      rpc.jsonrpc !== "2.0" ||
      typeof rpc.method !== "string" ||
      ("id" in rpc &&
        !(typeof rpc.id === "string" || Number.isSafeInteger(rpc.id)))
    ) {
      sendError(null, problem(-32600, "Invalid request"));
      return;
    }
    const { id, method } = rpc,
      p = rpc.params ?? {};
    if (id === undefined) {
      if (
        method === "notifications/cancelled" &&
        subscriptions.get(p.requestId)?.modern
      )
        endSubscription(p.requestId, false);
      return;
    }
    if (active.has(id) || subscriptions.get(id)?.modern || active.size >= 12) {
      sendError(
        id,
        problem(-32600, "Too many or duplicate outstanding requests"),
      );
      return;
    }
    active.add(id);
    try {
      if (!isObject(p)) throw invalid();
      const m = p._meta,
        version = m?.[prefix + "protocolVersion"],
        isModern = version !== undefined;
      if (isModern) {
        if (version !== modern)
          throw problem(-32022, "Unsupported protocol version", {
            supported,
            requested: version,
          });
        const info = m[prefix + "clientInfo"];
        if (
          (info !== undefined &&
            (!isObject(info) ||
              typeof info.name !== "string" ||
              typeof info.version !== "string")) ||
          !isObject(m[prefix + "clientCapabilities"])
        )
          throw invalid();
      }
      if (method === "initialize" && !isModern) {
        if (
          initialized ||
          typeof p.protocolVersion !== "string" ||
          !isObject(p.clientInfo) ||
          !isObject(p.capabilities)
        )
          throw invalid();
        await host({ operation: "catalog" });
        initialized = true;
        complete(
          id,
          { protocolVersion: legacy, capabilities: caps, serverInfo: identity },
          false,
        );
        return;
      }
      if (!isModern && !initialized)
        throw problem(
          -32002,
          "Initialize this connection or supply per-request MCP metadata",
        );
      if (method === "server/discover" && isModern) {
        await host({ operation: "catalog" });
        complete(
          id,
          {
            supportedVersions: supported,
            capabilities: caps,
            _meta: { [prefix + "serverInfo"]: identity },
          },
          true,
        );
        return;
      }
      if (method === "ping") {
        complete(id, {}, isModern);
        return;
      }
      if (method === "tools/list" || method === "resources/list") {
        if (p.cursor !== undefined) throw invalid();
        const catalog = await host({ operation: "catalog" }),
          field = method === "tools/list" ? "tools" : "resources";
        complete(id, { [field]: catalog[field] }, isModern);
        return;
      }
      if (method === "resources/read") {
        if (typeof p.uri !== "string") throw invalid();
        const doc = await host({ operation: "resource", uri: p.uri });
        complete(
          id,
          {
            contents: [
              {
                uri: p.uri,
                mimeType: "application/json",
                text: JSON.stringify(doc),
              },
            ],
          },
          isModern,
        );
        return;
      }
      if (method === "tools/call") {
        const args = p.arguments === undefined ? {} : p.arguments;
        if (typeof p.name !== "string" || !isObject(args)) throw invalid();
        try {
          const value = await host({
            operation: "tool",
            name: p.name,
            arguments: args,
          });
          complete(
            id,
            { content: [{ type: "text", text: JSON.stringify(value) }] },
            isModern,
          );
        } catch (error) {
          if (!error.data) throw error;
          complete(
            id,
            {
              isError: true,
              content: [{ type: "text", text: JSON.stringify(error.data) }],
            },
            isModern,
          );
        }
        return;
      }
      if (method === "subscriptions/listen" && isModern) {
        if (!isObject(p.notifications)) throw invalid();
        await listen(id, p.notifications.resourceSubscriptions ?? [], true);
        return;
      }
      if (
        !isModern &&
        (method === "resources/subscribe" || method === "resources/unsubscribe")
      ) {
        if (typeof p.uri !== "string") throw invalid();
        const key = "legacy:" + p.uri;
        if (method === "resources/unsubscribe") endSubscription(key, false);
        else if (!subscriptions.has(key)) await listen(key, [p.uri], false);
        complete(id, {}, false);
        return;
      }
      throw problem(-32601, "Method not found");
    } catch (error) {
      sendError(id, error);
    } finally {
      active.delete(id);
    }
  }

  let parts = [],
    length = 0,
    skip = false;
  const tasks = new Set();
  for await (const chunk of process.stdin) {
    let start = 0;
    while (start < chunk.length) {
      const end = chunk.indexOf(10, start),
        part = chunk.subarray(start, end === -1 ? chunk.length : end);
      if (!skip) {
        length += part.length;
        if (length > maxBody) {
          skip = true;
          parts = [];
          sendError(null, problem(-32600, "Message size exceeded"));
        } else if (part.length) parts.push(part);
      }
      if (end === -1) break;
      if (!skip && length) {
        try {
          const task = handle(
            JSON.parse(Buffer.concat(parts, length).toString("utf8")),
          );
          tasks.add(task);
          void task.finally(() => tasks.delete(task));
        } catch {
          sendError(null, problem(-32700, "Invalid JSON"));
        }
      }
      parts = [];
      length = 0;
      skip = false;
      start = end + 1;
    }
    if (process.stdout.writableNeedDrain)
      await new Promise((resolve) => process.stdout.once("drain", resolve));
  }
  // Let admitted one-shot requests and initial subscription validation answer once.
  await Promise.allSettled(tasks);
  for (const key of subscriptions.keys()) endSubscription(key, true);
  closed = true;
  shutdown.abort();
}

main().catch(() => {
  process.stderr.write(
    "Scholar Sketch could not open the private connection file. Check the command in Zotero settings.\n",
  );
  process.exitCode = 1;
});
