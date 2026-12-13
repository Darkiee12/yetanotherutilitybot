import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { WorkerHandler } from "conducord";
import { Context, Effect, Option, Predicate, Schema } from "effect";
import { fastInteractionCodec } from "effecord/interactions/fast";
import { ApplicationIntegrationType } from "effecord/model/application";
import { Interaction, InteractionContextType } from "effecord/model/interaction";
import { GistConstants } from "@/features/gist/constants";
import { ActionLinks } from "@/conducord.actions.gen";
import { CommitHash, DraftHash, PositiveVersion } from "@/features/gist/domain";
import { GistLockDO } from "@/features/gist/lock";
import { GistSurface } from "@/features/gist/surface";
import { GistTransport } from "@/features/gist/transport";
import { GistCore } from "@/features/gist/wasm";
import type { WorkerEnv } from "@/env";
import { YaubEnv } from "@/services";
import { yaubApp } from "@/index";
import { AnchorToken } from "@/shared/anchor";
import { DiscordConstants } from "@/shared/constants";
import { Gzip } from "@/shared/gzip";

const wasmBytes = readFileSync(
  resolve(import.meta.dir, "../src/features/gist/pkg/gistcord_core_bg.wasm"),
);

GistCore.initWithModule(new WebAssembly.Module(wasmBytes));

const decodeCommitHash = Schema.decodeSync(CommitHash);
const decodeDraftHash = Schema.decodeSync(DraftHash);
const decodePositiveVersion = Schema.decodeSync(PositiveVersion);

const TEST_HEX_SECRET = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const TEST_BASE64_SECRET = btoa("0123456789abcdef0123456789abcdef");
const VIEW_CHANNEL_BIT = 1n << 10n;
const READ_HISTORY_BIT = 1n << 16n;
const USE_EXTERNAL_APPS_BIT = 1n << 50n;
const BOT_FULL_PERMS = String(VIEW_CHANNEL_BIT | READ_HISTORY_BIT);
const VIEW_ONLY_PERMS = String(VIEW_CHANNEL_BIT);
const EXTERNAL_APPS_PERMS = String(USE_EXTERNAL_APPS_BIT);

const decodeInteraction = Schema.decodeUnknownSync(Interaction);

const MockComponentSchema = Schema.Record(Schema.String, Schema.Json);

const MockWebhookPayloadSchema = Schema.Struct({
  flags: Schema.optionalKey(Schema.Finite),
  components: Schema.optionalKey(Schema.Array(MockComponentSchema)),
  embeds: Schema.optionalKey(Schema.Array(MockComponentSchema)),
});

type MockWebhookPayload = typeof MockWebhookPayloadSchema.Type;

const decodeMockPayloadJson = Schema.decodeUnknownSync(
  Schema.fromJsonString(MockWebhookPayloadSchema),
);

const MockInteractionResponseSchema = Schema.Struct({
  type: Schema.Finite,
  data: Schema.optionalKey(
    Schema.Struct({
      custom_id: Schema.optionalKey(Schema.String),
      flags: Schema.optionalKey(Schema.Finite),
      components: Schema.optionalKey(Schema.Array(MockComponentSchema)),
    }),
  ),
});

const decodeInteractionResponse = Schema.decodeUnknownSync(MockInteractionResponseSchema);
const isFile = Schema.is(Schema.instanceOf(File));

const requireOption = <T>(opt: Option.Option<T>, label: string): T => {
  if (Option.isNone(opt)) {
    throw new Error(`Expected ${label}`);
  }

  return opt.value;
};

const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

const generateEd25519Keypair = async () => {
  const pair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));

  return {
    privateKey: pair.privateKey,
    publicKeyHex: toHex(rawPub),
  };
};

interface StoredMessage {
  readonly id: string;
  readonly channelId: string;
  readonly payload: MockWebhookPayload;
  readonly files: Map<string, Uint8Array>;
  readonly attachmentUrls: Map<string, string>;
}

interface RecordedWebhookCall {
  readonly token: string;
  readonly payload: MockWebhookPayload;
  readonly files: Map<string, Uint8Array>;
  readonly attachmentUrls: Map<string, string>;
}

