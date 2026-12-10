import { Array as Arr, Data, Effect, Layer, Option, Predicate, Redacted, Schema } from "effect";
import { FetchHttpClient, type HttpBody } from "effect/http";
import { ApplicationId } from "effecord/model/application";
import { ChannelId } from "effecord/model/channel";
import { InteractionToken } from "effecord/model/interaction";
import { ComponentType, type Message, MessageId } from "effecord/model/message";
import {
  CreateInteractionResponseBody,
  DiscordApiError,
  DiscordRest,
  type EditMessageBody,
  type EditWebhookMessageBody,
  type ExecuteWebhookBody,
  type InvalidGlobalRateLimitError,
  type InvalidRequestLimitError,
  type InvalidRestOptionsError,
  type RestExecutionError,
  type UploadFile,
} from "effecord/rest";
import { DiscordConstants } from "./constants";

export class DiscordHttpError extends Data.TaggedError("DiscordHttpError")<{
  readonly status: number;
  readonly body: string;
  readonly route: string;
}> {}

export class WebhookExpiredError extends Data.TaggedError("WebhookExpiredError")<{
  readonly status: number;
  readonly body: string;
  readonly route: string;
}> {}

export interface ExtractedAttachment {
  readonly url: string;
  readonly attachmentId: Option.Option<string>;
  readonly filename: string;
}

export interface MultipartInteractionReply {
  readonly body: CreateInteractionResponseBody;
  readonly files: ReadonlyArray<UploadFile>;
}

const encodeResponseBodyJson = Schema.encodeEffect(
  Schema.fromJsonString(CreateInteractionResponseBody),
);

const decodeChannelId = Schema.decodeUnknownEffect(ChannelId);
const decodeMessageId = Schema.decodeUnknownEffect(MessageId);
const decodeApplicationId = Schema.decodeUnknownEffect(ApplicationId);
const decodeInteractionToken = Schema.decodeUnknownEffect(InteractionToken);

const resolveApiBase = (override?: string): string =>
  Option.fromUndefinedOr(override).pipe(
    Option.filter((v) => v.length > 0),
    Option.getOrElse(() => DiscordConstants.API_BASE_DEFAULT),
  );

const makeRestLayer = (params: {
  readonly apiBase?: string;
  readonly botToken?: string;
  readonly fetcher?: typeof fetch;
}) => {
  const baseUrl = resolveApiBase(params.apiBase);
  const token = Redacted.make(Option.getOrElse(Option.fromUndefinedOr(params.botToken), () => ""));

  const httpLayer = Option.match(Option.fromUndefinedOr(params.fetcher), {
    onNone: () => FetchHttpClient.layer,
    onSome: (customFetch) =>
      FetchHttpClient.layer.pipe(Layer.provide(Layer.succeed(FetchHttpClient.Fetch, customFetch))),
  });

  return DiscordRest.layer(token, { baseUrl }).pipe(Layer.provide(httpLayer));
};

type DiscordLayerError =
  | RestExecutionError
  | HttpBody.HttpBodyError
  | InvalidRestOptionsError
  | InvalidGlobalRateLimitError
  | InvalidRequestLimitError
  | Schema.SchemaError;

const isWebhookExpiredApiError = (error: DiscordApiError): boolean =>
  error.status === DiscordConstants.STATUS_NOT_FOUND ||
  error.body.code === DiscordConstants.DISCORD_ERROR_UNKNOWN_WEBHOOK;

const logRestError = (
  route: string,
  err: DiscordLayerError,
  webhookRoute: boolean,
): Effect.Effect<void> => {
  if (err instanceof DiscordApiError) {
    const details = {
      route,
      method: err.method,
      endpointRoute: err.route,
      status: err.status,
      code: err.body.code,
      message: err.body.message,
      errors: err.body.errors,
    };

    return webhookRoute && isWebhookExpiredApiError(err)
      ? Effect.logWarning("Discord webhook expired", details)
      : Effect.logError("Discord API error", details);
  }

  if (Schema.isSchemaError(err)) {
    return Effect.logError("Discord REST schema error", {
      route,
      message: err.message,
    });
  }

  return Effect.logError("Discord REST transport error", {
    route,
    message: Predicate.isError(err) ? err.message : String(err),
  });
};

