import { Effect, Match, Option, Schema } from "effect";
import { parseVerifiedInteraction } from "effecord/interactions";
import {
  type Interaction,
  InteractionCallbackType,
  InteractionType,
} from "effecord/model/interaction";
import { CreateInteractionResponseBody } from "effecord/rest";
import type { WorkerEnv } from "./env";
import { type FeatureModule, type FeatureRegistryInstance, FeatureResponse } from "./registry";
import { DiscordConstants } from "./shared/constants";
import { DiscordClient } from "./shared/discord";

export interface RouterExecutionContext {
  readonly waitUntil: (promise: Promise<unknown>) => void;
}

const encodeResponseBodyJson = Schema.encodeEffect(
  Schema.fromJsonString(CreateInteractionResponseBody),
);

const jsonError = (error: string, status: number): Response =>
  DiscordClient.jsonResponse(JSON.stringify({ error }), status);

const requireHeader = (headers: Headers, name: string): Option.Option<string> =>
  Option.fromNullishOr(headers.get(name)).pipe(Option.filter((v) => v.length > 0));

const resolveFeatureForInteraction = (
  registry: FeatureRegistryInstance,
  interaction: Exclude<Interaction, { readonly type: typeof InteractionType.enums.Ping }>,
): Option.Option<FeatureModule> =>
  Match.value(interaction).pipe(
    Match.when({ type: InteractionType.enums.ApplicationCommand }, (cmd) =>
      registry.findByCommand(cmd.data.name),
    ),
    Match.when({ type: InteractionType.enums.ApplicationCommandAutocomplete }, (auto) =>
      registry.findByCommand(auto.data.name),
    ),
    Match.when({ type: InteractionType.enums.MessageComponent }, (comp) =>
      registry.findByCustomId(comp.data.customId),
    ),
    Match.when({ type: InteractionType.enums.ModalSubmit }, (modal) =>
      registry.findByCustomId(modal.data.customId),
    ),
    Match.exhaustive,
  );

const serializeFeatureResponse = (
  result: FeatureResponse,
  executionCtx: Option.Option<RouterExecutionContext>,
): Effect.Effect<Response, Schema.SchemaError> =>
  FeatureResponse.$match(result, {
    Json: ({ body }) =>
      encodeResponseBodyJson(body).pipe(
        Effect.map((encoded) => DiscordClient.jsonResponse(encoded, DiscordConstants.STATUS_OK)),
      ),
    Multipart: ({ body, files }) => DiscordClient.multipartInteractionResponse({ body, files }),
    Deferred: ({ ack, followup }) =>
      encodeResponseBodyJson(ack).pipe(
        Effect.tap(() =>
          Effect.sync(() => {
            const safeFollowup = followup.pipe(
              Effect.catch((err) => Effect.logError("Deferred interaction error", err)),
              Effect.catchDefect((defect) =>
                Effect.logError("Deferred interaction defect", defect),
              ),
            );

            const task = Effect.runPromise(safeFollowup);
            Option.match(executionCtx, {
              onNone: () => {
                void task;
              },
              onSome: (ctx) => {
                ctx.waitUntil(task);
              },
            });
          }),
        ),
        Effect.map((encoded) => DiscordClient.jsonResponse(encoded, DiscordConstants.STATUS_OK)),
      ),
  });

const dispatchInteraction = (
  registry: FeatureRegistryInstance,
  interaction: Interaction,
  env: WorkerEnv,
  executionCtx: Option.Option<RouterExecutionContext>,
  fetcher?: typeof fetch,
): Effect.Effect<Response> =>
  Match.value(interaction).pipe(
    Match.when({ type: InteractionType.enums.Ping }, () =>
      encodeResponseBodyJson({ type: InteractionCallbackType.enums.Pong }).pipe(
        Effect.map((encoded) => DiscordClient.jsonResponse(encoded, DiscordConstants.STATUS_OK)),
        Effect.orElseSucceed(() =>
          jsonError("Internal Server Error", DiscordConstants.STATUS_INTERNAL_ERROR),
        ),
      ),
    ),
    Match.orElse((nonPing) =>
      Option.match(resolveFeatureForInteraction(registry, nonPing), {
        onNone: () =>
          Effect.succeed(jsonError("Interaction not found", DiscordConstants.STATUS_NOT_FOUND)),
        onSome: (feature) =>
          feature.handle({ env, interaction: nonPing, fetcher }).pipe(
            Effect.flatMap((result) => serializeFeatureResponse(result, executionCtx)),
            Effect.catch((err) =>
              Effect.logError("Feature handler error", err).pipe(
                Effect.as(
                  jsonError("Internal Server Error", DiscordConstants.STATUS_INTERNAL_ERROR),
                ),
              ),
            ),
          ),
      }),
    ),
  );

const handleRequest = (
  registry: FeatureRegistryInstance,
  request: Request,
  env: WorkerEnv,
  executionCtx?: RouterExecutionContext,
  fetcher?: typeof fetch,
): Effect.Effect<Response> =>
  Effect.gen(function* () {
    if (request.method.toUpperCase() !== "POST") {
      return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
        status: DiscordConstants.STATUS_METHOD_NOT_ALLOWED,
        headers: {
          "content-type": DiscordConstants.CONTENT_TYPE_JSON,
          allow: "POST",
        },
      });
    }

    const headersOpt = Option.all({
      signature: requireHeader(request.headers, DiscordConstants.SIGNATURE_HEADER),
      timestamp: requireHeader(request.headers, DiscordConstants.TIMESTAMP_HEADER),
    });

    if (Option.isNone(headersOpt)) {
      return jsonError("Unauthorized", DiscordConstants.STATUS_UNAUTHORIZED);
    }

    const rawBody = yield* Effect.tryPromise({
      try: async () => new Uint8Array(await request.arrayBuffer()),
      catch: () => "BodyReadError" as const,
    }).pipe(Effect.option);

    if (Option.isNone(rawBody)) {
      return jsonError("Bad Request", DiscordConstants.STATUS_BAD_REQUEST);
    }

    const verified = yield* parseVerifiedInteraction({
      publicKey: env.DISCORD_PUBLIC_KEY,
      signature: headersOpt.value.signature,
      timestamp: headersOpt.value.timestamp,
      rawBody: rawBody.value,
    }).pipe(
      Effect.match({
        onFailure: (err) => ({ ok: false as const, err }),
        onSuccess: (interaction) => ({ ok: true as const, interaction }),
      }),
    );

    if (!verified.ok) {
      return yield* Match.value(verified.err).pipe(
        Match.tagsExhaustive({
          InteractionVerificationError: () =>
            Effect.succeed(jsonError("Unauthorized", DiscordConstants.STATUS_UNAUTHORIZED)),
          SchemaError: (schemaErr) =>
            Effect.logError("Interaction schema decode failed", {
              message: schemaErr.message,
            }).pipe(
              Effect.as(
                jsonError("Invalid interaction payload", DiscordConstants.STATUS_BAD_REQUEST),
              ),
            ),
        }),
      );
    }

    return yield* dispatchInteraction(
      registry,
      verified.interaction,
      env,
      Option.fromUndefinedOr(executionCtx),
      fetcher,
    );
  });

export const BotRouter = {
  handleRequest,
  dispatchInteraction,
} as const;
