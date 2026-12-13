import {
  Array as Arr,
  Data,
  Duration,
  Effect,
  Option,
  Predicate,
  Schema,
  type Types,
} from "effect";
import { ComponentType } from "effecord/model/message";
import {
  CreateInteractionResponseBody,
  EditMessageBody,
  EditWebhookMessageBody,
  ExecuteWebhookBody,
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

export interface MessageAttachmentSummary {
  readonly id: string | bigint;
  readonly filename: string;
  readonly url: string;
}

export interface MessageFileComponentSummary {
  readonly type: typeof ComponentType.enums.File;
  readonly name?: string;
  readonly file: {
    readonly url: string;
    readonly attachmentId?: string | bigint;
  };
}

export interface MessageContainerComponentSummary {
  readonly type: typeof ComponentType.enums.Container;
  readonly components: ReadonlyArray<MessageComponentSummary>;
}

export type MessageComponentSummary =
  | MessageFileComponentSummary
  | MessageContainerComponentSummary
  | { readonly type: number | string };

export interface MessageWithFiles {
  readonly attachments: ReadonlyArray<MessageAttachmentSummary>;
  readonly components?: ReadonlyArray<MessageComponentSummary>;
}

interface DiscordApiErrorPayload {
  readonly code?: number;
  readonly message?: string;
  readonly retryAfter?: number;
}

const encodeResponseBodyJson = Schema.encodeEffect(
  Schema.fromJsonString(CreateInteractionResponseBody),
);

const encodeEditMessageBodyJson = Schema.encodeEffect(Schema.fromJsonString(EditMessageBody));

const encodeEditWebhookMessageBodyJson = Schema.encodeEffect(
  Schema.fromJsonString(EditWebhookMessageBody),
);

const encodeExecuteWebhookBodyJson = Schema.encodeEffect(Schema.fromJsonString(ExecuteWebhookBody));

const resolveApiBase = (override?: string): string =>
  Option.fromUndefinedOr(override).pipe(
    Option.filter((v) => v.length > 0),
    Option.getOrElse(() => DiscordConstants.API_BASE_DEFAULT),
  );

const parseApiErrorPayload = (rawBody: string): DiscordApiErrorPayload => {
  try {
    const parsed: unknown = JSON.parse(rawBody);

    if (!Predicate.isObject(parsed)) {
      return {};
    }

    const payload: Types.Mutable<DiscordApiErrorPayload> = {};

    if (Predicate.isNumber(parsed.code)) {
      payload.code = parsed.code;
    }

    if (Predicate.isString(parsed.message)) {
      payload.message = parsed.message;
    }

    if (Predicate.isNumber(parsed.retry_after)) {
      payload.retryAfter = parsed.retry_after;
    }

    return payload;
  } catch {
    return {};
  }
};

const isStringOrBigInt = (value: unknown): value is string | bigint =>
  Predicate.isString(value) || Predicate.isBigInt(value);

const isFileComponent = (value: unknown): value is MessageFileComponentSummary =>
  Predicate.isObject(value) &&
  value.type === ComponentType.enums.File &&
  Predicate.isObject(value.file) &&
  Predicate.isString(value.file.url);

const isContainerComponent = (value: unknown): value is MessageContainerComponentSummary =>
  Predicate.isObject(value) &&
  value.type === ComponentType.enums.Container &&
  Array.isArray(value.components);

interface RawDiscordFileComponent {
  readonly type: typeof ComponentType.enums.File;
  readonly name?: string;
  readonly file: {
    readonly url: string;
    readonly attachment_id?: string | bigint;
    readonly attachmentId?: string | bigint;
  };
}

interface RawDiscordContainerComponent {
  readonly type: typeof ComponentType.enums.Container;
  readonly components: ReadonlyArray<RawDiscordFileComponent | RawDiscordContainerComponent>;
}

const isRawAttachment = (value: unknown): value is MessageAttachmentSummary =>
  Predicate.isObject(value) &&
  isStringOrBigInt(value.id) &&
  Predicate.isString(value.filename) &&
  Predicate.isString(value.url);

const isRawFileComponent = (value: unknown): value is RawDiscordFileComponent =>
  Predicate.isObject(value) &&
  value.type === ComponentType.enums.File &&
  (value.name === undefined || Predicate.isString(value.name)) &&
  Predicate.isObject(value.file) &&
  Predicate.isString(value.file.url) &&
  (value.file.attachment_id === undefined || isStringOrBigInt(value.file.attachment_id)) &&
  (value.file.attachmentId === undefined || isStringOrBigInt(value.file.attachmentId));

const isRawContainerComponent = (value: unknown): value is RawDiscordContainerComponent =>
  Predicate.isObject(value) &&
  value.type === ComponentType.enums.Container &&
  Array.isArray(value.components);

const normalizeRawFileComponent = (raw: RawDiscordFileComponent): MessageFileComponentSummary => {
  const file: Types.Mutable<MessageFileComponentSummary["file"]> = {
    url: raw.file.url,
  };

  const attachmentId = raw.file.attachment_id ?? raw.file.attachmentId;

  if (attachmentId !== undefined) {
    file.attachmentId = attachmentId;
  }

  const summary: Types.Mutable<MessageFileComponentSummary> = {
    type: ComponentType.enums.File,
    file,
  };

  if (raw.name !== undefined) {
    summary.name = raw.name;
  }

  return summary;
};

const normalizeRawContainer = (
  raw: RawDiscordContainerComponent,
): MessageContainerComponentSummary => {
  const nested: Array<MessageComponentSummary> = [];

  for (const child of raw.components) {
    if (isRawFileComponent(child)) {
      nested.push(normalizeRawFileComponent(child));
    } else if (isRawContainerComponent(child)) {
      nested.push(normalizeRawContainer(child));
    }
  }

  return {
    type: ComponentType.enums.Container,
    components: nested,
  };
};

const parseMessageWithFilesJson = (
  rawBody: string,
  route: string,
): Effect.Effect<MessageWithFiles, DiscordHttpError> =>
  Effect.try({
    try: (): Option.Option<MessageWithFiles> => {
      const parsed: unknown = JSON.parse(rawBody);

      if (!Predicate.isObject(parsed)) {
        return Option.none();
      }

      const attachments: Array<MessageAttachmentSummary> = [];

      if (Array.isArray(parsed.attachments)) {
        for (const item of parsed.attachments) {
          if (isRawAttachment(item)) {
            attachments.push({
              id: item.id,
              filename: item.filename,
              url: item.url,
            });
          }
        }
      }

      if (!Array.isArray(parsed.components)) {
        return Option.some({ attachments });
      }

      const components: Array<MessageComponentSummary> = [];

      for (const item of parsed.components) {
        if (isRawFileComponent(item)) {
          components.push(normalizeRawFileComponent(item));
        } else if (isRawContainerComponent(item)) {
          components.push(normalizeRawContainer(item));
        }
      }

      return Option.some({ attachments, components });
    },
    catch: (cause) =>
      new DiscordHttpError({
        status: DiscordConstants.STATUS_OK,
        body: Predicate.isError(cause) ? cause.message : String(cause),
        route,
      }),
  }).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () =>
          Effect.fail(
            new DiscordHttpError({
              status: DiscordConstants.STATUS_OK,
              body: "Invalid Discord message payload",
              route,
            }),
          ),
        onSome: Effect.succeed,
      }),
    ),
  );