const mapBotRestError = (
  route: string,
  err: DiscordLayerError,
): DiscordHttpError | Schema.SchemaError => {
  if (Schema.isSchemaError(err)) {
    return err;
  }

  if (err instanceof DiscordApiError) {
    return new DiscordHttpError({
      status: err.status,
      body: err.body.message,
      route,
    });
  }

  const message = Predicate.isError(err) ? err.message : String(err);

  return new DiscordHttpError({
    status: 0,
    body: message,
    route,
  });
};

const mapWebhookRestError = (
  route: string,
  err: DiscordLayerError,
): WebhookExpiredError | DiscordHttpError | Schema.SchemaError => {
  if (err instanceof DiscordApiError && isWebhookExpiredApiError(err)) {
    return new WebhookExpiredError({
      status: err.status,
      body: err.body.message,
      route,
    });
  }

  return mapBotRestError(route, err);
};

const parseAttachmentIdFromUrl = (url: string): Option.Option<string> => {
  const match = /\/attachments\/\d+\/(\d+)\//u.exec(url);

  return Option.fromNullishOr(match).pipe(
    Option.flatMap((groups) => Option.fromNullishOr(groups[1])),
  );
};

type MessageComponent = NonNullable<Message["components"]>[number];

type MessageContainerChild = Extract<
  MessageComponent,
  { readonly type: typeof ComponentType.enums.Container }
>["components"][number];

const findFileInContainerChildren = (
  children: ReadonlyArray<MessageContainerChild>,
  expectedName: string,
): Option.Option<ExtractedAttachment> =>
  Arr.findFirst(children, (child) => {
    if (child.type !== ComponentType.enums.File || !child.file.url.startsWith("https://")) {
      return Option.none();
    }

    const nameMatch = Option.fromUndefinedOr(child.name).pipe(
      Option.map((n) => n === expectedName),
      Option.getOrElse(() => child.file.url.includes(expectedName)),
    );

    if (!nameMatch) {
      return Option.none();
    }

    const attachmentId = Option.fromUndefinedOr(child.file.attachmentId).pipe(
      Option.map((id) => String(id)),
      Option.orElse(() => parseAttachmentIdFromUrl(child.file.url)),
    );

    return Option.some({
      url: child.file.url,
      attachmentId,
      filename: Option.getOrElse(Option.fromUndefinedOr(child.name), () => expectedName),
    });
  });

const findFileInComponents = (
  components: NonNullable<Message["components"]>,
  expectedName: string,
): Option.Option<ExtractedAttachment> =>
  Arr.findFirst(components, (component) => {
    if (component.type === ComponentType.enums.File && component.file.url.startsWith("https://")) {
      const matches = Option.fromUndefinedOr(component.name).pipe(
        Option.map((n) => n === expectedName),
        Option.getOrElse(() => component.file.url.includes(expectedName)),
      );

      if (!matches) {
        return Option.none();
      }

      const attachmentId = Option.fromUndefinedOr(component.file.attachmentId).pipe(
        Option.map((id) => String(id)),
        Option.orElse(() => parseAttachmentIdFromUrl(component.file.url)),
      );

      return Option.some({
        url: component.file.url,
        attachmentId,
        filename: Option.getOrElse(Option.fromUndefinedOr(component.name), () => expectedName),
      });
    }

    if (component.type === ComponentType.enums.Container) {
      return findFileInContainerChildren(component.components, expectedName);
    }

    return Option.none();
  });

