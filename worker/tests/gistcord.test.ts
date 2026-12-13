import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { decodeCustomId, WorkerHandler } from "conducord";
import { Cause, Context, Effect, Exit, Fiber, Option, Predicate, Result, Schema } from "effect";
import { fastInteractionCodec } from "effecord/interactions/fast";
import { Permission } from "effecord/model/permission";
import type { WorkerEnv } from "@/env";
import { YaubEnv } from "@/services";
import { yaubApp } from "@/index";
import { DiscordConstants } from "@/shared/constants";
import { Gzip } from "@/shared/gzip";
import { GistConstants } from "@/features/gist/constants";
import { ActionLinks } from "@/conducord.actions.gen";
import { CommitHash, DraftHash, PositiveVersion } from "@/features/gist/domain";
import { GistLockDO } from "@/features/gist/lock";
import { GistCore } from "@/features/gist/wasm";

const wasmPath = resolve(import.meta.dir, "../src/features/gist/pkg/gistcord_core_bg.wasm");
const wasmBytes = readFileSync(wasmPath);

GistCore.initWithModule(new WebAssembly.Module(wasmBytes));

const decodeCommitHash = Schema.decodeSync(CommitHash);
const decodeDraftHash = Schema.decodeSync(DraftHash);
const decodePositiveVersion = Schema.decodeSync(PositiveVersion);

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

const MockAllowedMentionsSchema = Schema.Struct({
  parse: Schema.Array(Schema.String),
});

const MockWebhookPayloadSchema = Schema.Struct({
  embeds: Schema.optional(Schema.Array(Schema.Unknown)),
  components: Schema.optional(Schema.Array(Schema.Unknown)),
  flags: Schema.optional(Schema.Finite),
  attachments: Schema.optional(Schema.Array(Schema.Unknown)),
  allowed_mentions: Schema.optional(MockAllowedMentionsSchema),
  data: Schema.optional(
    Schema.Struct({
      flags: Schema.optional(Schema.Finite),
      components: Schema.optional(Schema.Array(Schema.Unknown)),
      allowed_mentions: Schema.optional(MockAllowedMentionsSchema),
    }),
  ),
});

type MockWebhookPayload = typeof MockWebhookPayloadSchema.Type;

const decodeMockPayloadJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(MockWebhookPayloadSchema),
);

const MockInteractionResponseSchema = Schema.Struct({
  type: Schema.Finite,
  data: Schema.optional(
    Schema.Struct({
      flags: Schema.optional(Schema.Finite),
      custom_id: Schema.optional(Schema.String),
      components: Schema.optional(Schema.Array(Schema.Unknown)),
    }),
  ),
});

const decodeInteractionResponse = Schema.decodeUnknownSync(MockInteractionResponseSchema);
const isFile = Schema.is(Schema.instanceOf(File));

const requireDefined = <T>(value: T | undefined, label: string): T => {
  if (value === undefined) {
    throw new Error(`Expected ${label}`);
  }

  return value;
};

interface MockInteractionPayload {
  readonly id?: string;
  readonly application_id?: string;
  readonly type: number;
  readonly token?: string;
  readonly version?: number;
  readonly channel_id?: string;
  readonly guild_id?: string;
  readonly context?: number;
  readonly authorizing_integration_owners?: Readonly<Record<string, string>>;
  readonly app_permissions?: string;
  readonly member?: ReturnType<typeof makeMember>;
  readonly message?: Partial<MockDiscordMessage>;
  readonly data?: {
    readonly id?: string;
    readonly name?: string;
    readonly type?: number;
    readonly custom_id?: string;
    readonly component_type?: number;
    readonly values?: ReadonlyArray<string>;
    readonly options?: ReadonlyArray<{
      readonly name: string;
      readonly type: number;
      readonly options?: ReadonlyArray<{
        readonly name: string;
        readonly type: number;
        readonly value?: string;
      }>;
    }>;
    readonly components?: ReadonlyArray<{
      readonly type: number;
      readonly label?: string;
      readonly component?: {
        readonly type: number;
        readonly custom_id: string;
        readonly value?: string;
        readonly values?: ReadonlyArray<string>;
      };
    }>;
    readonly resolved?: {
      readonly users?: Record<string, ReturnType<typeof makeUser>>;
      readonly roles?: Record<
        string,
        {
          readonly id: string;
          readonly name: string;
          readonly color: number;
          readonly hoist: boolean;
          readonly position: number;
          readonly permissions: string;
          readonly managed: boolean;
          readonly mentionable: boolean;
          readonly colors: {
            readonly primary_color: number;
            readonly secondary_color: null;
            readonly tertiary_color: null;
          };
          readonly flags: number;
        }
      >;
    };
  };
}

