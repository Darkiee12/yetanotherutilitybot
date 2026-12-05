import { Array as Arr, Data, Effect, Option, Schema } from "effect";
import {
  ComponentType,
  type ContainerChildComponent,
  Message,
  type MessageComponent,
} from "effecord/model/message";
import {
  CreateInteractionResponseBody,
  type EditMessageBody,
  type EditWebhookMessageBody,
  type ExecuteWebhookBody,
  Multipart,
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

const DiscordErrorBodySchema = Schema.fromJsonString(
  Schema.Struct({
    code: Schema.Finite,
  }),
);

const decodeDiscordErrorBody = Schema.decodeUnknownOption(DiscordErrorBodySchema);

const encodeResponseBodyJson = Schema.encodeEffect(
  Schema.fromJsonString(CreateInteractionResponseBody),
);

const decodeMessageJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Message));

const isWebhookExpiredError = (error: DiscordHttpError): boolean => {
  if (error.status === DiscordConstants.STATUS_NOT_FOUND) {
    return true;
  }

  return Option.exists(
    decodeDiscordErrorBody(error.body),
    (parsed) => parsed.code === DiscordConstants.DISCORD_ERROR_UNKNOWN_WEBHOOK,
  );
};

const mapWebhookError = (error: DiscordHttpError): DiscordHttpError | WebhookExpiredError =>
  isWebhookExpiredError(error)
    ? new WebhookExpiredError({
        status: error.status,
        body: error.body,
        route: error.route,
      })
    : error;

const parseAttachmentIdFromUrl = (url: string): Option.Option<string> => {
  const match = /\/attachments\/\d+\/(\d+)\//u.exec(url);

  return Option.fromNullishOr(match).pipe(
    Option.flatMap((groups) => Option.fromNullishOr(groups[1])),
  );
};

