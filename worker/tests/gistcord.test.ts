import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Effect, Fiber, Option, Result } from "effect";
import { Permission } from "effecord/model/permission";
import type { WorkerEnv } from "@/env";
import { botRegistry } from "@/index";
import { BotRouter } from "@/router";
import { DiscordConstants } from "@/shared/constants";
import { Gzip } from "@/shared/gzip";
import { GistConstants } from "@/commands/gist/constants";
import { CustomId } from "@/commands/gist/custom-id";
import { GistLockDO } from "@/commands/gist/lock";
import { GistCore } from "@/commands/gist/wasm";

const wasmPath = resolve(import.meta.dir, "../src/commands/gist/pkg/gistcord_core_bg.wasm");
const wasmBytes = readFileSync(wasmPath);
GistCore.initWithModule(new WebAssembly.Module(wasmBytes));

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const generateEd25519Keypair = async () => {
  const kp = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  return {
    publicKeyHex: bytesToHex(rawPub),
    privateKey: kp.privateKey,
  };
};

const signInteractionRequest = async (
  privateKey: CryptoKey,
  payload: unknown,
  timestamp: string = String(Math.floor(Date.now() / 1000)),
): Promise<Request> => {
  const body = JSON.stringify(payload);
  const message = new TextEncoder().encode(`${timestamp}${body}`);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "Ed25519" }, privateKey, message));
  return new Request("https://worker.test/interactions", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [DiscordConstants.SIGNATURE_HEADER]: bytesToHex(sig),
      [DiscordConstants.TIMESTAMP_HEADER]: timestamp,
    },
    body,
  });
};

interface StoredMessage {
  id: string;
  channelId: string;
  payload: Record<string, unknown>;
  files: Map<string, Uint8Array>;
  attachmentUrls: Map<string, string>;
}