interface MockAttachment {
  readonly id: string;
  readonly filename: string;
  readonly size: number;
  readonly url: string;
  readonly proxy_url: string;
}

interface MockDiscordMessage {
  readonly id: string;
  readonly channel_id: string;
  readonly author: {
    readonly id: string;
    readonly username: string;
    readonly discriminator: string;
    readonly global_name: null;
    readonly avatar: null;
    readonly bot?: boolean;
  };
  readonly content: string;
  readonly timestamp: string;
  readonly edited_timestamp: null;
  readonly tts: boolean;
  readonly mention_everyone: boolean;
  readonly mentions: ReadonlyArray<never>;
  readonly mention_roles: ReadonlyArray<never>;
  readonly attachments: ReadonlyArray<MockAttachment>;
  readonly embeds: ReadonlyArray<unknown>;
  readonly components: ReadonlyArray<unknown>;
  readonly pinned: boolean;
  readonly type: number;
  readonly flags: number;
}

const signInteractionRequest = async (
  privateKey: CryptoKey,
  payload: MockInteractionPayload,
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
  payload: MockWebhookPayload;
  files: Map<string, Uint8Array>;
  attachmentUrls: Map<string, string>;
}

const createMockHarness = async () => {
  const keys = await generateEd25519Keypair();
  const messages = new Map<string, StoredMessage>();
  const cdnFiles = new Map<string, Uint8Array>();

  const webhookPatches: Array<{
    readonly token: string;
    readonly payload: MockWebhookPayload;
    readonly files: Map<string, Uint8Array>;
  }> = [];

  let nextAttId = 900_000_001;

  const storeFile = (filename: string, bytes: Uint8Array) => {
    const id = String(nextAttId++);
    const url = `https://cdn.discordapp.com/attachments/100/${id}/${filename}`;
    cdnFiles.set(url, bytes);

    return { id, url };
  };

  const buildDiscordMessageJson = (msg: StoredMessage): MockDiscordMessage => {
    const attachments: Array<MockAttachment> = [];

    for (const [filename, url] of msg.attachmentUrls.entries()) {
      const idMatch = /\/attachments\/\d+\/(\d+)\//u.exec(url);

      const id = Option.fromNullishOr(idMatch).pipe(
        Option.flatMap((m) => Option.fromNullishOr(m[1])),
        Option.getOrElse(() => "1"),
      );

      const bytes = Option.getOrElse(
        Option.fromUndefinedOr(cdnFiles.get(url)),
        () => new Uint8Array(),
      );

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
      embeds: msg.payload.embeds ?? [],
      components: msg.payload.components ?? [],
      pinned: false,
      type: 0,
      flags: msg.payload.flags ?? 0,
    };
  };

  const parseFormOrJson = async (
    init?: RequestInit,
  ): Promise<{ readonly payload: MockWebhookPayload; readonly files: Map<string, Uint8Array> }> => {
    const files = new Map<string, Uint8Array>();
    const body = init?.body;

    if (body instanceof FormData) {
      const rawJsonEntry = body.get("payload_json");
      const rawJson = Predicate.isString(rawJsonEntry) ? rawJsonEntry : "{}";

      for (const [key, val] of body.entries()) {
        if (key.startsWith("files[") && isFile(val)) {
          const name = val.name.length > 0 ? val.name : key;
          files.set(name, new Uint8Array(await val.arrayBuffer()));
        }
      }

      return { payload: decodeMockPayloadJson(rawJson), files };
    }

    if (Predicate.isString(body)) {
      return { payload: decodeMockPayloadJson(body), files };
    }

    if (body instanceof Uint8Array) {
      return { payload: decodeMockPayloadJson(new TextDecoder().decode(body)), files };
    }

    return { payload: {}, files };
  };

  let patchDelayMs = 0;

  const mockFetchImpl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = Predicate.isString(input)
      ? input
      : input instanceof URL
        ? input.toString()
        : input.url;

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
          await new Promise((r) => {
            setTimeout(r, patchDelayMs);
          });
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

      return new Response(
        JSON.stringify(
          buildDiscordMessageJson({
            id: "777",
            channelId: "200",
            payload: parsed.payload,
            files: parsed.files,
            attachmentUrls: new Map(),
          }),
        ),
        {
          status: 200,
          headers: { "content-type": "application/json" },
        },
      );
    }

    return new Response(`Unhandled mock URL: ${method} ${url}`, { status: 404 });
  };

  const mockFetch: typeof fetch = Object.assign(mockFetchImpl, {
    preconnect: fetch.preconnect,
  });

  const doInstances = new Map<string, GistLockDO>();

  const env: WorkerEnv = {
    DISCORD_APPLICATION_ID: "111111111111111111",
    DISCORD_PUBLIC_KEY: keys.publicKeyHex,
    DISCORD_BOT_TOKEN: "mock-bot-token",
    ANCHOR_TOKEN_SECRET: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
    DISCORD_API_BASE: "https://discord.mock/api/v10",
    GIST_LOCK: {
      idFromName: (name: string) => ({ toString: () => name }),
      get: (id) => {
        const key = id.toString();
        const existing = doInstances.get(key);
        const activeInstance = existing ?? new GistLockDO(undefined, env, mockFetch);

        if (!existing) {
          doInstances.set(key, activeInstance);
        }

        return {
          fetch: (input: RequestInfo | URL, init?: RequestInit) =>
            activeInstance.fetch(new Request(input, init)),
        };
      },
    },
  };

  const worker = WorkerHandler.make(yaubApp, {
    publicKey: (e: WorkerEnv) => e.DISCORD_PUBLIC_KEY,
    codec: fastInteractionCodec,
    requestContext: (_r: Request, e: WorkerEnv) =>
      Context.make(YaubEnv, { env: e, fetcher: mockFetch }),
  });

  const dispatch = async (payload: MockInteractionPayload) => {
    const enriched: MockInteractionPayload =
      payload.member !== undefined &&
      payload.context === undefined &&
      payload.authorizing_integration_owners === undefined
        ? {
            ...payload,
            context: 0,
            authorizing_integration_owners: { "0": "999999999999999999" },
            app_permissions: payload.app_permissions ?? BOT_FULL_PERMS,
          }
        : payload;

    const req = await signInteractionRequest(keys.privateKey, enriched);
    const pending: Array<Promise<unknown>> = [];

    const res = await worker.fetch(req, env, {
      waitUntil: (p) => {
        pending.push(p);
      },
    });

    await Promise.all(pending);

    return res;
  };

  const registerPublicMessageFromMultipart = async (
    messageId: string,
    channelId: string,
    res: Response,
  ) => {
    const form = await res.formData();
    const payloadEntry = form.get("payload_json");
    const payload = decodeMockPayloadJson(Predicate.isString(payloadEntry) ? payloadEntry : "{}");
    const files = new Map<string, Uint8Array>();
    const attachmentUrls = new Map<string, string>();

    for (const [k, v] of form.entries()) {
      if (k.startsWith("files[") && isFile(v)) {
        const name = v.name.length > 0 ? v.name : GistConstants.HISTORY_FILENAME;
        const bytes = new Uint8Array(await v.arrayBuffer());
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

    const bareWorker = WorkerHandler.make(yaubApp, {
      publicKey: (e: WorkerEnv) => e.DISCORD_PUBLIC_KEY,
      codec: fastInteractionCodec,
      requestContext: (_r: Request, e: WorkerEnv) => Context.make(YaubEnv, { env: e }),
    });

    const getRes = await bareWorker.fetch(
      new Request("https://worker.test/", { method: "GET" }),
      h.env,
    );

    expect(getRes.status).toBe(405);

    const badSigRes = await bareWorker.fetch(
      new Request("https://worker.test/", {
        method: "POST",
        headers: {
          [DiscordConstants.SIGNATURE_HEADER]: "00".repeat(64),
          [DiscordConstants.TIMESTAMP_HEADER]: "1700000000",
        },
        body: JSON.stringify({ type: 1 }),
      }),
      h.env,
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

    expect(unknownCmdRes.status).toBe(500);

    const unknownPrefixRes = await h.dispatch({
      id: "3",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-prefix",
      version: 1,
      channel_id: "100",
      message: h.buildDiscordMessageJson({
        id: "99",
        channelId: "100",
        payload: {},
        files: new Map(),
        attachmentUrls: new Map(),
      }),
      data: { custom_id: "poll:vote:1", component_type: 2 },
    });

    expect(unknownPrefixRes.status).toBe(500);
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
      context: 0,
      authorizing_integration_owners: { "1": "1001" },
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
    const deniedJson = decodeInteractionResponse(await deniedRes.json());
    expect(deniedJson.type).toBe(4);
    expect((deniedJson.data?.flags ?? 0) & Number(DiscordConstants.FLAG_EPHEMERAL_V2.bits)).toBe(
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
    const initMsg = await h.registerPublicMessageFromMultipart("19999", "100", modalRes);
    expect(initMsg.files.has(GistConstants.INIT_FILENAME)).toBe(true);
    expect(
      (initMsg.payload.data?.flags ?? 0) & Number(DiscordConstants.FLAG_EPHEMERAL_V2.bits),
    ).toBe(Number(DiscordConstants.FLAG_EPHEMERAL_V2.bits));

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
        custom_id: ActionLinks.gist.newModal(),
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
    expect(originMsg.payload.data?.allowed_mentions).toEqual({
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
      data: { custom_id: ActionLinks.gist.updateButton(), component_type: 2 },
    });

    expect(updateBtnRes.status).toBe(200);

    const updModalJson = decodeInteractionResponse(await updateBtnRes.json());

    expect(updModalJson.type).toBe(9);
    const updCustomId = requireDefined(updModalJson.data?.custom_id, "UpdateModal custom_id");
    const updParsed = Effect.runSync(decodeCustomId(updCustomId));
    const v1Hash = requireDefined(updParsed.params[1], "UpdateModal baseHash");
    expect(updCustomId).toBe(ActionLinks.gist.updateModal(originMsg.id, decodeCommitHash(v1Hash)));

    const previewRes = await h.dispatch({
      id: "14",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-upd-submit",
      version: 1,
      channel_id: "100",
      member: makeMember("1002", "bob"),
      data: {
        custom_id: updCustomId,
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

    const draftPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-upd-submit"),
      "tok-upd-submit patch",
    );

    const draftBytesGzip = requireDefined(
      draftPatch.files.get(GistConstants.DRAFT_FILENAME),
      "draft attachment",
    );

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
        custom_id: ActionLinks.gist.editAgainButton(
          "20001",
          decodeCommitHash(v1Hash),
          decodeDraftHash(draftInfo.draftHash),
        ),
        component_type: 2,
      },
    });

    expect(editAgainRes.status).toBe(200);
    expect(decodeInteractionResponse(await editAgainRes.json()).type).toBe(9);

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
        custom_id: ActionLinks.gist.diffButton(
          "20001",
          decodeCommitHash(v1Hash),
          decodeDraftHash(draftInfo.draftHash),
        ),
        component_type: 2,
      },
    });

    const diffPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-diff"),
      "tok-diff patch",
    );

    expect(JSON.stringify(diffPatch.payload)).toContain("Updated by bob");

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
        custom_id: ActionLinks.gist.commitButton(
          "20001",
          decodeCommitHash(v1Hash),
          decodeDraftHash(draftInfo.draftHash),
        ),
        component_type: 2,
      },
    });

    const commitPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-commit-v2"),
      "tok-commit-v2 patch",
    );

    expect(JSON.stringify(commitPatch.payload)).toContain("Committed v2");

    const liveV2 = requireDefined(h.messages.get("20001"), "message 20001 v2");
    expect(liveV2.payload.attachments).toEqual([
      { id: 0, filename: GistConstants.HISTORY_FILENAME },
    ]);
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
      data: { custom_id: ActionLinks.gist.logOpen(0), component_type: 2 },
    });

    const logPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-log"),
      "tok-log patch",
    );

    expect(JSON.stringify(logPatch.payload)).toContain("Bob's update");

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
        custom_id: ActionLinks.gist.logSelect(),
        component_type: 3,
        values: ["20001:1"],
      },
    });

    const selPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-logsel"),
      "tok-logsel patch",
    );

    expect(JSON.stringify(selPatch.payload)).toContain("Revert to v1");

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
        custom_id: ActionLinks.gist.logAction("20001", decodePositiveVersion(1), "rev"),
        component_type: 2,
      },
    });

    const revPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-revert-prep"),
      "tok-revert-prep patch",
    );

    const revDraftGzip = requireDefined(
      revPatch.files.get(GistConstants.DRAFT_FILENAME),
      "revert draft attachment",
    );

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
        custom_id: ActionLinks.gist.commitButton(
          "20001",
          decodeCommitHash(revDraftInfo.baseHash),
          decodeDraftHash(revDraftInfo.draftHash),
        ),
        component_type: 2,
      },
    });

    const revCommitPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-revert-commit"),
      "tok-revert-commit patch",
    );

    expect(JSON.stringify(revCommitPatch.payload)).toContain("Committed v3");

    const liveV3 = requireDefined(h.messages.get("20001"), "message 20001 v3");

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
        data: { custom_id: ActionLinks.gist.toolSelect(), component_type: 3, values: [tool] },
      });
    }

    const advPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-adv"),
      "tok-adv patch",
    );

    expect(JSON.stringify(advPatch.payload)).toContain("Initial draft");

    const blmPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-blm"),
      "tok-blm patch",
    );

    expect(JSON.stringify(blmPatch.payload)).toContain("v1");

    const metaPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-meta"),
      "tok-meta patch",
    );

    const metaStr = JSON.stringify(metaPatch.payload);
    expect(metaStr).toContain("alice-renamed");
    expect(metaStr).toContain("2 commit(s)");

    const rawPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-raw"),
      "tok-raw patch",
    );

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
      data: { custom_id: ActionLinks.gist.settingButton(), component_type: 2 },
    });

    expect(decodeInteractionResponse(await settingDeniedRes.json()).type).toBe(4);

    await h.dispatch({
      id: "41",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-set-submit",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice-renamed"),
      data: {
        custom_id: ActionLinks.gist.settingModal("20001"),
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

    const setSubmitPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-set-submit"),
      "tok-set-submit patch",
    );

    expect(JSON.stringify(setSubmitPatch.payload)).toContain("Release Notes Final");

    const liveV3Updated = requireDefined(h.messages.get("20001"), "message 20001 updated");

    const settingModalRes = await h.dispatch({
      id: "42",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-set-open",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice-renamed"),
      message: h.buildDiscordMessageJson(liveV3Updated),
      data: { custom_id: ActionLinks.gist.settingButton(), component_type: 2 },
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
        custom_id: ActionLinks.gist.commitButton(
          "50001",
          decodeCommitHash(created.card.hash),
          decodeDraftHash(draftHash),
        ),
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

    const patchA = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-race-a"),
      "tok-race-a patch",
    );

    const patchB = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-race-b"),
      "tok-race-b patch",
    );

    const aCommitted = JSON.stringify(patchA.payload).includes("Committed v2");
    const bCommitted = JSON.stringify(patchB.payload).includes("Committed v2");
    expect(aCommitted !== bCommitted).toBe(true);

    const loserPatch = aCommitted ? patchB : patchA;
    const expectedLoserContent = aCommitted ? "line1\nbob-change-preserved" : "line1\nalice-change";

    const expectedWinnerContent = aCommitted
      ? "line1\nalice-change"
      : "line1\nbob-change-preserved";

    expect(JSON.stringify(loserPatch.payload)).toContain("Stale Conflict");
    expect(loserPatch.files.has("unsaved-draft.txt")).toBe(true);

    const savedUnsaved = new TextDecoder().decode(
      requireDefined(loserPatch.files.get("unsaved-draft.txt"), "unsaved-draft.txt"),
    );

    expect(savedUnsaved).toBe(expectedLoserContent);

    const finalGzip = requireDefined(
      requireDefined(h.messages.get("50001"), "message 50001").files.get(
        GistConstants.HISTORY_FILENAME,
      ),
      "final history attachment",
    );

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
      data: { custom_id: ActionLinks.gist.toolSelect(), component_type: 3, values: ["blm"] },
    });

    const patch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-blm-overflow"),
      "tok-blm-overflow patch",
    );

    expect(patch.payload.flags).toBe(Number(DiscordConstants.FLAG_EPHEMERAL.bits));
    expect(patch.files.has("blame-v1.txt")).toBe(true);
  });

  test("supports Flow A git-init staging, Gist Policy (Editable + immutable Spoiler/Reveal), Repost, /gist fork (full & shallow), and ephemeral /gist help", async () => {
    const h = await createMockHarness();

    const helpRes = await h.dispatch({
      id: "5001",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 2,
      token: "tok-help",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice"),
      data: {
        id: "50",
        name: "gist",
        type: 1,
        options: [{ name: "help", type: 1 }],
      },
    });

    expect(helpRes.status).toBe(200);
    const helpJson = decodeInteractionResponse(await helpRes.json());
    expect(helpJson.type).toBe(4);
    expect((helpJson.data?.flags ?? 0) & Number(DiscordConstants.FLAG_EPHEMERAL_V2.bits)).toBe(
      Number(DiscordConstants.FLAG_EPHEMERAL_V2.bits),
    );
    const helpStr = JSON.stringify(helpJson);
    expect(helpStr).toContain("Zero-Storage Guarantee");
    expect(helpStr).toContain("history.gistcord");

    const initRes = await h.dispatch({
      id: "5002",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 2,
      token: "tok-init",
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

    const initMsg = await h.registerPublicMessageFromMultipart("30001", "100", initRes);
    expect(initMsg.files.has(GistConstants.INIT_FILENAME)).toBe(true);
    expect(JSON.stringify(initMsg.payload)).toContain("empty — no commits yet");

    const initSetBtnRes = await h.dispatch({
      id: "5003",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-init-set-btn",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice"),
      message: h.buildDiscordMessageJson(initMsg),
      data: { custom_id: ActionLinks.gist.initSettingButton(), component_type: 2 },
    });

    const initSetModal = decodeInteractionResponse(await initSetBtnRes.json());
    expect(initSetModal.type).toBe(9);
    const initSetModalStr = JSON.stringify(initSetModal);
    expect(initSetModalStr).toContain('"type":22');
    expect(initSetModalStr).toContain('"value":"editable"');
    expect(initSetModalStr).toContain('"value":"spoiler"');

    await h.dispatch({
      id: "5004",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-init-set-sub",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice"),
      message: h.buildDiscordMessageJson(initMsg),
      data: {
        custom_id: ActionLinks.gist.initSettingModal(),
        components: [
          {
            type: 18,
            label: "Title",
            component: { type: 4, custom_id: "title", value: "Secret Plan" },
          },
          {
            type: 18,
            label: "Extension",
            component: { type: 4, custom_id: "ext", value: "md" },
          },
          {
            type: 18,
            label: "Gist Policy",
            component: { type: 22, custom_id: "policy", values: ["editable", "spoiler"] },
          },
        ],
      },
    });

    const initSetPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-init-set-sub"),
      "tok-init-set-sub patch",
    );

    const updatedInitBytes = requireDefined(
      initSetPatch.files.get(GistConstants.INIT_FILENAME),
      "updated init.gistcord",
    );

    const storedInit1 = h.storeFile(GistConstants.INIT_FILENAME, updatedInitBytes);
    initMsg.files.set(GistConstants.INIT_FILENAME, updatedInitBytes);
    initMsg.attachmentUrls.set(GistConstants.INIT_FILENAME, storedInit1.url);

    const initEditBtnRes = await h.dispatch({
      id: "5005",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-init-edit-btn",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice"),
      message: h.buildDiscordMessageJson(initMsg),
      data: { custom_id: ActionLinks.gist.initEditButton(), component_type: 2 },
    });

    const initEditModal = decodeInteractionResponse(await initEditBtnRes.json());
    expect(initEditModal.type).toBe(9);
    expect(initEditModal.data?.custom_id).toBe(ActionLinks.gist.initEditModal());

    await h.dispatch({
      id: "5006",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-init-edit-sub",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice"),
      message: h.buildDiscordMessageJson(initMsg),
      data: {
        custom_id: ActionLinks.gist.initEditModal(),
        components: [
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "Top secret line 1\\nLine 2" },
          },
          {
            type: 18,
            label: "Commit Message",
            component: { type: 4, custom_id: "message", value: "init secret" },
          },
        ],
      },
    });

    const initEditPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-init-edit-sub"),
      "tok-init-edit-sub patch",
    );

    const editedInitBytes = requireDefined(
      initEditPatch.files.get(GistConstants.INIT_FILENAME),
      "edited init.gistcord",
    );

    const storedInit2 = h.storeFile(GistConstants.INIT_FILENAME, editedInitBytes);
    initMsg.files.set(GistConstants.INIT_FILENAME, editedInitBytes);
    initMsg.attachmentUrls.set(GistConstants.INIT_FILENAME, storedInit2.url);

    await h.dispatch({
      id: "5007",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-init-diff",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice"),
      message: h.buildDiscordMessageJson(initMsg),
      data: { custom_id: ActionLinks.gist.initDiffButton(), component_type: 2 },
    });

    const diffPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-init-diff"),
      "tok-init-diff patch",
    );

    expect(JSON.stringify(diffPatch.payload)).toContain("+Top secret line 1");

    const initCommitRes = await h.dispatch({
      id: "5008",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-init-commit",
      version: 1,
      channel_id: "100",
      app_permissions: BOT_FULL_PERMS,
      member: makeMember("1001", "alice"),
      message: h.buildDiscordMessageJson(initMsg),
      data: { custom_id: ActionLinks.gist.initCommitButton(), component_type: 2 },
    });

    const publicMsg = await h.registerPublicMessageFromMultipart("30002", "100", initCommitRes);
    expect(publicMsg.files.has(GistConstants.HISTORY_FILENAME)).toBe(true);
    const publicStr = JSON.stringify(publicMsg.payload);
    expect(publicStr).not.toContain("Top secret line 1");
    expect(publicStr).toContain(ActionLinks.gist.revealButton());
    expect(publicStr).toContain(ActionLinks.gist.repostButton());

    await h.dispatch({
      id: "5009",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-reveal",
      version: 1,
      channel_id: "100",
      member: makeMember("1002", "bob"),
      message: h.buildDiscordMessageJson(publicMsg),
      data: { custom_id: ActionLinks.gist.revealButton(), component_type: 2 },
    });

    const revealPatch = requireDefined(
      h.webhookPatches.find((p) => p.token === "tok-reveal"),
      "tok-reveal patch",
    );

    expect(JSON.stringify(revealPatch.payload)).toContain("Top secret line 1");

    const postSetBtnRes = await h.dispatch({
      id: "5010",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-post-set-btn",
      version: 1,
      channel_id: "100",
      member: makeMember("1001", "alice"),
      message: h.buildDiscordMessageJson(publicMsg),
      data: { custom_id: ActionLinks.gist.settingButton(), component_type: 2 },
    });

    const postSetModal = decodeInteractionResponse(await postSetBtnRes.json());
    const postSetModalStr = JSON.stringify(postSetModal);
    expect(postSetModalStr).toContain('"value":"editable"');
    expect(postSetModalStr).not.toContain('"value":"spoiler"');

    const repostRes = await h.dispatch({
      id: "5011",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-repost",
      version: 1,
      channel_id: "100",
      app_permissions: BOT_FULL_PERMS,
      member: makeMember("1001", "alice"),
      message: h.buildDiscordMessageJson(publicMsg),
      data: { custom_id: ActionLinks.gist.repostButton(), component_type: 2 },
    });

    const repostMsg = await h.registerPublicMessageFromMultipart("30003", "100", repostRes);
    expect(repostMsg.files.has(GistConstants.HISTORY_FILENAME)).toBe(true);
    expect(JSON.stringify(repostMsg.payload)).toContain(ActionLinks.gist.revealButton());

    const forkFullRes = await h.dispatch({
      id: "5012",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 2,
      token: "tok-fork-full",
      version: 1,
      channel_id: "100",
      app_permissions: BOT_FULL_PERMS,
      member: makeMember("1002", "bob"),
      data: {
        id: "50",
        name: "gist",
        type: 1,
        options: [
          {
            name: "fork",
            type: 1,
            options: [
              {
                name: "message_url",
                type: 3,
                value: "https://discord.com/channels/999/100/30002",
              },
              { name: "depth", type: 3, value: "full" },
            ],
          },
        ],
      },
    });

    const forkFullMsg = await h.registerPublicMessageFromMultipart("30004", "100", forkFullRes);
    expect(forkFullMsg.files.has(GistConstants.HISTORY_FILENAME)).toBe(true);
    expect(JSON.stringify(forkFullMsg.payload)).toContain(ActionLinks.gist.revealButton());

    const forkShallowRes = await h.dispatch({
      id: "5013",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-fork-shallow",
      version: 1,
      channel_id: "100",
      app_permissions: BOT_FULL_PERMS,
      member: makeMember("1002", "bob"),
      message: h.buildDiscordMessageJson(publicMsg),
      data: {
        custom_id: ActionLinks.gist.toolSelect(),
        component_type: 3,
        values: ["fork_shallow"],
      },
    });

    const forkShallowMsg = await h.registerPublicMessageFromMultipart(
      "30005",
      "100",
      forkShallowRes,
    );

    expect(forkShallowMsg.files.has(GistConstants.HISTORY_FILENAME)).toBe(true);
    expect(JSON.stringify(forkShallowMsg.payload)).toContain(ActionLinks.gist.revealButton());

    const forkAtV1Res = await h.dispatch({
      id: "5014",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-fork-at-v1",
      version: 1,
      channel_id: "100",
      app_permissions: BOT_FULL_PERMS,
      member: makeMember("1002", "bob"),
      message: h.buildDiscordMessageJson(publicMsg),
      data: {
        custom_id: ActionLinks.gist.logAction("30002", decodePositiveVersion(1), "frk"),
        component_type: 2,
      },
    });

    const forkAtV1Msg = await h.registerPublicMessageFromMultipart("30006", "100", forkAtV1Res);
    expect(forkAtV1Msg.files.has(GistConstants.HISTORY_FILENAME)).toBe(true);
    expect(JSON.stringify(forkAtV1Msg.payload)).toContain(ActionLinks.gist.revealButton());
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

    const nanLimit = await Effect.runPromise(Effect.result(Gzip.inflateBounded(valid, Number.NaN)));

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

    expect(Exit.isSuccess(interruptedExit) || Cause.hasInterruptsOnly(interruptedExit.cause)).toBe(
      true,
    );
  });
});
