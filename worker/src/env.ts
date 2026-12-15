export interface LockObjectId {
  toString(): string;
}

export interface LockObjectStub {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface LockObjectNamespace {
  idFromName(name: string): LockObjectId;
  get(id: LockObjectId): LockObjectStub;
}

export interface WorkerEnv {
  readonly DISCORD_APPLICATION_ID: string;
  readonly DISCORD_PUBLIC_KEY: string;
  readonly DISCORD_BOT_TOKEN: string;
  readonly ANCHOR_TOKEN_SECRET: string;
  readonly DISCORD_API_BASE?: string;
  readonly CONVERT_EXPRESSION_ENABLED?: string;
  readonly GIST_LOCK: LockObjectNamespace;
}
