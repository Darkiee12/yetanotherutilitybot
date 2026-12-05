export interface WorkerEnv {
  readonly DISCORD_APPLICATION_ID: string;
  readonly DISCORD_PUBLIC_KEY: string;
  readonly DISCORD_BOT_TOKEN: string;
  readonly DISCORD_API_BASE?: string;
  readonly GIST_LOCK: DurableObjectNamespace;
}
