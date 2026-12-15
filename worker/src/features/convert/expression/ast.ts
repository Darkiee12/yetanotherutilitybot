import { Data } from "effect";
import type { Option } from "effect";
import type { CurrencyDefinition } from "@/features/convert/currency";
import type { CompoundTargetDef } from "@/features/convert/display-policy";
import type { AnyUnit, UnitDimension } from "@/features/convert/units";

export type ExprToken = Data.TaggedEnum<{
  readonly Number: {
    readonly value: number;
    readonly raw: string;
  };
  readonly Word: {
    readonly text: string;
  };
  readonly CurrencySymbol: {
    readonly symbol: string;
    readonly code: string;
  };
  readonly Sign: {
    readonly sign: 1 | -1;
  };
  readonly Arrow: {};
  readonly Prime: {};
  readonly DoublePrime: {};
}>;

export const ExprToken = Data.taggedEnum<ExprToken>();

export interface BoundUnitTerm {
  readonly sign: 1 | -1;
  readonly value: number;
  readonly unit: AnyUnit;
  readonly rawUnitToken: string;
}

export type BoundTarget = Data.TaggedEnum<{
  readonly SingleUnit: {
    readonly unit: AnyUnit;
    readonly rawToken: string;
  };
  readonly Compound: {
    readonly target: CompoundTargetDef;
    readonly rawToken: string;
  };
  readonly Currency: {
    readonly currency: CurrencyDefinition;
    readonly rawToken: string;
  };
}>;

export const BoundTarget = Data.taggedEnum<BoundTarget>();

export type BoundExpression = Data.TaggedEnum<{
  readonly Physical: {
    readonly dimension: UnitDimension;
    readonly terms: ReadonlyArray<BoundUnitTerm>;
    readonly target: Option.Option<BoundTarget>;
  };
  readonly Currency: {
    readonly value: number;
    readonly from: CurrencyDefinition;
    readonly target: Option.Option<CurrencyDefinition>;
  };
}>;

export const BoundExpression = Data.taggedEnum<BoundExpression>();

export type ExpressionError = Data.TaggedEnum<{
  readonly EmptyInput: {};
  readonly InputTooLong: {
    readonly length: number;
    readonly maxLength: number;
  };
  readonly TooManyTokens: {
    readonly count: number;
    readonly maxTokens: number;
  };
  readonly TooManyTerms: {
    readonly count: number;
    readonly maxTerms: number;
  };
  readonly InvalidSyntax: {
    readonly raw: string;
    readonly detail: string;
  };
  readonly UnknownUnit: {
    readonly token: string;
  };
  readonly IncompatibleDimensions: {
    readonly fromLabel: string;
    readonly toLabel: string;
  };
  readonly NonLinearCompound: {
    readonly unitName: string;
  };
  readonly InvalidValue: {
    readonly detail: string;
  };
  readonly CurrencyRateUnavailable: {
    readonly reason: string;
  };
  readonly FeatureDisabled: {};
}>;

export const ExpressionError = Data.taggedEnum<ExpressionError>();

export interface ExpressionSuccess {
  readonly inputDisplay: string;
  readonly outputDisplay: string;
  readonly equation: string;
  readonly rateLine: Option.Option<string>;
  readonly legendLine: string;
  readonly alternateLine: Option.Option<string>;
  readonly normalizedQuery: string;
}

export type ExpressionOutcome = Data.TaggedEnum<{
  readonly Success: {
    readonly data: ExpressionSuccess;
  };
  readonly Failure: {
    readonly error: ExpressionError;
  };
}>;

export const ExpressionOutcome = Data.taggedEnum<ExpressionOutcome>();