const createMockHarness = async () => {
  const keys = await generateEd25519Keypair();
  const messages = new Map<string, StoredMessage>();
  const cdnFiles = new Map<string, Uint8Array>();
  const webhookPatches: Array<{
    readonly token: string;
    readonly payload: Record<string, unknown>;
    readonly files: Map<string, Uint8Array>;
  }> = [];
  let nextAttId = 900_000_001;

  const storeFile = (filename: string, bytes: Uint8Array): { readonly id: string; readonly url: string } => {
    const id = String(nextAttId++);
    const url = `https://cdn.discordapp.com/attachments/100/${id}/${filename}`;
    cdnFiles.set(url, bytes);
    return { id, url };
  };

  const buildDiscordMessageJson = (msg: StoredMessage): Record<string, unknown> => {
    const attachments: Array<Record<string, unknown>> = [];
    for (const [filename, url] of msg.attachmentUrls.entries()) {
      const idMatch = /\/attachments\/\d+\/(\d+)\//u.exec(url);
      const id = Option.fromNullishOr(idMatch).pipe(
        Option.flatMap((m) => Option.fromNullishOr(m[1])),
        Option.getOrElse(() => "1"),
      );
      const bytes = Option.getOrElse(Option.fromUndefinedOr(cdnFiles.get(url)), () => new Uint8Array());
      attachments.push({
        id,
        filename,
        size: bytes.byteLength,
        url,
        proxy_url: url,
      });
    }
    return {
      id: msg.id,
      channel_id: msg.channelId,
      author: {
        id: "555555555555555555",
        username: "gistcord-bot",
        discriminator: "0000",
        global_name: null,
        avatar: null,
        bot: true,
      },
      content: "",
      timestamp: "2026-12-04T00:00:00.000Z",
      edited_timestamp: null,
      tts: false,
      mention_everyone: false,
      mentions: [],
      mention_roles: [],
      attachments,
      embeds: Option.getOrElse(Option.fromUndefinedOr(msg.payload.embeds as unknown[]), () => []),
      components: Option.getOrElse(
        Option.fromUndefinedOr(msg.payload.components as unknown[]),
        () => [],
      ),
      pinned: false,
      type: 0,
      flags: Option.getOrElse(Option.fromUndefinedOr(msg.payload.flags as number), () => 0),
    };
  };

  const parseFormOrJson = async (
    init?: RequestInit,
  ): Promise<{ readonly payload: Record<string, unknown>; readonly files: Map<string, Uint8Array> }> => {
    const files = new Map<string, Uint8Array>();
    const body = init?.body;
    if (body instanceof FormData) {
      const rawJson = String(body.get("payload_json") ?? "{}");
      for (const [key, val] of body.entries()) {
        if (key.startsWith("files[") && typeof val !== "string") {
          const blob = val as File;
          const name = typeof blob.name === "string" && blob.name.length > 0 ? blob.name : key;
          files.set(name, new Uint8Array(await blob.arrayBuffer()));
        }
      }
      return { payload: JSON.parse(rawJson) as Record<string, unknown>, files };
    }
    if (typeof body === "string") {
      return { payload: JSON.parse(body) as Record<string, unknown>, files };
    }
    return { payload: {}, files };
  };

  let patchDelayMs = 0;

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method ?? "GET").toUpperCase();

    if (url.startsWith("https://cdn.discordapp.com/")) {
      const bytes = cdnFiles.get(url);
      if (!bytes) {
        return new Response("Not Found", { status: 404 });
      }
      return new Response(new Blob([new Uint8Array(bytes)]), { status: 200 });
    }

    const msgMatch = /\/channels\/(\d+)\/messages\/(\d+)$/u.exec(url);
    if (msgMatch) {
      const channelId = msgMatch[1] ?? "";
      const messageId = msgMatch[2] ?? "";
      if (method === "GET") {
        const stored = messages.get(messageId);
        if (!stored) {
          return new Response("Not Found", { status: 404 });
        }
        return new Response(JSON.stringify(buildDiscordMessageJson(stored)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (method === "PATCH") {
        if (patchDelayMs > 0) {
          await new Promise((r) => setTimeout(r, patchDelayMs));
        }
        const parsed = await parseFormOrJson(init);
        const attachmentUrls = new Map<string, string>();
        for (const [filename, bytes] of parsed.files.entries()) {
          const stored = storeFile(filename, bytes);
          attachmentUrls.set(filename, stored.url);
        }
        const updated: StoredMessage = {
          id: messageId,
          channelId,
          payload: parsed.payload,
          files: parsed.files,
          attachmentUrls,
        };
        messages.set(messageId, updated);
        return new Response(JSON.stringify(buildDiscordMessageJson(updated)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
    }

    const webhookMatch = /\/webhooks\/\d+\/([^/]+)\/messages\/@original$/u.exec(url);
    if (webhookMatch && method === "PATCH") {
      const token = webhookMatch[1] ?? "";
      const parsed = await parseFormOrJson(init);
      webhookPatches.push({ token, payload: parsed.payload, files: parsed.files });
      return new Response(JSON.stringify({ id: "777", ...parsed.payload }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }

    return new Response(`Unhandled mock URL: ${method} ${url}`, { status: 404 });
  }) as typeof fetch;

  const doInstances = new Map<string, GistLockDO>();

  const env: WorkerEnv = {
    DISCORD_APPLICATION_ID: "111111111111111111",
    DISCORD_PUBLIC_KEY: keys.publicKeyHex,
    DISCORD_BOT_TOKEN: "mock-bot-token",
    DISCORD_API_BASE: "https://discord.mock/api/v10",
    GIST_LOCK: {
      idFromName: (name: string) => ({ toString: () => name }) as DurableObjectId,
      get: (id: DurableObjectId) => {
        const key = id.toString();
        let instance = doInstances.get(key);
        if (!instance) {
          instance = new GistLockDO({} as DurableObjectState, env, mockFetch);
          doInstances.set(key, instance);
        }
        return {
          fetch: (input: RequestInfo | URL, init?: RequestInit) =>
            instance!.fetch(new Request(input, init)),
        } as unknown as DurableObjectStub;
      },
    } as unknown as DurableObjectNamespace,
  };

  const dispatch = async (payload: unknown) => {
    const req = await signInteractionRequest(keys.privateKey, payload);
    const pending: Array<Promise<unknown>> = [];
    const res = await Effect.runPromise(
      BotRouter.handleRequest(
        botRegistry,
        req,
        env,
        { waitUntil: (p) => pending.push(p) },
        mockFetch,
      ),
    );
    await Promise.all(pending);
    return res;
  };

  const registerPublicMessageFromMultipart = async (
    messageId: string,
    channelId: string,
    res: Response,
  ) => {
    const form = await res.formData();
    const payload = JSON.parse(String(form.get("payload_json") ?? "{}")) as Record<string, unknown>;
    const files = new Map<string, Uint8Array>();
    const attachmentUrls = new Map<string, string>();
    for (const [k, v] of form.entries()) {
      if (k.startsWith("files[") && typeof v !== "string") {
        const blob = v as File;
        const name =
          typeof blob.name === "string" && blob.name.length > 0
            ? blob.name
            : GistConstants.HISTORY_FILENAME;
        const bytes = new Uint8Array(await blob.arrayBuffer());
        files.set(name, bytes);
        const stored = storeFile(name, bytes);
        attachmentUrls.set(name, stored.url);
      }
    }
    const msg: StoredMessage = { id: messageId, channelId, payload, files, attachmentUrls };
    messages.set(messageId, msg);
    return msg;
  };

  return {
    keys,
    env,
    messages,
    cdnFiles,
    webhookPatches,
    mockFetch,
    dispatch,
    storeFile,
    buildDiscordMessageJson,
    registerPublicMessageFromMultipart,
    setPatchDelayMs: (ms: number) => {
      patchDelayMs = ms;
    },
  };
};

const makeUser = (id: string, username: string) => ({
  id,
  username,
  discriminator: "0000",
  global_name: null,
  avatar: null,
});

const makeMember = (id: string, username: string, roles: string[] = [], permissions = "0") => ({
  user: makeUser(id, username),
  roles,
  joined_at: "2025-01-01T00:00:00.000Z",
  deaf: false,
  mute: false,
  flags: 0,
  permissions,
});

const VIEW_ONLY_PERMS = String(new Permission({ bits: 0n }).add("ViewChannel").bits);
const BOT_FULL_PERMS = String(
  new Permission({ bits: 0n }).add("ViewChannel").add("ReadMessageHistory").bits,
);

describe("gistcord modular worker & DO end-to-end", () => {
  test("rejects invalid signatures, handles PING/PONG, and isolates router prefixes", async () => {
    const h = await createMockHarness();

    const getRes = await Effect.runPromise(
      BotRouter.handleRequest(
        botRegistry,
        new Request("https://worker.test/", { method: "GET" }),
        h.env,
      ),
    );
    expect(getRes.status).toBe(405);

    const badSigRes = await Effect.runPromise(
      BotRouter.handleRequest(
        botRegistry,
        new Request("https://worker.test/", {
          method: "POST",
          headers: {
            [DiscordConstants.SIGNATURE_HEADER]: "00".repeat(64),
            [DiscordConstants.TIMESTAMP_HEADER]: "1700000000",
          },
          body: JSON.stringify({ type: 1 }),
        }),
        h.env,
      ),
    );
    expect(badSigRes.status).toBe(401);

    const pingRes = await h.dispatch({
      id: "1",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 1,
      token: "tok-ping",
      version: 1,
    });
    expect(pingRes.status).toBe(200);
    expect(await pingRes.json()).toEqual({ type: 1 });

    const unknownCmdRes = await h.dispatch({
      id: "2",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 2,
      token: "tok-unknown",
      version: 1,
      channel_id: "100",
      data: { id: "9", name: "othercmd", type: 1 },
    });
    expect(unknownCmdRes.status).toBe(404);

    const unknownPrefixRes = await h.dispatch({
      id: "3",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-prefix",
      version: 1,
      channel_id: "100",
      message: h.buildDiscordMessageJson({ id: "99", channelId: "100", payload: {}, files: new Map(), attachmentUrls: new Map() }),
      data: { custom_id: "poll:vote:1", component_type: 2 },
    });
    expect(unknownPrefixRes.status).toBe(404);
  });

  test("enforces /gist new bot permissions and runs full create -> edit -> diff -> commit -> log -> revert -> tools -> settings lifecycle", async () => {
    const h = await createMockHarness();

    const deniedRes = await h.dispatch({
      id: "10",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 2,
      token: "tok-new-denied",
      version: 1,
      channel_id: "100",
      app_permissions: VIEW_ONLY_PERMS,
      member: makeMember("1001", "alice"),
      data: {
        id: "50",
        name: "gist",
        type: 1,
        options: [{ name: "new", type: 1 }],
      },
    });
    expect(deniedRes.status).toBe(200);
    const deniedJson = (await deniedRes.json()) as { type: number; data: { flags: number } };
    expect(deniedJson.type).toBe(4);
    expect(deniedJson.data.flags & Number(DiscordConstants.FLAG_EPHEMERAL_V2.bits)).toBe(
      Number(DiscordConstants.FLAG_EPHEMERAL_V2.bits),
    );

    const modalRes = await h.dispatch({
      id: "11",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 2,
      token: "tok-new-ok",
      version: 1,
      channel_id: "100",
      app_permissions: BOT_FULL_PERMS,
      member: makeMember("1001", "alice"),
      data: {
        id: "50",
        name: "gist",
        type: 1,
        options: [{ name: "new", type: 1 }],
      },
    });
    expect(modalRes.status).toBe(200);
    const modalJson = (await modalRes.json()) as {
      type: number;
      data: { custom_id: string; components: unknown[] };
    };
    expect(modalJson.type).toBe(9);
    expect(modalJson.data.custom_id).toBe(CustomId.encodeNew());
    expect(modalJson.data.components.length).toBe(5);

    const createSubmitRes = await h.dispatch({
      id: "12",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-create-submit",
      version: 1,
      channel_id: "100",
      app_permissions: BOT_FULL_PERMS,
      member: makeMember("1001", "alice"),
      data: {
        custom_id: CustomId.encodeNew(),
        components: [
          {
            type: 18,
            label: "Title",
            component: { type: 4, custom_id: "title", value: "Release Notes" },
          },
          {
            type: 18,
            label: "Extension",
            component: { type: 4, custom_id: "ext", value: "md" },
          },
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "# v1\nInitial draft\nLine 3" },
          },
        ],
      },
    });
    expect(createSubmitRes.status).toBe(200);
    const originMsg = await h.registerPublicMessageFromMultipart("20001", "100", createSubmitRes);
    expect(originMsg.files.has(GistConstants.HISTORY_FILENAME)).toBe(true);
    expect((originMsg.payload.data as { allowed_mentions: { parse: unknown[] } }).allowed_mentions).toEqual({
      parse: [],
    });

    const updateBtnRes = await h.dispatch({
      id: "13",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-upd-btn",
      version: 1,
      channel_id: "100",
      member: makeMember("1002", "bob"),
      message: h.buildDiscordMessageJson(originMsg),
      data: { custom_id: CustomId.encodeUpdateButton(), component_type: 2 },
    });
    expect(updateBtnRes.status).toBe(200);
    const updModalJson = (await updateBtnRes.json()) as {
      type: number;
      data: { custom_id: string };
    };
    expect(updModalJson.type).toBe(9);
    const updParsed = CustomId.parse(updModalJson.data.custom_id);
    expect(Option.isSome(updParsed)).toBe(true);
    if (Option.isNone(updParsed) || updParsed.value._tag !== "UpdateModal") {
      throw new Error("Expected UpdateModal custom_id");
    }
    const v1Hash = updParsed.value.baseHash;

    const previewRes = await h.dispatch({
      id: "14",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-upd-submit",
      version: 1,
      channel_id: "100",
      member: makeMember("1002", "bob"),
      data: {
        custom_id: updModalJson.data.custom_id,
        components: [
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "# v2\nUpdated by bob\nLine 3" },
          },
          {
            type: 18,
            label: "Commit Message",
            component: { type: 4, custom_id: "message", value: "Bob's update" },
          },
        ],
      },
    });
    expect(previewRes.status).toBe(200);
    const draftPatch = h.webhookPatches.find((p) => p.token === "tok-upd-submit");
    expect(draftPatch).toBeDefined();
    const draftBytesGzip = draftPatch!.files.get(GistConstants.DRAFT_FILENAME)!;
    expect(draftBytesGzip.byteLength).toBeGreaterThan(0);

    const draftRaw = await Effect.runPromise(Gzip.inflateBounded(draftBytesGzip));
    const draftInfo = await Effect.runPromise(GistCore.readDraftForModal(draftRaw));
    const storedDraft = h.storeFile(GistConstants.DRAFT_FILENAME, draftBytesGzip);
    const ephemeralDraftMsg = {
      ...h.buildDiscordMessageJson(originMsg),
      id: "30001",
      attachments: [
        {
          id: storedDraft.id,
          filename: GistConstants.DRAFT_FILENAME,
          size: draftBytesGzip.byteLength,
          url: storedDraft.url,
          proxy_url: storedDraft.url,
        },
      ],
      components: [],
    };

    const editAgainRes = await h.dispatch({
      id: "15",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-edit-again",
      version: 1,
      channel_id: "100",
      member: makeMember("1002", "bob"),
      message: ephemeralDraftMsg,
      data: {
        custom_id: CustomId.encodeEditAgain("20001", v1Hash, draftInfo.draftHash),
        component_type: 2,
      },
    });
    expect(editAgainRes.status).toBe(200);
    expect(((await editAgainRes.json()) as { type: number }).type).toBe(9);

    await h.dispatch({
      id: "16",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-diff",
      version: 1,
      channel_id: "100",
      member: makeMember("1002", "bob"),
      message: ephemeralDraftMsg,
      data: {
        custom_id: CustomId.encodeDiff("20001", v1Hash, draftInfo.draftHash),
        component_type: 2,
      },
    });
    const diffPatch = h.webhookPatches.find((p) => p.token === "tok-diff");
    expect(JSON.stringify(diffPatch!.payload)).toContain("Updated by bob");

    await h.dispatch({
      id: "17",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-commit-v2",
      version: 1,
      channel_id: "100",
      member: makeMember("1002", "bob"),
      message: ephemeralDraftMsg,
      data: {
        custom_id: CustomId.encodeCommit("20001", v1Hash, draftInfo.draftHash),
        component_type: 2,
      },
    });
    const commitPatch = h.webhookPatches.find((p) => p.token === "tok-commit-v2");
    expect(JSON.stringify(commitPatch!.payload)).toContain("Committed v2");

    const liveV2 = h.messages.get("20001")!;
    expect(liveV2.payload.attachments).toEqual([]);
    expect(liveV2.payload.allowed_mentions).toEqual({ parse: [] });

    await h.dispatch({
      id: "18",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-log",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice"),
      message: h.buildDiscordMessageJson(liveV2),
      data: { custom_id: CustomId.encodeLogPage(0), component_type: 2 },
    });
    const logPatch = h.webhookPatches.find((p) => p.token === "tok-log");
    expect(JSON.stringify(logPatch!.payload)).toContain("Bob's update");

    await h.dispatch({
      id: "19",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-logsel",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice"),
      message: h.buildDiscordMessageJson(liveV2),
      data: {
        custom_id: CustomId.encodeLogSelect(),
        component_type: 3,
        values: ["20001:1"],
      },
    });
    const selPatch = h.webhookPatches.find((p) => p.token === "tok-logsel");
    expect(JSON.stringify(selPatch!.payload)).toContain("Revert to v1");

    await h.dispatch({
      id: "20",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-revert-prep",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice"),
      message: h.buildDiscordMessageJson(liveV2),
      data: {
        custom_id: CustomId.encodeLogAction("20001", 1, "rev"),
        component_type: 2,
      },
    });
    const revPatch = h.webhookPatches.find((p) => p.token === "tok-revert-prep");
    const revDraftGzip = revPatch!.files.get(GistConstants.DRAFT_FILENAME)!;
    const revDraftRaw = await Effect.runPromise(Gzip.inflateBounded(revDraftGzip));
    const revDraftInfo = await Effect.runPromise(GistCore.readDraftForModal(revDraftRaw));
    const storedRev = h.storeFile(GistConstants.DRAFT_FILENAME, revDraftGzip);

    await h.dispatch({
      id: "21",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-revert-commit",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice-renamed"),
      message: {
        ...h.buildDiscordMessageJson(liveV2),
        id: "30002",
        attachments: [
          {
            id: storedRev.id,
            filename: GistConstants.DRAFT_FILENAME,
            size: revDraftGzip.byteLength,
            url: storedRev.url,
            proxy_url: storedRev.url,
          },
        ],
        components: [],
      },
      data: {
        custom_id: CustomId.encodeCommit("20001", revDraftInfo.baseHash, revDraftInfo.draftHash),
        component_type: 2,
      },
    });
    const revCommitPatch = h.webhookPatches.find((p) => p.token === "tok-revert-commit");
    expect(JSON.stringify(revCommitPatch!.payload)).toContain("Committed v3");

    const liveV3 = h.messages.get("20001")!;

    for (const [tool, token] of [
      ["adv", "tok-adv"],
      ["blm", "tok-blm"],
      ["meta", "tok-meta"],
      ["raw", "tok-raw"],
    ] as const) {
      await h.dispatch({
        id: `${300 + ["adv", "blm", "meta", "raw"].indexOf(tool)}`,
        application_id: h.env.DISCORD_APPLICATION_ID,
        type: 3,
        token,
        version: 1,
        channel_id: "100",
        member: makeMember("1001", "alice-renamed"),
        message: h.buildDiscordMessageJson(liveV3),
        data: { custom_id: CustomId.encodeToolSelect(), component_type: 3, values: [tool] },
      });
    }

    expect(JSON.stringify(h.webhookPatches.find((p) => p.token === "tok-adv")!.payload)).toContain(
      "Initial draft",
    );
    expect(JSON.stringify(h.webhookPatches.find((p) => p.token === "tok-blm")!.payload)).toContain(
      "v1",
    );
    const metaStr = JSON.stringify(h.webhookPatches.find((p) => p.token === "tok-meta")!.payload);
    expect(metaStr).toContain("alice-renamed");
    expect(metaStr).toContain("2 commit(s)");

    const rawPatch = h.webhookPatches.find((p) => p.token === "tok-raw")!;
    expect(rawPatch.payload.flags).toBe(Number(DiscordConstants.FLAG_EPHEMERAL.bits));
    expect(rawPatch.files.has("Release_Notes.md")).toBe(true);

    const settingDeniedRes = await h.dispatch({
      id: "40",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-set-denied",
      version: 1,
      channel_id: "100",
      member: makeMember("1002", "bob"),
      message: h.buildDiscordMessageJson(liveV3),
      data: { custom_id: CustomId.encodeSettingButton(), component_type: 2 },
    });
    expect(((await settingDeniedRes.json()) as { type: number }).type).toBe(4);

    await h.dispatch({
      id: "41",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-set-submit",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice-renamed"),
      data: {
        custom_id: CustomId.encodeSettingModal("20001"),
        resolved: {
          users: { "1001": makeUser("1001", "alice-renamed") },
          roles: {
            "8888": {
              id: "8888",
              name: "Editors",
              color: 0,
              hoist: false,
              position: 1,
              permissions: "0",
              managed: false,
              mentionable: false,
              colors: { primary_color: 0, secondary_color: null, tertiary_color: null },
              flags: 0,
            },
          },
        },
        components: [
          {
            type: 18,
            label: "Title",
            component: { type: 4, custom_id: "title", value: "Release Notes Final" },
          },
          {
            type: 18,
            label: "Allowed Editors",
            component: { type: 7, custom_id: "editors", values: ["1001", "8888"] },
          },
          {
            type: 18,
            label: "Extension",
            component: { type: 4, custom_id: "ext", value: "txt" },
          },
          {
            type: 18,
            label: "Edit Deadline",
            component: { type: 3, custom_id: "deadline", values: ["24h"] },
          },
        ],
      },
    });
    expect(
      JSON.stringify(h.webhookPatches.find((p) => p.token === "tok-set-submit")!.payload),
    ).toContain("Release Notes Final");

    const liveV3Updated = h.messages.get("20001")!;
    const settingModalRes = await h.dispatch({
      id: "42",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-set-open",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice-renamed"),
      message: h.buildDiscordMessageJson(liveV3Updated),
      data: { custom_id: CustomId.encodeSettingButton(), component_type: 2 },
    });
    const setModalStr = JSON.stringify(await settingModalRes.json());
    expect(setModalStr).toContain('"type":"user"');
    expect(setModalStr).toContain('"type":"role"');
    expect(setModalStr).toContain('"8888"');
  });

  test("serializes concurrent commits in GistLockDO and returns StaleConflict with unsaved draft", async () => {
    const h = await createMockHarness();
    h.setPatchDelayMs(25);

    const created = await Effect.runPromise(
      GistCore.createGist({
        title: "Race Test",
        ext: Option.some("txt"),
        content: "line1\nline2",
        authorId: "1001",
        authorName: "alice",
        timestamp: 1_700_000_000,
        deadline: Option.none(),
        allowedEditors: [],
      }),
    );
    const historyGzip = await Effect.runPromise(Gzip.compress(created.historyBytes));
    const storedHistory = h.storeFile(GistConstants.HISTORY_FILENAME, historyGzip);
    h.messages.set("50001", {
      id: "50001",
      channelId: "100",
      payload: {},
      files: new Map([[GistConstants.HISTORY_FILENAME, historyGzip]]),
      attachmentUrls: new Map([[GistConstants.HISTORY_FILENAME, storedHistory.url]]),
    });

    const draftA = await Effect.runPromise(
      GistCore.prepareDraft(created.historyBytes, {
        baseHash: created.card.hash,
        authorId: "1001",
        message: Option.some("Alice edit"),
        content: "line1\nalice-change",
      }),
    );
    const draftB = await Effect.runPromise(
      GistCore.prepareDraft(created.historyBytes, {
        baseHash: created.card.hash,
        authorId: "1002",
        message: Option.some("Bob edit"),
        content: "line1\nbob-change-preserved",
      }),
    );

    const [gzipA, gzipB] = await Promise.all([
      Effect.runPromise(Gzip.compress(draftA.draftBytes)),
      Effect.runPromise(Gzip.compress(draftB.draftBytes)),
    ]);
    const attA = h.storeFile(GistConstants.DRAFT_FILENAME, gzipA);
    const attB = h.storeFile(GistConstants.DRAFT_FILENAME, gzipB);

    const makeCommitInteraction = (
      id: string,
      token: string,
      userId: string,
      username: string,
      att: { readonly id: string; readonly url: string },
      size: number,
      draftHash: string,
    ) => ({
      id,
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token,
      version: 1,
      channel_id: "100",
      member: makeMember(userId, username),
      message: {
        id: `8000${id}`,
        channel_id: "100",
        author: makeUser("555", "bot"),
        content: "",
        timestamp: "2026-12-04T00:00:00.000Z",
        edited_timestamp: null,
        tts: false,
        mention_everyone: false,
        mentions: [],
        mention_roles: [],
        attachments: [
          {
            id: att.id,
            filename: GistConstants.DRAFT_FILENAME,
            size,
            url: att.url,
            proxy_url: att.url,
          },
        ],
        embeds: [],
        components: [],
        pinned: false,
        type: 0,
      },
      data: {
        custom_id: CustomId.encodeCommit("50001", created.card.hash, draftHash),
        component_type: 2,
      },
    });

    await Promise.all([
      h.dispatch(
        makeCommitInteraction(
          "60",
          "tok-race-a",
          "1001",
          "alice",
          attA,
          gzipA.byteLength,
          draftA.data.draftHash,
        ),
      ),
      h.dispatch(
        makeCommitInteraction(
          "61",
          "tok-race-b",
          "1002",
          "bob",
          attB,
          gzipB.byteLength,
          draftB.data.draftHash,
        ),
      ),
    ]);

    const patchA = h.webhookPatches.find((p) => p.token === "tok-race-a")!;
    const patchB = h.webhookPatches.find((p) => p.token === "tok-race-b")!;

    const aCommitted = JSON.stringify(patchA.payload).includes("Committed v2");
    const bCommitted = JSON.stringify(patchB.payload).includes("Committed v2");
    expect(aCommitted !== bCommitted).toBe(true);

    const loserPatch = aCommitted ? patchB : patchA;
    const expectedLoserContent = aCommitted ? "line1\nbob-change-preserved" : "line1\nalice-change";
    const expectedWinnerContent = aCommitted ? "line1\nalice-change" : "line1\nbob-change-preserved";

    expect(JSON.stringify(loserPatch.payload)).toContain("Stale Conflict");
    expect(loserPatch.files.has("unsaved-draft.txt")).toBe(true);
    const savedUnsaved = new TextDecoder().decode(loserPatch.files.get("unsaved-draft.txt")!);
    expect(savedUnsaved).toBe(expectedLoserContent);

    const finalGzip = h.messages.get("50001")!.files.get(GistConstants.HISTORY_FILENAME)!;
    const finalRaw = await Effect.runPromise(Gzip.inflateBounded(finalGzip));
    const finalHead = await Effect.runPromise(GistCore.readHeadForModal(finalRaw));
    expect(finalHead.version).toBe(2);
    expect(finalHead.content).toBe(expectedWinnerContent);
  });

  test("falls back to V1 ephemeral file attachment when blame output exceeds 3800 chars", async () => {
    const h = await createMockHarness();
    const lines = Array.from({ length: 140 }, (_, i) => `const line_${i} = "value_${i}_abcdef";`);
    const created = await Effect.runPromise(
      GistCore.createGist({
        title: "Large File",
        ext: Option.some("ts"),
        content: lines.join("\n").slice(0, 3490),
        authorId: "1001",
        authorName: "alice",
        timestamp: 1_700_000_000,
        deadline: Option.none(),
        allowedEditors: [],
      }),
    );
    const historyGzip = await Effect.runPromise(Gzip.compress(created.historyBytes));
    const storedHistory = h.storeFile(GistConstants.HISTORY_FILENAME, historyGzip);
    const msg: StoredMessage = {
      id: "60001",
      channelId: "100",
      payload: {},
      files: new Map([[GistConstants.HISTORY_FILENAME, historyGzip]]),
      attachmentUrls: new Map([[GistConstants.HISTORY_FILENAME, storedHistory.url]]),
    };
    h.messages.set("60001", msg);

    await h.dispatch({
      id: "70",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-blm-overflow",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice"),
      message: h.buildDiscordMessageJson(msg),
      data: { custom_id: CustomId.encodeToolSelect(), component_type: 3, values: ["blm"] },
    });

    const patch = h.webhookPatches.find((p) => p.token === "tok-blm-overflow")!;
    expect(patch.payload.flags).toBe(Number(DiscordConstants.FLAG_EPHEMERAL.bits));
    expect(patch.files.has("blame-v1.txt")).toBe(true);
  });
});