const createHybridHarness = async () => {
  const keys = await generateEd25519Keypair();
  const messages = new Map<string, StoredMessage>();
  const cdnFiles = new Map<string, Uint8Array>();
  const tokenToOriginMsgId = new Map<string, string>();
  const expiredTokens = new Set<string>();
  const staleOriginalForToken = new Map<string, StoredMessage>();
  const webhookPatches: Array<RecordedWebhookCall> = [];
  const webhookFollowups: Array<RecordedWebhookCall> = [];
  let patchDelayMs = 0;
  let nextAttId = 800_000_001;

  const storeFile = (filename: string, bytes: Uint8Array) => {
    const id = String(nextAttId++);
    const url = `https://cdn.discordapp.com/attachments/200/${id}/${filename}`;
    cdnFiles.set(url, bytes);

    return { id, url };
  };

  const buildDiscordMessageJson = (msg: StoredMessage) => {
    const attachments: Array<{
      readonly id: string;
      readonly filename: string;
      readonly size: number;
      readonly url: string;
      readonly proxy_url: string;
    }> = [];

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
      timestamp: "2026-12-05T00:00:00.000Z",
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
  ): Promise<{
    readonly payload: MockWebhookPayload;
    readonly files: Map<string, Uint8Array>;
    readonly attachmentUrls: Map<string, string>;
  }> => {
    const files = new Map<string, Uint8Array>();
    const attachmentUrls = new Map<string, string>();
    const body = init?.body;

    if (body instanceof FormData) {
      const rawJsonEntry = body.get("payload_json");
      const rawJson = Predicate.isString(rawJsonEntry) ? rawJsonEntry : "{}";

      for (const [key, val] of body.entries()) {
        if (key.startsWith("files[") && isFile(val)) {
          const name = val.name.length > 0 ? val.name : key;
          const bytes = new Uint8Array(await val.arrayBuffer());
          files.set(name, bytes);
          attachmentUrls.set(name, storeFile(name, bytes).url);
        }
      }

      return { payload: decodeMockPayloadJson(rawJson), files, attachmentUrls };
    }

    if (Predicate.isString(body)) {
      return { payload: decodeMockPayloadJson(body), files, attachmentUrls };
    }

    if (body instanceof Uint8Array) {
      return {
        payload: decodeMockPayloadJson(new TextDecoder().decode(body)),
        files,
        attachmentUrls,
      };
    }

    return { payload: {}, files, attachmentUrls };
  };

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

    const originalMatch = /\/webhooks\/\d+\/([^/]+)\/messages\/@original$/u.exec(url);

    if (originalMatch) {
      const token = originalMatch[1] ?? "";

      if (expiredTokens.has(token)) {
        return new Response(JSON.stringify({ code: 10015, message: "Unknown Webhook" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }

      const originMsgId = tokenToOriginMsgId.get(token);

      if (method === "GET") {
        const staleSnapshot = staleOriginalForToken.get(token);

        if (staleSnapshot) {
          return new Response(JSON.stringify(buildDiscordMessageJson(staleSnapshot)), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        const stored = originMsgId !== undefined ? messages.get(originMsgId) : undefined;

        if (!stored) {
          return new Response(JSON.stringify({ code: 10015, message: "Unknown Webhook" }), {
            status: 404,
            headers: { "content-type": "application/json" },
          });
        }

        return new Response(JSON.stringify(buildDiscordMessageJson(stored)), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (method === "PATCH") {
        const parsed = await parseFormOrJson(init);

        if (originMsgId !== undefined) {
          if (patchDelayMs > 0) {
            await new Promise((r) => {
              setTimeout(r, patchDelayMs);
            });
          }

          const prev = messages.get(originMsgId);

          const replacesAttachments =
            parsed.files.size > 0 || Object.hasOwn(parsed.payload, "attachments");

          const updated: StoredMessage = {
            id: originMsgId,
            channelId: prev?.channelId ?? "200",
            payload: parsed.payload,
            files: replacesAttachments ? parsed.files : (prev?.files ?? parsed.files),
            attachmentUrls: replacesAttachments
              ? parsed.attachmentUrls
              : (prev?.attachmentUrls ?? parsed.attachmentUrls),
          };

          messages.set(originMsgId, updated);
          webhookPatches.push({
            token,
            payload: parsed.payload,
            files: parsed.files,
            attachmentUrls: parsed.attachmentUrls,
          });

          return new Response(JSON.stringify(buildDiscordMessageJson(updated)), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }

        webhookPatches.push({
          token,
          payload: parsed.payload,
          files: parsed.files,
          attachmentUrls: parsed.attachmentUrls,
        });

        return new Response(
          JSON.stringify(
            buildDiscordMessageJson({
              id: "777",
              channelId: "200",
              payload: parsed.payload,
              files: parsed.files,
              attachmentUrls: parsed.attachmentUrls,
            }),
          ),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          },
        );
      }
    }

    const followupMatch = /\/webhooks\/\d+\/([^/]+)$/u.exec(url);

    if (followupMatch && method === "POST") {
      const token = followupMatch[1] ?? "";
      const parsed = await parseFormOrJson(init);

      webhookFollowups.push({
        token,
        payload: parsed.payload,
        files: parsed.files,
        attachmentUrls: parsed.attachmentUrls,
      });

      return new Response(
        JSON.stringify(
          buildDiscordMessageJson({
            id: "888",
            channelId: "200",
            payload: parsed.payload,
            files: parsed.files,
            attachmentUrls: parsed.attachmentUrls,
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
    ANCHOR_TOKEN_SECRET: TEST_HEX_SECRET,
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

  const dispatch = async (payload: Readonly<Record<string, Schema.Json>>) => {
    const timestamp = "1700000000";
    const body = JSON.stringify(payload);
    const data = new TextEncoder().encode(timestamp + body);
    const sigBuf = await crypto.subtle.sign("Ed25519", keys.privateKey, data);

    const req = new Request("https://worker.test/", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [DiscordConstants.SIGNATURE_HEADER]: toHex(new Uint8Array(sigBuf)),
        [DiscordConstants.TIMESTAMP_HEADER]: timestamp,
      },
      body,
    });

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
    const rawJsonEntry = form.get("payload_json");
    const rawJson = Predicate.isString(rawJsonEntry) ? rawJsonEntry : "{}";
    const parsed = decodeMockPayloadJson(rawJson);
    const files = new Map<string, Uint8Array>();
    const attachmentUrls = new Map<string, string>();

    for (const [key, val] of form.entries()) {
      if (key.startsWith("files[") && isFile(val)) {
        const bytes = new Uint8Array(await val.arrayBuffer());
        files.set(val.name, bytes);
        attachmentUrls.set(val.name, storeFile(val.name, bytes).url);
      }
    }

    const stored: StoredMessage = {
      id: messageId,
      channelId,
      payload: parsed,
      files,
      attachmentUrls,
    };

    messages.set(messageId, stored);

    return stored;
  };

  const makeEphemeralMessage = (id: string, channelId: string, call: RecordedWebhookCall) =>
    buildDiscordMessageJson({
      id,
      channelId,
      payload: call.payload,
      files: call.files,
      attachmentUrls: call.attachmentUrls,
    });

  return {
    env,
    messages,
    tokenToOriginMsgId,
    expiredTokens,
    staleOriginalForToken,
    webhookPatches,
    webhookFollowups,
    dispatch,
    storeFile,
    registerPublicMessageFromMultipart,
    buildDiscordMessageJson,
    makeEphemeralMessage,
    setPatchDelayMs: (ms: number) => {
      patchDelayMs = ms;
    },
  };
};

describe("Hybrid Guild + User-Install architecture", () => {
  test("declares hybrid integrationTypes [0, 1] and contexts [0, 1, 2] on GistFeature in registry", () => {
    const commands = yaubApp.registry.toApplicationCommands();
    const gistCmd = commands.find((cmd) => cmd.name === "gist");
    expect(gistCmd?.name).toBe("gist");
    expect(gistCmd?.integrationTypes).toEqual([
      ApplicationIntegrationType.enums.GuildInstall,
      ApplicationIntegrationType.enums.UserInstall,
    ]);
    expect(gistCmd?.contexts).toEqual([
      InteractionContextType.enums.Guild,
      InteractionContextType.enums.BotDm,
      InteractionContextType.enums.PrivateChannel,
    ]);
  });

  test("resolves orthogonal Surface and Transport across all matrix cases with Guild > User precedence and BOT_DM guard", async () => {
    const baseUser = {
      id: "1001",
      username: "alice",
      discriminator: "0000",
      global_name: null,
      avatar: null,
    };

    const baseMember = {
      user: baseUser,
      roles: ["4001"],
      joined_at: "2025-01-01T00:00:00.000Z",
      deaf: false,
      mute: false,
      flags: 0,
      permissions: EXTERNAL_APPS_PERMS,
    };

    const cases = [
      {
        label: "Guild-Install only with channel read perms -> Guild + BotChannel",
        raw: {
          id: "1",
          application_id: "111",
          type: 2,
          token: "t1",
          version: 1,
          guild_id: "900",
          channel_id: "100",
          context: 0,
          authorizing_integration_owners: { "0": "900" },
          app_permissions: BOT_FULL_PERMS,
          member: baseMember,
          data: { id: "50", name: "gist", type: 1 },
        },
        expectedSurface: "Guild",
        expectedTransport: "BotChannel",
      },
      {
        label: "Both Guild + User installed -> Guild > User wins (BotChannel)",
        raw: {
          id: "2",
          application_id: "111",
          type: 2,
          token: "t2",
          version: 1,
          guild_id: "900",
          channel_id: "100",
          context: 0,
          authorizing_integration_owners: { "0": "900", "1": "1001" },
          app_permissions: BOT_FULL_PERMS,
          member: baseMember,
          data: { id: "50", name: "gist", type: 1 },
        },
        expectedSurface: "Guild",
        expectedTransport: "BotChannel",
      },
      {
        label: "Foreign Guild (User-Install only) -> Guild + WebhookAnchor",
        raw: {
          id: "3",
          application_id: "111",
          type: 2,
          token: "t3",
          version: 1,
          guild_id: "901",
          channel_id: "101",
          context: 0,
          authorizing_integration_owners: { "1": "1001" },
          app_permissions: BOT_FULL_PERMS,
          member: baseMember,
          data: { id: "50", name: "gist", type: 1 },
        },
        expectedSurface: "Guild",
        expectedTransport: "WebhookAnchor",
      },
      {
        label: "BOT_DM with literal 0:0 trap -> DirectMessage + WebhookAnchor",
        raw: {
          id: "4",
          application_id: "111",
          type: 2,
          token: "t4",
          version: 1,
          channel_id: "102",
          context: 1,
          authorizing_integration_owners: { "0": "0" },
          app_permissions: BOT_FULL_PERMS,
          user: baseUser,
          data: { id: "50", name: "gist", type: 1 },
        },
        expectedSurface: "DirectMessage",
        expectedTransport: "WebhookAnchor",
      },
      {
        label: "PRIVATE_CHANNEL (Group DM / 1-on-1 DM) -> DirectMessage + WebhookAnchor",
        raw: {
          id: "5",
          application_id: "111",
          type: 2,
          token: "t5",
          version: 1,
          channel_id: "103",
          context: 2,
          authorizing_integration_owners: { "1": "1001" },
          user: baseUser,
          data: { id: "50", name: "gist", type: 1 },
        },
        expectedSurface: "DirectMessage",
        expectedTransport: "WebhookAnchor",
      },
      {
        label: "Guild-Install missing READ_MESSAGE_HISTORY -> Guild + WebhookAnchor",
        raw: {
          id: "6",
          application_id: "111",
          type: 2,
          token: "t6",
          version: 1,
          guild_id: "900",
          channel_id: "104",
          context: 0,
          authorizing_integration_owners: { "0": "900" },
          app_permissions: VIEW_ONLY_PERMS,
          member: baseMember,
          data: { id: "50", name: "gist", type: 1 },
        },
        expectedSurface: "Guild",
        expectedTransport: "WebhookAnchor",
      },
    ] as const;

    for (const c of cases) {
      const decoded = decodeInteraction(c.raw);

      if (decoded.type === 1) {
        throw new Error(`Unexpected Ping in ${c.label}`);
      }

      const surface = await Effect.runPromise(GistSurface.resolve(decoded));
      const transport = GistTransport.resolve(decoded, "111");

      expect(surface._tag).toBe(c.expectedSurface);
      expect(transport._tag).toBe(c.expectedTransport);
    }
  });

  test("AnchorToken encrypt/decrypt round-trips and rejects tampered ciphertext or mismatched AAD", async () => {
    const token = "discord.interaction.token.abc123";

    const encryptedHex = await Effect.runPromise(
      AnchorToken.encrypt({
        secret: TEST_HEX_SECRET,
        token,
        originMsgId: "999001",
        authorId: "1001",
      }),
    );

    const decryptedHex = await Effect.runPromise(
      AnchorToken.decrypt({
        secret: TEST_HEX_SECRET,
        encryptedAnchor: encryptedHex,
        originMsgId: "999001",
        authorId: "1001",
      }),
    );

    expect(decryptedHex).toBe(token);

    const encryptedB64 = await Effect.runPromise(
      AnchorToken.encrypt({
        secret: TEST_BASE64_SECRET,
        token,
        originMsgId: "999001",
        authorId: "1001",
      }),
    );

    const decryptedB64 = await Effect.runPromise(
      AnchorToken.decrypt({
        secret: TEST_BASE64_SECRET,
        encryptedAnchor: encryptedB64,
        originMsgId: "999001",
        authorId: "1001",
      }),
    );

    expect(decryptedB64).toBe(token);

    const tampered = new Uint8Array(encryptedHex);
    const lastIdx = tampered.byteLength - 1;
    tampered[lastIdx] = (tampered[lastIdx] ?? 0) ^ 0xff;

    const tamperedResult = await Effect.runPromiseExit(
      AnchorToken.decrypt({
        secret: TEST_HEX_SECRET,
        encryptedAnchor: tampered,
        originMsgId: "999001",
        authorId: "1001",
      }),
    );

    expect(tamperedResult._tag).toBe("Failure");

    const wrongMsgResult = await Effect.runPromiseExit(
      AnchorToken.decrypt({
        secret: TEST_HEX_SECRET,
        encryptedAnchor: encryptedHex,
        originMsgId: "999002",
        authorId: "1001",
      }),
    );

    expect(wrongMsgResult._tag).toBe("Failure");

    const wrongAuthorResult = await Effect.runPromiseExit(
      AnchorToken.decrypt({
        secret: TEST_HEX_SECRET,
        encryptedAnchor: encryptedHex,
        originMsgId: "999001",
        authorId: "1002",
      }),
    );

    expect(wrongAuthorResult._tag).toBe("Failure");
  });

  test("enforces USE_EXTERNAL_APPS in foreign guild, renders DM StringSelect modal, and restricts DM Setting to creator", async () => {
    const h = await createHybridHarness();

    const foreignDeniedRes = await h.dispatch({
      id: "100",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 2,
      token: "tok-foreign-denied",
      version: 1,
      guild_id: "901",
      channel_id: "200",
      context: 0,
      authorizing_integration_owners: { "1": "1001" },
      member: {
        user: {
          id: "1001",
          username: "alice",
          discriminator: "0000",
          global_name: null,
          avatar: null,
        },
        roles: [],
        joined_at: "2025-01-01T00:00:00.000Z",
        deaf: false,
        mute: false,
        flags: 0,
        permissions: "0",
      },
      data: { id: "50", name: "gist", type: 1, options: [{ name: "new", type: 1 }] },
    });

    const foreignDeniedJson = decodeInteractionResponse(await foreignDeniedRes.json());
    expect(foreignDeniedJson.type).toBe(4);
    expect(JSON.stringify(foreignDeniedJson)).toContain("USE_EXTERNAL_APPS");

    const foreignAllowedRes = await h.dispatch({
      id: "101",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 2,
      token: "tok-foreign-ok",
      version: 1,
      guild_id: "901",
      channel_id: "200",
      context: 0,
      authorizing_integration_owners: { "1": "1001" },
      member: {
        user: {
          id: "1001",
          username: "alice",
          discriminator: "0000",
          global_name: null,
          avatar: null,
        },
        roles: [],
        joined_at: "2025-01-01T00:00:00.000Z",
        deaf: false,
        mute: false,
        flags: 0,
        permissions: EXTERNAL_APPS_PERMS,
      },
      data: { id: "50", name: "gist", type: 1, options: [{ name: "new", type: 1 }] },
    });

    const foreignInitMsg = await h.registerPublicMessageFromMultipart(
      "29001",
      "900",
      foreignAllowedRes,
    );

    expect(foreignInitMsg.files.has(GistConstants.INIT_FILENAME)).toBe(true);

    const foreignSetBtnRes = await h.dispatch({
      id: "1010",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-foreign-set-btn",
      version: 1,
      guild_id: "777",
      channel_id: "900",
      context: 0,
      authorizing_integration_owners: { "1": "1001" },
      member: {
        user: {
          id: "1001",
          username: "alice",
          discriminator: "0000",
          global_name: null,
          avatar: null,
        },
        roles: [],
        joined_at: "2025-01-01T00:00:00.000Z",
        deaf: false,
        mute: false,
        flags: 0,
        permissions: EXTERNAL_APPS_PERMS,
      },
      message: h.buildDiscordMessageJson(foreignInitMsg),
      data: { custom_id: ActionLinks.gist.initSettingButton(), component_type: 2 },
    });

    const foreignAllowedJson = decodeInteractionResponse(await foreignSetBtnRes.json());
    expect(foreignAllowedJson.type).toBe(9);
    expect(JSON.stringify(foreignAllowedJson)).toContain('"type":7');

    const dmInitRes = await h.dispatch({
      id: "102",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 2,
      token: "tok-dm-new",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: {
        id: "1001",
        username: "alice",
        discriminator: "0000",
        global_name: null,
        avatar: null,
      },
      data: { id: "50", name: "gist", type: 1, options: [{ name: "new", type: 1 }] },
    });

    const dmInitMsg = await h.registerPublicMessageFromMultipart("29002", "200", dmInitRes);
    expect(dmInitMsg.files.has(GistConstants.INIT_FILENAME)).toBe(true);

    const dmModalRes = await h.dispatch({
      id: "1020",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-dm-set-btn",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: {
        id: "1001",
        username: "alice",
        discriminator: "0000",
        global_name: null,
        avatar: null,
      },
      message: h.buildDiscordMessageJson(dmInitMsg),
      data: { custom_id: ActionLinks.gist.initSettingButton(), component_type: 2 },
    });

    const dmModalJson = decodeInteractionResponse(await dmModalRes.json());
    expect(dmModalJson.type).toBe(9);
    expect(JSON.stringify(dmModalJson)).toContain("Everyone in this chat");
    expect(JSON.stringify(dmModalJson)).toContain("Only Me (Read-Only)");
    expect(JSON.stringify(dmModalJson)).not.toContain('"type":7');

    const dmCreateRes = await h.dispatch({
      id: "103",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-dm-create",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: {
        id: "1001",
        username: "alice",
        discriminator: "0000",
        global_name: null,
        avatar: null,
      },
      data: {
        custom_id: ActionLinks.gist.newModal(),
        components: [
          {
            type: 18,
            label: "Title",
            component: { type: 4, custom_id: "title", value: "DM Notes" },
          },
          {
            type: 18,
            label: "Allowed Editors",
            component: {
              type: 3,
              custom_id: "editors",
              values: [GistConstants.DM_EDITORS_ONLY_ME],
            },
          },
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "private note\n" },
          },
        ],
      },
    });

    const publicMsg = await h.registerPublicMessageFromMultipart("7001", "200", dmCreateRes);

    const bobSettingRes = await h.dispatch({
      id: "104",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-bob-set",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: {
        id: "1002",
        username: "bob",
        discriminator: "0000",
        global_name: null,
        avatar: null,
      },
      message: h.buildDiscordMessageJson(publicMsg),
      data: { custom_id: ActionLinks.gist.settingButton(), component_type: 2 },
    });

    const bobSettingJson = decodeInteractionResponse(await bobSettingRes.json());
    expect(bobSettingJson.type).toBe(4);
    expect(JSON.stringify(bobSettingJson)).toContain("Only the gist creator");
  });

  test("runs full WebhookAnchor Update -> DEFERRED_UPDATE_MESSAGE -> Followup -> Edit Again (anchor preserved) -> Commit and Log -> Revert -> Commit in PRIVATE_CHANNEL", async () => {
    const h = await createHybridHarness();

    const aliceUser = {
      id: "1001",
      username: "alice",
      discriminator: "0000",
      global_name: null,
      avatar: null,
    };

    const createRes = await h.dispatch({
      id: "200",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-dm-init",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      data: {
        custom_id: ActionLinks.gist.newModal(),
        components: [
          {
            type: 18,
            label: "Title",
            component: { type: 4, custom_id: "title", value: "Trip Plan" },
          },
          {
            type: 18,
            label: "Allowed Editors",
            component: {
              type: 3,
              custom_id: "editors",
              values: [GistConstants.DM_EDITORS_EVERYONE],
            },
          },
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "Day 1: Arrive\n" },
          },
        ],
      },
    });

    const publicMsg = await h.registerPublicMessageFromMultipart("8001", "200", createRes);

    const h1Gzip = requireOption(
      Option.fromUndefinedOr(publicMsg.files.get(GistConstants.HISTORY_FILENAME)),
      "initial history",
    );

    const h1Raw = await Effect.runPromise(Gzip.inflateBounded(h1Gzip));
    const head1 = await Effect.runPromise(GistCore.readHeadForModal(h1Raw));

    h.tokenToOriginMsgId.set("tok-dm-upd-submit", "8001");

    const updSubmitRes = await h.dispatch({
      id: "201",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-dm-upd-submit",
      message: h.buildDiscordMessageJson(publicMsg),
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      data: {
        custom_id: ActionLinks.gist.updateModal("8001", decodeCommitHash(head1.headHash)),
        components: [
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "Day 1: Arrive\nDay 2: Food\n" },
          },
          {
            type: 18,
            label: "Commit Message",
            component: { type: 4, custom_id: "message", value: "add day 2" },
          },
        ],
      },
    });

    const updAck = decodeInteractionResponse(await updSubmitRes.json());
    expect(updAck.type).toBe(6);

    const previewCall = requireOption(
      Option.fromUndefinedOr(h.webhookFollowups.find((f) => f.token === "tok-dm-upd-submit")),
      "webhook followup preview",
    );

    const draft1Gzip = requireOption(
      Option.fromUndefinedOr(previewCall.files.get(GistConstants.DRAFT_FILENAME)),
      "draft1.gistcord",
    );

    const draft1Raw = await Effect.runPromise(Gzip.inflateBounded(draft1Gzip));
    const draft1Modal = await Effect.runPromise(GistCore.readDraftForModal(draft1Raw));
    expect(draft1Modal.encryptedAnchor !== undefined).toBe(true);

    const previewMsg1 = h.makeEphemeralMessage("8010", "200", previewCall);

    const editAgainRes = await h.dispatch({
      id: "202",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-dm-edr-btn",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      message: previewMsg1,
      data: {
        custom_id: ActionLinks.gist.editAgainButton(
          "8001",
          decodeCommitHash(head1.headHash),
          decodeDraftHash(draft1Modal.draftHash),
        ),
        component_type: 2,
      },
    });

    const editAgainModalJson = decodeInteractionResponse(await editAgainRes.json());
    expect(editAgainModalJson.type).toBe(9);
    expect(editAgainModalJson.data?.custom_id).toBe(
      ActionLinks.gist.editAgainModal("8001", decodeCommitHash(head1.headHash)),
    );

    const editAgainSubmitRes = await h.dispatch({
      id: "203",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-dm-edr-submit",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      message: previewMsg1,
      data: {
        custom_id: ActionLinks.gist.editAgainModal("8001", decodeCommitHash(head1.headHash)),
        components: [
          {
            type: 18,
            label: "Content",
            component: {
              type: 4,
              custom_id: "content",
              value: "Day 1: Arrive\nDay 2: Food & Coffee\n",
            },
          },
          {
            type: 18,
            label: "Commit Message",
            component: { type: 4, custom_id: "message", value: "add day 2 coffee" },
          },
        ],
      },
    });

    const edrAck = decodeInteractionResponse(await editAgainSubmitRes.json());
    expect(edrAck.type).toBe(6);

    const previewPatch2 = requireOption(
      Option.fromUndefinedOr(h.webhookPatches.find((p) => p.token === "tok-dm-edr-submit")),
      "edit-again preview patch",
    );

    const draft2Gzip = requireOption(
      Option.fromUndefinedOr(previewPatch2.files.get(GistConstants.DRAFT_FILENAME)),
      "draft2.gistcord",
    );

    const draft2Raw = await Effect.runPromise(Gzip.inflateBounded(draft2Gzip));
    const draft2Modal = await Effect.runPromise(GistCore.readDraftForModal(draft2Raw));
    expect(draft2Modal.encryptedAnchor).toEqual(draft1Modal.encryptedAnchor);

    const previewMsg2 = h.makeEphemeralMessage("8011", "200", previewPatch2);

    await h.dispatch({
      id: "204",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-dm-commit",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      message: previewMsg2,
      data: {
        custom_id: ActionLinks.gist.commitButton(
          "8001",
          decodeCommitHash(head1.headHash),
          decodeDraftHash(draft2Modal.draftHash),
        ),
        component_type: 2,
      },
    });

    const commitPatch = requireOption(
      Option.fromUndefinedOr(h.webhookPatches.find((p) => p.token === "tok-dm-commit")),
      "commit confirmation patch",
    );

    expect(JSON.stringify(commitPatch.payload)).toContain("Committed v2");

    const updatedPublicMsg = requireOption(
      Option.fromUndefinedOr(h.messages.get("8001")),
      "updated public message",
    );

    h.tokenToOriginMsgId.set("tok-dm-log-open", "8001");

    const logOpenRes = await h.dispatch({
      id: "205",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-dm-log-open",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      message: h.buildDiscordMessageJson(updatedPublicMsg),
      data: { custom_id: ActionLinks.gist.logOpen(0), component_type: 2 },
    });

    expect(decodeInteractionResponse(await logOpenRes.json()).type).toBe(6);

    const logFollowup = requireOption(
      Option.fromUndefinedOr(h.webhookFollowups.find((f) => f.token === "tok-dm-log-open")),
      "log followup",
    );

    expect(logFollowup.files.has(GistConstants.ANCHOR_FILENAME)).toBe(true);

    const logMsg = h.makeEphemeralMessage("8020", "200", logFollowup);

    await h.dispatch({
      id: "206",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-dm-log-sel",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      message: logMsg,
      data: {
        custom_id: ActionLinks.gist.logSelect(),
        component_type: 3,
        values: ["8001:1"],
      },
    });

    const inspectorPatch = requireOption(
      Option.fromUndefinedOr(h.webhookPatches.find((p) => p.token === "tok-dm-log-sel")),
      "inspector patch",
    );

    expect(inspectorPatch.files.has(GistConstants.ANCHOR_FILENAME)).toBe(true);

    const inspectorMsg = h.makeEphemeralMessage("8021", "200", inspectorPatch);

    await h.dispatch({
      id: "207",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-dm-rev",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      message: inspectorMsg,
      data: {
        custom_id: ActionLinks.gist.logAction("8001", decodePositiveVersion(1), "rev"),
        component_type: 2,
      },
    });

    const revPreviewPatch = requireOption(
      Option.fromUndefinedOr(h.webhookPatches.find((p) => p.token === "tok-dm-rev")),
      "revert preview patch",
    );

    const revDraftGzip = requireOption(
      Option.fromUndefinedOr(revPreviewPatch.files.get(GistConstants.DRAFT_FILENAME)),
      "revert draft",
    );

    const revDraftRaw = await Effect.runPromise(Gzip.inflateBounded(revDraftGzip));
    const revDraftModal = await Effect.runPromise(GistCore.readDraftForModal(revDraftRaw));
    expect(revDraftModal.encryptedAnchor !== undefined).toBe(true);

    const revPreviewMsg = h.makeEphemeralMessage("8022", "200", revPreviewPatch);

    await h.dispatch({
      id: "208",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-dm-rev-commit",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      message: revPreviewMsg,
      data: {
        custom_id: ActionLinks.gist.commitButton(
          "8001",
          decodeCommitHash(revDraftModal.baseHash),
          decodeDraftHash(revDraftModal.draftHash),
        ),
        component_type: 2,
      },
    });

    const revCommitPatch = requireOption(
      Option.fromUndefinedOr(h.webhookPatches.find((p) => p.token === "tok-dm-rev-commit")),
      "revert commit confirmation",
    );

    expect(JSON.stringify(revCommitPatch.payload)).toContain("Committed v3");
  });

  test("serializes concurrent WebhookAnchor commits in GistLockDO with in-memory head guard and recovers cleanly on 10015 anchor expiry", async () => {
    const h = await createHybridHarness();

    const aliceUser = {
      id: "1001",
      username: "alice",
      discriminator: "0000",
      global_name: null,
      avatar: null,
    };

    const bobUser = {
      id: "1002",
      username: "bob",
      discriminator: "0000",
      global_name: null,
      avatar: null,
    };

    const createRes = await h.dispatch({
      id: "300",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-race-init",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      data: {
        custom_id: ActionLinks.gist.newModal(),
        components: [
          {
            type: 18,
            label: "Title",
            component: { type: 4, custom_id: "title", value: "Shared Doc" },
          },
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "base\n" },
          },
        ],
      },
    });

    const publicMsg = await h.registerPublicMessageFromMultipart("9001", "200", createRes);

    const h1Gzip = requireOption(
      Option.fromUndefinedOr(publicMsg.files.get(GistConstants.HISTORY_FILENAME)),
      "initial history",
    );

    const h1Raw = await Effect.runPromise(Gzip.inflateBounded(h1Gzip));
    const head1 = await Effect.runPromise(GistCore.readHeadForModal(h1Raw));

    h.tokenToOriginMsgId.set("tok-anchor-a", "9001");
    h.tokenToOriginMsgId.set("tok-anchor-b", "9001");
    h.tokenToOriginMsgId.set("tok-anchor-expired", "9001");

    await h.dispatch({
      id: "301",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-anchor-a",
      message: h.buildDiscordMessageJson(publicMsg),
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      data: {
        custom_id: ActionLinks.gist.updateModal("9001", decodeCommitHash(head1.headHash)),
        components: [
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "base\nalice edit\n" },
          },
          {
            type: 18,
            label: "Commit Message",
            component: { type: 4, custom_id: "message", value: "alice change" },
          },
        ],
      },
    });

    await h.dispatch({
      id: "302",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-anchor-b",
      message: h.buildDiscordMessageJson(publicMsg),
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: bobUser,
      data: {
        custom_id: ActionLinks.gist.updateModal("9001", decodeCommitHash(head1.headHash)),
        components: [
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "base\nbob edit\n" },
          },
          {
            type: 18,
            label: "Commit Message",
            component: { type: 4, custom_id: "message", value: "bob change" },
          },
        ],
      },
    });

    await h.dispatch({
      id: "303",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-anchor-expired",
      message: h.buildDiscordMessageJson(publicMsg),
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      data: {
        custom_id: ActionLinks.gist.updateModal("9001", decodeCommitHash(head1.headHash)),
        components: [
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "base\nunsaved expired work\n" },
          },
          {
            type: 18,
            label: "Commit Message",
            component: { type: 4, custom_id: "message", value: "late commit" },
          },
        ],
      },
    });

    const followupA = requireOption(
      Option.fromUndefinedOr(h.webhookFollowups.find((f) => f.token === "tok-anchor-a")),
      "followup A",
    );

    const followupB = requireOption(
      Option.fromUndefinedOr(h.webhookFollowups.find((f) => f.token === "tok-anchor-b")),
      "followup B",
    );

    const followupExp = requireOption(
      Option.fromUndefinedOr(h.webhookFollowups.find((f) => f.token === "tok-anchor-expired")),
      "followup expired",
    );

    const draftAData = await Effect.runPromise(
      Gzip.inflateBounded(
        requireOption(
          Option.fromUndefinedOr(followupA.files.get(GistConstants.DRAFT_FILENAME)),
          "dA",
        ),
      ).pipe(Effect.flatMap(GistCore.readDraftForModal)),
    );

    const draftBData = await Effect.runPromise(
      Gzip.inflateBounded(
        requireOption(
          Option.fromUndefinedOr(followupB.files.get(GistConstants.DRAFT_FILENAME)),
          "dB",
        ),
      ).pipe(Effect.flatMap(GistCore.readDraftForModal)),
    );

    const draftExpData = await Effect.runPromise(
      Gzip.inflateBounded(
        requireOption(
          Option.fromUndefinedOr(followupExp.files.get(GistConstants.DRAFT_FILENAME)),
          "dExp",
        ),
      ).pipe(Effect.flatMap(GistCore.readDraftForModal)),
    );

    h.staleOriginalForToken.set("tok-anchor-a", publicMsg);
    h.staleOriginalForToken.set("tok-anchor-b", publicMsg);
    h.setPatchDelayMs(25);

    await Promise.all([
      h.dispatch({
        id: "304",
        application_id: h.env.DISCORD_APPLICATION_ID,
        type: 3,
        token: "tok-commit-a",
        version: 1,
        channel_id: "200",
        context: 2,
        authorizing_integration_owners: { "1": "1001" },
        user: aliceUser,
        message: h.makeEphemeralMessage("9010", "200", followupA),
        data: {
          custom_id: ActionLinks.gist.commitButton(
            "9001",
            decodeCommitHash(head1.headHash),
            decodeDraftHash(draftAData.draftHash),
          ),
          component_type: 2,
        },
      }),
      h.dispatch({
        id: "305",
        application_id: h.env.DISCORD_APPLICATION_ID,
        type: 3,
        token: "tok-commit-b",
        version: 1,
        channel_id: "200",
        context: 2,
        authorizing_integration_owners: { "1": "1001" },
        user: bobUser,
        message: h.makeEphemeralMessage("9011", "200", followupB),
        data: {
          custom_id: ActionLinks.gist.commitButton(
            "9001",
            decodeCommitHash(head1.headHash),
            decodeDraftHash(draftBData.draftHash),
          ),
          component_type: 2,
        },
      }),
    ]);

    h.setPatchDelayMs(0);

    const patchA = requireOption(
      Option.fromUndefinedOr(h.webhookPatches.find((p) => p.token === "tok-commit-a")),
      "commit A patch",
    );

    const patchB = requireOption(
      Option.fromUndefinedOr(h.webhookPatches.find((p) => p.token === "tok-commit-b")),
      "commit B patch",
    );

    const aStr = JSON.stringify(patchA.payload);
    const bStr = JSON.stringify(patchB.payload);
    const aWon = aStr.includes("Committed v2");
    const bWon = bStr.includes("Committed v2");

    expect(aWon !== bWon).toBe(true);

    const loserStr = aWon ? bStr : aStr;
    const loserEdit = aWon ? "bob edit" : "alice edit";

    expect(loserStr).toContain("Stale Conflict");
    expect(loserStr).toContain(loserEdit);

    h.expiredTokens.add("tok-anchor-expired");

    const freshCreateRes = await h.dispatch({
      id: "306",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-exp-init",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      data: {
        custom_id: ActionLinks.gist.newModal(),
        components: [
          {
            type: 18,
            label: "Title",
            component: { type: 4, custom_id: "title", value: "Expiry Doc" },
          },
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "start\n" },
          },
        ],
      },
    });

    const expMsg = await h.registerPublicMessageFromMultipart("9002", "200", freshCreateRes);

    const expHead = await Effect.runPromise(
      Gzip.inflateBounded(
        requireOption(
          Option.fromUndefinedOr(expMsg.files.get(GistConstants.HISTORY_FILENAME)),
          "exp history",
        ),
      ).pipe(Effect.flatMap(GistCore.readHeadForModal)),
    );

    h.tokenToOriginMsgId.set("tok-exp-anchor", "9002");

    await h.dispatch({
      id: "307",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-exp-anchor",
      message: h.buildDiscordMessageJson(expMsg),
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      data: {
        custom_id: ActionLinks.gist.updateModal("9002", decodeCommitHash(expHead.headHash)),
        components: [
          {
            type: 18,
            label: "Content",
            component: {
              type: 4,
              custom_id: "content",
              value: "start\nmy precious unsaved draft\n",
            },
          },
          {
            type: 18,
            label: "Commit Message",
            component: { type: 4, custom_id: "message", value: "save me" },
          },
        ],
      },
    });

    const expFollowup = requireOption(
      Option.fromUndefinedOr(h.webhookFollowups.find((f) => f.token === "tok-exp-anchor")),
      "exp followup",
    );

    const expDraft = await Effect.runPromise(
      Gzip.inflateBounded(
        requireOption(
          Option.fromUndefinedOr(expFollowup.files.get(GistConstants.DRAFT_FILENAME)),
          "exp draft",
        ),
      ).pipe(Effect.flatMap(GistCore.readDraftForModal)),
    );

    h.expiredTokens.add("tok-exp-anchor");

    await h.dispatch({
      id: "308",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-commit-expired",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      message: h.makeEphemeralMessage("9012", "200", expFollowup),
      data: {
        custom_id: ActionLinks.gist.commitButton(
          "9002",
          decodeCommitHash(expHead.headHash),
          decodeDraftHash(expDraft.draftHash),
        ),
        component_type: 2,
      },
    });

    const expiredPatch = requireOption(
      Option.fromUndefinedOr(h.webhookPatches.find((p) => p.token === "tok-commit-expired")),
      "expired commit patch",
    );

    expect(JSON.stringify(expiredPatch.payload)).toContain("Preview Window Expired");
    expect(JSON.stringify(expiredPatch.payload)).toContain("my precious unsaved draft");
    expect(expiredPatch.files.has("unsaved-draft.txt")).toBe(true);
    expect(draftExpData.content).toContain("unsaved expired work");
  });

  test("renders compact public card header, lazy-flips expired gist to Read-only preserving history.gistcord, unlocks via Setting, and keeps full Metadata", async () => {
    const h = await createHybridHarness();
    const nowSec = Math.floor(Date.now() / 1000);

    const aliceUser = {
      id: "1001",
      username: "alice",
      discriminator: "0000",
      global_name: "Alice",
      avatar: null,
    };

    const noDeadlineRes = await h.dispatch({
      id: "401",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-compact-nodl",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      data: {
        custom_id: ActionLinks.gist.newModal(),
        components: [
          {
            type: 18,
            label: "Title",
            component: { type: 4, custom_id: "title", value: "Compact Doc" },
          },
          {
            type: 18,
            label: "Extension",
            component: { type: 4, custom_id: "ext", value: "txt" },
          },
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "alpha\nbeta\n" },
          },
        ],
      },
    });

    const noDlForm = await noDeadlineRes.clone().formData();
    const noDlRaw = noDlForm.get("payload_json");
    const noDlJson = Predicate.isString(noDlRaw) ? noDlRaw : "";
    const noDlMsg = await h.registerPublicMessageFromMultipart("9100", "200", noDeadlineRes);
    expect(noDlJson).toContain("**Compact Doc** (`txt`)");
    expect(noDlJson).toContain("-# <@1001>: Create Compact Doc.txt");
    expect(noDlJson).toContain("-# **v1** · `");
    expect(noDlJson).not.toContain("# Compact Doc");
    expect(noDlJson).not.toContain("Created by");
    expect(noDlJson).not.toContain("Locks <t:");
    expect(noDlJson).not.toContain("Read-only");

    const activeRes = await h.dispatch({
      id: "402",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-compact-active",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      data: {
        custom_id: ActionLinks.gist.newModal(),
        components: [
          {
            type: 18,
            label: "Title",
            component: { type: 4, custom_id: "title", value: "Timed Doc" },
          },
          {
            type: 18,
            label: "Content",
            component: { type: 4, custom_id: "content", value: "timed\n" },
          },
          {
            type: 18,
            label: "Edit Deadline",
            component: { type: 3, custom_id: "deadline", values: ["1h"] },
          },
        ],
      },
    });

    const activeForm = await activeRes.clone().formData();
    const activeRaw = activeForm.get("payload_json");
    const activeJson = Predicate.isString(activeRaw) ? activeRaw : "";
    await h.registerPublicMessageFromMultipart("9102", "200", activeRes);
    expect(activeJson).toContain(" · Locks <t:");
    expect(activeJson).not.toContain("Read-only");

    const expiredGist = await Effect.runPromise(
      GistCore.createGist({
        title: "Expired Doc",
        ext: Option.some("txt"),
        content: "locked content\n",
        authorId: "1001",
        authorName: "alice",
        timestamp: nowSec - 7200,
        deadline: Option.some(nowSec - 60),
        allowedEditors: [],
      }),
    );

    const expiredGzip = await Effect.runPromise(Gzip.compress(expiredGist.historyBytes));
    const storedExpired = h.storeFile(GistConstants.HISTORY_FILENAME, expiredGzip);

    const expiredStoredMsg = {
      id: "9101",
      channelId: "200",
      payload: {},
      files: new Map([[GistConstants.HISTORY_FILENAME, expiredGzip]]),
      attachmentUrls: new Map([[GistConstants.HISTORY_FILENAME, storedExpired.url]]),
    };

    h.messages.set("9101", expiredStoredMsg);
    h.tokenToOriginMsgId.set("tok-lazy-flip", "9101");

    const lazyRes = await h.dispatch({
      id: "403",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-lazy-flip",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      message: h.buildDiscordMessageJson(expiredStoredMsg),
      data: {
        custom_id: ActionLinks.gist.updateButton(),
        component_type: 2,
      },
    });

    expect(lazyRes.status).toBe(200);

    const lazyAck = Schema.decodeUnknownSync(Schema.Struct({ type: Schema.Finite }))(
      await lazyRes.json(),
    );

    expect(lazyAck.type).toBe(6);

    const lazyPatch = requireOption(
      Option.fromUndefinedOr(h.webhookPatches.find((p) => p.token === "tok-lazy-flip")),
      "lazy flip patch",
    );

    expect(Object.hasOwn(lazyPatch.payload, "attachments")).toBe(false);
    const lazyPatchJson = JSON.stringify(lazyPatch.payload);
    expect(lazyPatchJson).toContain(" · Read-only");
    expect(lazyPatchJson).toContain(
      `"label":"Update","disabled":true,"type":2,"style":1,"custom_id":"${ActionLinks.gist.updateButton()}"`,
    );

    const lazyFollowup = requireOption(
      Option.fromUndefinedOr(h.webhookFollowups.find((f) => f.token === "tok-lazy-flip")),
      "lazy flip followup",
    );

    expect(JSON.stringify(lazyFollowup.payload)).toContain("Edit Deadline Passed");

    const liveAfterFlip = requireOption(
      Option.fromUndefinedOr(h.messages.get("9101")),
      "live message after flip",
    );

    expect(liveAfterFlip.files.has(GistConstants.HISTORY_FILENAME)).toBe(true);

    h.tokenToOriginMsgId.set("tok-unlock-setting", "9101");

    await h.dispatch({
      id: "404",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 5,
      token: "tok-unlock-setting",
      message: h.buildDiscordMessageJson(liveAfterFlip),
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      data: {
        custom_id: ActionLinks.gist.settingModal("9101"),
        components: [
          {
            type: 18,
            label: "Title",
            component: { type: 4, custom_id: "title", value: "Expired Doc" },
          },
          {
            type: 18,
            label: "Extension",
            component: { type: 4, custom_id: "ext", value: "txt" },
          },
          {
            type: 18,
            label: "Edit Deadline",
            component: { type: 3, custom_id: "deadline", values: ["unlimited"] },
          },
        ],
      },
    });

    const unlockPatch = requireOption(
      Option.fromUndefinedOr(h.webhookPatches.find((p) => p.token === "tok-unlock-setting")),
      "unlock setting patch",
    );

    const unlockJson = JSON.stringify(unlockPatch.payload);
    expect(unlockJson).not.toContain("Read-only");
    expect(unlockJson).toContain(
      `"label":"Update","disabled":false,"type":2,"style":1,"custom_id":"${ActionLinks.gist.updateButton()}"`,
    );

    await h.dispatch({
      id: "405",
      application_id: h.env.DISCORD_APPLICATION_ID,
      type: 3,
      token: "tok-meta-check",
      version: 1,
      channel_id: "200",
      context: 2,
      authorizing_integration_owners: { "1": "1001" },
      user: aliceUser,
      message: h.buildDiscordMessageJson(noDlMsg),
      data: {
        custom_id: ActionLinks.gist.toolSelect(),
        component_type: 3,
        values: ["meta"],
      },
    });

    const metaPatch = requireOption(
      Option.fromUndefinedOr(h.webhookPatches.find((p) => p.token === "tok-meta-check")),
      "metadata patch",
    );

    const metaJson = JSON.stringify(metaPatch.payload);
    expect(metaJson).toContain("**Created:** <@1001> `alice@1001` at <t:");
    expect(metaJson).toContain("**Last Updated:** <@1001> `alice@1001` at <t:");
    expect(metaJson).toContain("**Top Contributors:**");
  });
});