const extractFileAttachment = (
  message: Message,
  expectedName: string,
): Option.Option<ExtractedAttachment> => {
  const fromComponents = Option.fromUndefinedOr(message.components).pipe(
    Option.flatMap((comps) => findFileInComponents(comps, expectedName)),
  );

  return Option.orElse(fromComponents, () =>
    Arr.findFirst(message.attachments, (att) =>
      att.filename === expectedName
        ? Option.some({
            url: att.url,
            attachmentId: Option.some(String(att.id)),
            filename: att.filename,
          })
        : Option.none(),
    ),
  );
};

const buildMultipartForm = (payloadJson: string, files: ReadonlyArray<UploadFile>): FormData => {
  const form = new FormData();
  form.set("payload_json", payloadJson);

  for (const [idx, upload] of files.entries()) {
    form.set(`files[${idx}]`, upload.data, upload.filename);
  }

  return form;
};

const toUploadBlob = (bytes: Uint8Array, mimeType: string): Blob => {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);

  return new Blob([copy], { type: mimeType });
};

const makeUploadFile = (
  filename: string,
  bytes: Uint8Array,
  mimeType: string = "application/octet-stream",
): UploadFile => ({
  filename,
  data: toUploadBlob(bytes, mimeType),
});

const jsonResponse = (body: string, status: number = DiscordConstants.STATUS_OK): Response =>
  new Response(body, {
    status,
    headers: { "content-type": DiscordConstants.CONTENT_TYPE_JSON },
  });

const multipartInteractionResponse = (
  reply: MultipartInteractionReply,
): Effect.Effect<Response, Schema.SchemaError> =>
  encodeResponseBodyJson(reply.body).pipe(
    Effect.map((payloadJson) => {
      const form = buildMultipartForm(payloadJson, reply.files);

      return new Response(form, { status: DiscordConstants.STATUS_OK });
    }),
  );