const parseRetryAfterMs = (response: Response, payload: DiscordApiErrorPayload): number => {
  if (payload.retryAfter !== undefined && Number.isFinite(payload.retryAfter)) {
    return Math.min(
      Math.max(0, Math.ceil(payload.retryAfter * 1000)),
      DiscordConstants.MAX_RETRY_AFTER_MS,
    );
  }

  const header = response.headers.get("retry-after");

  if (header !== null) {
    const parsed = Number(header);

    if (Number.isFinite(parsed)) {
      return Math.min(Math.max(0, Math.ceil(parsed * 1000)), DiscordConstants.MAX_RETRY_AFTER_MS);
    }
  }

  return DiscordConstants.FALLBACK_RETRY_AFTER_MS;
};

const parseAttachmentIdFromUrl = (url: string): Option.Option<string> => {
  const match = /\/attachments\/\d+\/(\d+)\//u.exec(url);

  return Option.fromNullishOr(match).pipe(
    Option.flatMap((groups) => Option.fromNullishOr(groups[1])),
  );
};

const findFileInComponents = (
  components: ReadonlyArray<MessageComponentSummary>,
  expectedName: string,
): Option.Option<ExtractedAttachment> =>
  Arr.findFirst(components, (component) => {
    if (isFileComponent(component) && component.file.url.startsWith("https://")) {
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

    if (isContainerComponent(component)) {
      return findFileInComponents(component.components, expectedName);
    }

    return Option.none();
  });

const extractFileAttachment = (
  message: MessageWithFiles,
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

interface AttachmentMetadataEntry {
  readonly id: string | number;
  readonly filename?: string;
  readonly description?: string;
}

const isAttachmentMetadataEntry = (value: unknown): value is AttachmentMetadataEntry =>
  Predicate.isObject(value) && (Predicate.isString(value.id) || Predicate.isNumber(value.id));

const buildUploadedAttachments = (
  uploads: ReadonlyArray<UploadFile>,
): ReadonlyArray<AttachmentMetadataEntry> =>
  uploads.map(({ filename, description }, id) =>
    Option.match(Option.fromUndefinedOr(description), {
      onNone: () => ({ id, filename }),
      onSome: (value) => ({ id, filename, description: value }),
    }),
  );

const injectUploadedAttachments = (
  payloadJson: string,
  uploads: ReadonlyArray<UploadFile>,
): string => {
  const parsed: unknown = JSON.parse(payloadJson);

  if (!Predicate.isObject(parsed)) {
    return payloadJson;
  }

  const existing: Array<AttachmentMetadataEntry> = [];

  if (Array.isArray(parsed.attachments)) {
    for (const item of parsed.attachments) {
      if (isAttachmentMetadataEntry(item)) {
        existing.push(item);
      }
    }
  }

  const uploaded = buildUploadedAttachments(uploads);

  return JSON.stringify({
    ...parsed,
    attachments: [...existing, ...uploaded],
  });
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

const executeFetch = (params: {
  readonly url: string;
  readonly method: "GET" | "PATCH" | "POST";
  readonly route: string;
  readonly botToken?: string;
  readonly payloadJson?: string;
  readonly files?: ReadonlyArray<UploadFile>;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Response, DiscordHttpError | WebhookExpiredError> => {
  const fetchFn = params.fetcher ?? fetch;
  const webhookRoute = params.botToken === undefined;

  return Effect.gen(function* () {
    for (let attempt = 0; attempt <= DiscordConstants.MAX_RATE_LIMIT_RETRIES; attempt += 1) {
      const headers = new Headers();

      if (params.botToken !== undefined) {
        headers.set("authorization", `Bot ${params.botToken}`);
      }

      let body: FormData | string | undefined = undefined;

      if (params.payloadJson !== undefined) {
        if (params.files !== undefined && params.files.length > 0) {
          body = buildMultipartForm(
            injectUploadedAttachments(params.payloadJson, params.files),
            params.files,
          );
        } else {
          headers.set("content-type", DiscordConstants.CONTENT_TYPE_JSON);
          body = params.payloadJson;
        }
      }

      const init: RequestInit =
        body !== undefined
          ? { method: params.method, headers, body }
          : { method: params.method, headers };

      const response = yield* Effect.tryPromise({
        try: () => fetchFn(params.url, init),
        catch: (cause) =>
          new DiscordHttpError({
            status: 0,
            body: Predicate.isError(cause) ? cause.message : String(cause),
            route: params.route,
          }),
      }).pipe(
        Effect.tapError((err) =>
          Effect.logError("Discord REST transport error", {
            route: params.route,
            message: err.body,
          }),
        ),
      );

      if (response.ok) {
        return response;
      }

      const rawBody = yield* Effect.tryPromise({
        try: () => response.text(),
        catch: () => "",
      }).pipe(Effect.orElseSucceed(() => ""));

      const errorPayload = parseApiErrorPayload(rawBody);

      if (
        response.status === DiscordConstants.STATUS_TOO_MANY_REQUESTS &&
        attempt < DiscordConstants.MAX_RATE_LIMIT_RETRIES
      ) {
        const delayMs = parseRetryAfterMs(response, errorPayload);
        yield* Effect.sleep(Duration.millis(delayMs));
        continue;
      }

      const isExpired =
        webhookRoute &&
        (response.status === DiscordConstants.STATUS_NOT_FOUND ||
          errorPayload.code === DiscordConstants.DISCORD_ERROR_UNKNOWN_WEBHOOK);

      const errorMessage = errorPayload.message ?? rawBody;

      const details = {
        route: params.route,
        method: params.method,
        status: response.status,
        code: errorPayload.code,
        message: errorMessage,
      };

      if (isExpired) {
        yield* Effect.logWarning("Discord webhook expired", details);

        return yield* new WebhookExpiredError({
          status: response.status,
          body: errorMessage,
          route: params.route,
        });
      }

      yield* Effect.logError("Discord API error", details);

      return yield* new DiscordHttpError({
        status: response.status,
        body: errorMessage,
        route: params.route,
      });
    }

    return yield* new DiscordHttpError({
      status: DiscordConstants.STATUS_TOO_MANY_REQUESTS,
      body: "Rate limit retries exhausted",
      route: params.route,
    });
  });
};

const readMessageResponse = (
  response: Response,
  route: string,
): Effect.Effect<MessageWithFiles, DiscordHttpError> =>
  Effect.tryPromise({
    try: () => response.text(),
    catch: (cause) =>
      new DiscordHttpError({
        status: response.status,
        body: Predicate.isError(cause) ? cause.message : String(cause),
        route,
      }),
  }).pipe(Effect.flatMap((text) => parseMessageWithFilesJson(text, route)));

const drainResponse = (response: Response): Effect.Effect<void> =>
  Effect.tryPromise({
    try: async () => {
      if (response.body !== null) {
        await response.body.cancel();
      }
    },
    catch: () => undefined,
  }).pipe(Effect.orElseSucceed(() => undefined));

const getMessage = (params: {
  readonly apiBase?: string;
  readonly botToken: string;
  readonly channelId: string;
  readonly messageId: string;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<MessageWithFiles, DiscordHttpError> => {
  const baseUrl = resolveApiBase(params.apiBase);
  const route = `GET /channels/${params.channelId}/messages/${params.messageId}`;
  const url = `${baseUrl}/channels/${params.channelId}/messages/${params.messageId}`;

  return executeFetch({
    url,
    method: "GET",
    route,
    botToken: params.botToken,
    fetcher: params.fetcher,
  }).pipe(
    Effect.flatMap((response) => readMessageResponse(response, route)),
    Effect.catchTag("WebhookExpiredError", (err) =>
      Effect.fail(
        new DiscordHttpError({
          status: err.status,
          body: err.body,
          route: err.route,
        }),
      ),
    ),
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
}): Effect.Effect<MessageWithFiles, DiscordHttpError | Schema.SchemaError> => {
  const baseUrl = resolveApiBase(params.apiBase);
  const route = `PATCH /channels/${params.channelId}/messages/${params.messageId}`;
  const url = `${baseUrl}/channels/${params.channelId}/messages/${params.messageId}`;

  return encodeEditMessageBodyJson(params.body).pipe(
    Effect.tapError((err) =>
      Effect.logError("Discord REST schema error", { route, message: err.message }),
    ),
    Effect.flatMap((payloadJson) =>
      executeFetch({
        url,
        method: "PATCH",
        route,
        botToken: params.botToken,
        payloadJson,
        files: params.files,
        fetcher: params.fetcher,
      }),
    ),
    Effect.flatMap((response) => readMessageResponse(response, route)),
    Effect.catchTag("WebhookExpiredError", (err) =>
      Effect.fail(
        new DiscordHttpError({
          status: err.status,
          body: err.body,
          route: err.route,
        }),
      ),
    ),
  );
};

const getOriginalMessage = (params: {
  readonly apiBase?: string;
  readonly applicationId: string;
  readonly interactionToken: string;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<MessageWithFiles, WebhookExpiredError | DiscordHttpError> => {
  const baseUrl = resolveApiBase(params.apiBase);
  const route = "GET /webhooks/@original";
  const url = `${baseUrl}/webhooks/${params.applicationId}/${params.interactionToken}/messages/@original`;

  return executeFetch({
    url,
    method: "GET",
    route,
    fetcher: params.fetcher,
  }).pipe(Effect.flatMap((response) => readMessageResponse(response, route)));
};

const patchOriginalMessage = (params: {
  readonly apiBase?: string;
  readonly applicationId: string;
  readonly interactionToken: string;
  readonly body: EditWebhookMessageBody;
  readonly files: ReadonlyArray<UploadFile>;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<
  MessageWithFiles,
  WebhookExpiredError | DiscordHttpError | Schema.SchemaError
> => {
  const baseUrl = resolveApiBase(params.apiBase);
  const route = "PATCH /webhooks/@original";
  const url = `${baseUrl}/webhooks/${params.applicationId}/${params.interactionToken}/messages/@original`;

  return encodeEditWebhookMessageBodyJson(params.body).pipe(
    Effect.tapError((err) =>
      Effect.logError("Discord REST schema error", { route, message: err.message }),
    ),
    Effect.flatMap((payloadJson) =>
      executeFetch({
        url,
        method: "PATCH",
        route,
        payloadJson,
        files: params.files,
        fetcher: params.fetcher,
      }),
    ),
    Effect.flatMap((response) => readMessageResponse(response, route)),
  );
};

const editOriginalResponse = (params: {
  readonly apiBase?: string;
  readonly applicationId: string;
  readonly interactionToken: string;
  readonly body: EditWebhookMessageBody;
  readonly files?: ReadonlyArray<UploadFile>;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<void, WebhookExpiredError | DiscordHttpError | Schema.SchemaError> => {
  const baseUrl = resolveApiBase(params.apiBase);
  const route = "PATCH /webhooks/@original";
  const url = `${baseUrl}/webhooks/${params.applicationId}/${params.interactionToken}/messages/@original`;

  return encodeEditWebhookMessageBodyJson(params.body).pipe(
    Effect.tapError((err) =>
      Effect.logError("Discord REST schema error", { route, message: err.message }),
    ),
    Effect.flatMap((payloadJson) =>
      executeFetch({
        url,
        method: "PATCH",
        route,
        payloadJson,
        files: params.files,
        fetcher: params.fetcher,
      }),
    ),
    Effect.flatMap(drainResponse),
  );
};

const createFollowupMessage = (params: {
  readonly apiBase?: string;
  readonly applicationId: string;
  readonly interactionToken: string;
  readonly body: ExecuteWebhookBody;
  readonly files?: ReadonlyArray<UploadFile>;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<void, WebhookExpiredError | DiscordHttpError | Schema.SchemaError> => {
  const baseUrl = resolveApiBase(params.apiBase);
  const route = "POST /webhooks/followup";
  const url = `${baseUrl}/webhooks/${params.applicationId}/${params.interactionToken}`;

  return encodeExecuteWebhookBodyJson(params.body).pipe(
    Effect.tapError((err) =>
      Effect.logError("Discord REST schema error", { route, message: err.message }),
    ),
    Effect.flatMap((payloadJson) =>
      executeFetch({
        url,
        method: "POST",
        route,
        payloadJson,
        files: params.files,
        fetcher: params.fetcher,
      }),
    ),
    Effect.flatMap(drainResponse),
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