const findFileInContainerChildren = (
  children: ReadonlyArray<ContainerChildComponent>,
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
  components: ReadonlyArray<MessageComponent>,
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

const parseRetryAfterMs = (response: Response): number => {
  const header = Option.fromNullishOr(response.headers.get("retry-after"));

  return Option.match(header, {
    onNone: () => DiscordConstants.FALLBACK_RETRY_AFTER_MS,
    onSome: (raw) => {
      const parsed = Number.parseFloat(raw);

      if (!Number.isFinite(parsed) || parsed <= 0) {
        return DiscordConstants.FALLBACK_RETRY_AFTER_MS;
      }

      return Math.min(Math.ceil(parsed * 1000), DiscordConstants.MAX_RETRY_AFTER_MS);
    },
  });
};

const sleepMs = (ms: number): Effect.Effect<void> =>
  Effect.promise(
    () =>
      new Promise((resolve) => {
        setTimeout(resolve, ms);
      }),
  );

const fetchWithRateLimitRetry = (
  url: string,
  init: RequestInit,
  route: string,
  fetcher: typeof fetch = globalThis.fetch,
): Effect.Effect<Response, DiscordHttpError> => {
  const attempt = (remaining: number): Effect.Effect<Response, DiscordHttpError> =>
    Effect.tryPromise({
      try: () => fetcher(url, init),
      catch: (err) =>
        new DiscordHttpError({
          status: 0,
          body: String(err),
          route,
        }),
    }).pipe(
      Effect.flatMap((res) => {
        if (res.status === DiscordConstants.STATUS_TOO_MANY_REQUESTS && remaining > 0) {
          const waitMs = parseRetryAfterMs(res);

          return sleepMs(waitMs).pipe(Effect.andThen(attempt(remaining - 1)));
        }

        if (!res.ok) {
          return Effect.tryPromise({
            try: () => res.text(),
            catch: () => "",
          }).pipe(
            Effect.orElseSucceed(() => ""),
            Effect.flatMap((body) =>
              Effect.fail(new DiscordHttpError({ status: res.status, body, route })),
            ),
          );
        }

        return Effect.succeed(res);
      }),
    );

  return attempt(DiscordConstants.MAX_RATE_LIMIT_RETRIES);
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

const resolveApiBase = (override?: string): string =>
  Option.fromUndefinedOr(override).pipe(
    Option.filter((v) => v.length > 0),
    Option.getOrElse(() => DiscordConstants.API_BASE_DEFAULT),
  );

const getMessage = (params: {
  readonly apiBase?: string;
  readonly botToken: string;
  readonly channelId: string;
  readonly messageId: string;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Message, DiscordHttpError | Schema.SchemaError> => {
  const base = resolveApiBase(params.apiBase);
  const route = `GET /channels/${params.channelId}/messages/${params.messageId}`;

  return fetchWithRateLimitRetry(
    `${base}/channels/${params.channelId}/messages/${params.messageId}`,
    {
      method: "GET",
      headers: { authorization: `Bot ${params.botToken}` },
    },
    route,
    params.fetcher,
  ).pipe(
    Effect.flatMap((res) =>
      Effect.tryPromise({
        try: () => res.text(),
        catch: (err) => new DiscordHttpError({ status: res.status, body: String(err), route }),
      }),
    ),
    Effect.flatMap(decodeMessageJson),
  );
};

const patchMessageMultipart = (params: {
  readonly apiBase?: string;
  readonly botToken: string;
  readonly channelId: string;
  readonly messageId: string;
  readonly payloadJson: string;
  readonly files: ReadonlyArray<UploadFile>;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Message, DiscordHttpError | Schema.SchemaError> => {
  const base = resolveApiBase(params.apiBase);
  const route = `PATCH /channels/${params.channelId}/messages/${params.messageId}`;
  const form = buildMultipartForm(params.payloadJson, params.files);

  return fetchWithRateLimitRetry(
    `${base}/channels/${params.channelId}/messages/${params.messageId}`,
    {
      method: "PATCH",
      headers: { authorization: `Bot ${params.botToken}` },
      body: form,
    },
    route,
    params.fetcher,
  ).pipe(
    Effect.flatMap((res) =>
      Effect.tryPromise({
        try: () => res.text(),
        catch: (err) => new DiscordHttpError({ status: res.status, body: String(err), route }),
      }),
    ),
    Effect.flatMap(decodeMessageJson),
  );
};

const getOriginalMessage = (params: {
  readonly apiBase?: string;
  readonly applicationId: string;
  readonly interactionToken: string;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Message, WebhookExpiredError | DiscordHttpError | Schema.SchemaError> => {
  const base = resolveApiBase(params.apiBase);
  const route = "GET /webhooks/@original";
  const url = `${base}/webhooks/${params.applicationId}/${params.interactionToken}/messages/@original`;

  return fetchWithRateLimitRetry(url, { method: "GET" }, route, params.fetcher).pipe(
    Effect.mapError(mapWebhookError),
    Effect.flatMap((res) =>
      Effect.tryPromise({
        try: () => res.text(),
        catch: (err) => new DiscordHttpError({ status: res.status, body: String(err), route }),
      }),
    ),
    Effect.flatMap(decodeMessageJson),
  );
};

const patchOriginalMessage = (params: {
  readonly apiBase?: string;
  readonly applicationId: string;
  readonly interactionToken: string;
  readonly payloadJson: string;
  readonly files: ReadonlyArray<UploadFile>;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Message, WebhookExpiredError | DiscordHttpError | Schema.SchemaError> => {
  const base = resolveApiBase(params.apiBase);
  const route = "PATCH /webhooks/@original";
  const url = `${base}/webhooks/${params.applicationId}/${params.interactionToken}/messages/@original`;
  const form = buildMultipartForm(params.payloadJson, params.files);

  return fetchWithRateLimitRetry(
    url,
    {
      method: "PATCH",
      body: form,
    },
    route,
    params.fetcher,
  ).pipe(
    Effect.mapError(mapWebhookError),
    Effect.flatMap((res) =>
      Effect.tryPromise({
        try: () => res.text(),
        catch: (err) => new DiscordHttpError({ status: res.status, body: String(err), route }),
      }),
    ),
    Effect.flatMap(decodeMessageJson),
  );
};

const editOriginalResponse = (params: {
  readonly apiBase?: string;
  readonly applicationId: string;
  readonly interactionToken: string;
  readonly payloadJson: string;
  readonly files?: ReadonlyArray<UploadFile>;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Response, WebhookExpiredError | DiscordHttpError> => {
  const base = resolveApiBase(params.apiBase);
  const route = "PATCH /webhooks/@original";
  const url = `${base}/webhooks/${params.applicationId}/${params.interactionToken}/messages/@original`;

  const filesOpt = Option.fromUndefinedOr(params.files).pipe(
    Option.filter((list) => list.length > 0),
  );

  const init: RequestInit = Option.match(filesOpt, {
    onNone: () => ({
      method: "PATCH",
      headers: { "content-type": DiscordConstants.CONTENT_TYPE_JSON },
      body: params.payloadJson,
    }),
    onSome: (files) => ({
      method: "PATCH",
      body: buildMultipartForm(params.payloadJson, files),
    }),
  });

  return fetchWithRateLimitRetry(url, init, route, params.fetcher).pipe(
    Effect.mapError(mapWebhookError),
  );
};

const createFollowupMessage = (params: {
  readonly apiBase?: string;
  readonly applicationId: string;
  readonly interactionToken: string;
  readonly payloadJson: string;
  readonly files?: ReadonlyArray<UploadFile>;
  readonly fetcher?: typeof fetch;
}): Effect.Effect<Response, WebhookExpiredError | DiscordHttpError> => {
  const base = resolveApiBase(params.apiBase);
  const route = "POST /webhooks/followup";
  const url = `${base}/webhooks/${params.applicationId}/${params.interactionToken}`;

  const filesOpt = Option.fromUndefinedOr(params.files).pipe(
    Option.filter((list) => list.length > 0),
  );

  const init: RequestInit = Option.match(filesOpt, {
    onNone: () => ({
      method: "POST",
      headers: { "content-type": DiscordConstants.CONTENT_TYPE_JSON },
      body: params.payloadJson,
    }),
    onSome: (files) => ({
      method: "POST",
      body: buildMultipartForm(params.payloadJson, files),
    }),
  });

  return fetchWithRateLimitRetry(url, init, route, params.fetcher).pipe(
    Effect.mapError(mapWebhookError),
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
  Multipart,
} as const;

export type { EditMessageBody, EditWebhookMessageBody, ExecuteWebhookBody, UploadFile };
