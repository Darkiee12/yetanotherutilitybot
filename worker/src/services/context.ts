import { Context, type DateTime } from "effect";
import type { CurrencyRateFetcher } from "@/features/convert/currency";
import type { WorkerEnv } from "@/env";

export interface YaubEnvService {
  readonly env: WorkerEnv;
  readonly fetcher?: typeof fetch;
}

export class YaubEnv extends Context.Service<YaubEnv, YaubEnvService>()("yaub/YaubEnv") {}

export interface ConvertDepsService {
  readonly rateFetcher?: CurrencyRateFetcher;
  readonly referenceUtc?: DateTime.Utc;
}

export class ConvertDeps extends Context.Service<ConvertDeps, ConvertDepsService>()(
  "yaub/ConvertDeps",
) {}