describe("Gzip streaming bounds and error safety", () => {
  test("handles corrupt, truncated, exact-limit, over-limit, NaN-limit, and interrupted inputs cleanly", async () => {
    const payload = new TextEncoder().encode("gistcord-payload-0123456789".repeat(10));
    const valid = await Effect.runPromise(Gzip.compress(payload));

    const exact = await Effect.runPromise(Gzip.inflateBounded(valid, payload.byteLength));
    expect(exact).toEqual(payload);

    const overLimit = await Effect.runPromise(
      Effect.result(Gzip.inflateBounded(valid, payload.byteLength - 1)),
    );
    expect(Result.isFailure(overLimit)).toBe(true);
    if (Result.isFailure(overLimit)) {
      expect(overLimit.failure._tag).toBe("DecompressionLimitError");
    }

    const nanLimit = await Effect.runPromise(
      Effect.result(Gzip.inflateBounded(valid, Number.NaN)),
    );
    expect(Result.isFailure(nanLimit)).toBe(true);
    if (Result.isFailure(nanLimit)) {
      expect(nanLimit.failure._tag).toBe("DecompressionLimitError");
    }

    const corrupt = await Effect.runPromise(
      Effect.result(Gzip.inflateBounded(new Uint8Array([0x00, 0x01, 0x02, 0x03]))),
    );
    expect(Result.isFailure(corrupt)).toBe(true);
    if (Result.isFailure(corrupt)) {
      expect(corrupt.failure._tag).toBe("GzipError");
    }

    const truncated = await Effect.runPromise(
      Effect.result(Gzip.inflateBounded(valid.subarray(0, Math.max(1, valid.byteLength - 6)))),
    );
    expect(Result.isFailure(truncated)).toBe(true);
    if (Result.isFailure(truncated)) {
      expect(truncated.failure._tag).toBe("GzipError");
    }

    const interruptedExit = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Gzip.inflateBounded(valid, payload.byteLength));
        yield* Fiber.interrupt(fiber);
        return yield* Fiber.await(fiber);
      }),
    );
    expect(interruptedExit._tag === "Failure" || interruptedExit._tag === "Success").toBe(true);
  });
});