const getMessage = (params: {
  readonly apiBase?: string;
  readonly botToken: string;
  readonly channelId: string;
  readonly messageId: string;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Message, DiscordHttpError | Schema.SchemaError> => {
  const route = `GET /channels/${params.channelId}/messages/${params.messageId}`;

  return Effect.gen(function* () {
    const rest = yield* DiscordRest;
    const channelId = yield* decodeChannelId(params.channelId);
    const messageId = yield* decodeMessageId(params.messageId);

    return yield* rest.messages.get({ channelId, messageId });
  }).pipe(
    Effect.provide(makeRestLayer(params)),
    Effect.tapError((err) => logRestError(route, err, false)),
    Effect.mapError((err) => mapBotRestError(route, err)),
  );
};

const patchMessageMultipart = (params: {
  readonly apiBase?: string;
  readonly botToken: string;
  readonly channelId: string;
  readonly messageId: string;
  readonly body: EditMessageBody;
  readonly files: ReadonlyArray<UploadFile>;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Message, DiscordHttpError | Schema.SchemaError> => {
  const route = `PATCH /channels/${params.channelId}/messages/${params.messageId}`;

  return Effect.gen(function* () {
    const rest = yield* DiscordRest;
    const channelId = yield* decodeChannelId(params.channelId);
    const messageId = yield* decodeMessageId(params.messageId);

    return yield* rest.messages.edit({
      channelId,
      messageId,
      body: params.body,
      files: params.files,
    });
  }).pipe(
    Effect.provide(makeRestLayer(params)),
    Effect.tapError((err) => logRestError(route, err, false)),
    Effect.mapError((err) => mapBotRestError(route, err)),
  );
};

const getOriginalMessage = (params: {
  readonly apiBase?: string;
  readonly applicationId: string;
  readonly interactionToken: string;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Message, WebhookExpiredError | DiscordHttpError | Schema.SchemaError> => {
  const route = "GET /webhooks/@original";

  return Effect.gen(function* () {
    const rest = yield* DiscordRest;
    const applicationId = yield* decodeApplicationId(params.applicationId);
    const token = yield* decodeInteractionToken(params.interactionToken);

    return yield* rest.interactions.getOriginalResponse({ applicationId, token });
  }).pipe(
    Effect.provide(makeRestLayer(params)),
    Effect.tapError((err) => logRestError(route, err, true)),
    Effect.mapError((err) => mapWebhookRestError(route, err)),
  );
};

const patchOriginalMessage = (params: {
  readonly apiBase?: string;
  readonly applicationId: string;
  readonly interactionToken: string;
  readonly body: EditWebhookMessageBody;
  readonly files: ReadonlyArray<UploadFile>;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Message, WebhookExpiredError | DiscordHttpError | Schema.SchemaError> => {
  const route = "PATCH /webhooks/@original";

  return Effect.gen(function* () {
    const rest = yield* DiscordRest;
    const applicationId = yield* decodeApplicationId(params.applicationId);
    const token = yield* decodeInteractionToken(params.interactionToken);

    return yield* rest.interactions.editOriginalResponse({
      applicationId,
      token,
      body: params.body,
      files: params.files,
    });
  }).pipe(
    Effect.provide(makeRestLayer(params)),
    Effect.tapError((err) => logRestError(route, err, true)),
    Effect.mapError((err) => mapWebhookRestError(route, err)),
  );
};

const editOriginalResponse = (params: {
  readonly apiBase?: string;
  readonly applicationId: string;
  readonly interactionToken: string;
  readonly body: EditWebhookMessageBody;
  readonly files?: ReadonlyArray<UploadFile>;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Message, WebhookExpiredError | DiscordHttpError | Schema.SchemaError> => {
  const route = "PATCH /webhooks/@original";

  const filesOpt = Option.fromUndefinedOr(params.files).pipe(
    Option.filter((list) => list.length > 0),
  );

  return Effect.gen(function* () {
    const rest = yield* DiscordRest;
    const applicationId = yield* decodeApplicationId(params.applicationId);
    const token = yield* decodeInteractionToken(params.interactionToken);

    return yield* Option.match(filesOpt, {
      onNone: () =>
        rest.interactions.editOriginalResponse({
          applicationId,
          token,
          body: params.body,
        }),
      onSome: (files) =>
        rest.interactions.editOriginalResponse({
          applicationId,
          token,
          body: params.body,
          files,
        }),
    });
  }).pipe(
    Effect.provide(makeRestLayer(params)),
    Effect.tapError((err) => logRestError(route, err, true)),
    Effect.mapError((err) => mapWebhookRestError(route, err)),
  );
};

const createFollowupMessage = (params: {
  readonly apiBase?: string;
  readonly applicationId: string;
  readonly interactionToken: string;
  readonly body: ExecuteWebhookBody;
  readonly files?: ReadonlyArray<UploadFile>;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Message, WebhookExpiredError | DiscordHttpError | Schema.SchemaError> => {
  const route = "POST /webhooks/followup";

  const filesOpt = Option.fromUndefinedOr(params.files).pipe(
    Option.filter((list) => list.length > 0),
  );

  return Effect.gen(function* () {
    const rest = yield* DiscordRest;
    const applicationId = yield* decodeApplicationId(params.applicationId);
    const token = yield* decodeInteractionToken(params.interactionToken);

    return yield* Option.match(filesOpt, {
      onNone: () =>
        rest.interactions.createFollowup({
          applicationId,
          token,
          body: params.body,
        }),
      onSome: (files) =>
        rest.interactions.createFollowup({
          applicationId,
          token,
          body: params.body,
          files,
        }),
    });
  }).pipe(
    Effect.provide(makeRestLayer(params)),
    Effect.tapError((err) => logRestError(route, err, true)),
    Effect.mapError((err) => mapWebhookRestError(route, err)),
  );
};

export const DiscordClient = {
  extractFileAttachment,
  makeUploadFile,
  buildMultipartForm,
  jsonResponse,
  multipartInteractionResponse,
  getMessage,
  patchMessageMultipart,
  getOriginalMessage,
  patchOriginalMessage,
  editOriginalResponse,
  createFollowupMessage,
  sendFollowupMessage: createFollowupMessage,
} as const;

export type { EditMessageBody, EditWebhookMessageBody, ExecuteWebhookBody, UploadFile };
