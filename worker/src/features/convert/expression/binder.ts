import { Array as Arr, Data, Option, String as Str } from "effect";
import { ConvertConstants } from "@/features/convert/constants";
import { CurrencyCatalog } from "@/features/convert/currency";
import { CompoundTargetCatalog } from "@/features/convert/display-policy";
import { UnitConversion, Units } from "@/features/convert/units";
import type { AnyUnit } from "@/features/convert/units";
import { BoundExpression, BoundTarget, ExprToken, ExpressionError } from "./ast";
import type { BoundUnitTerm } from "./ast";
import { ExpressionLexer, LexOutcome } from "./lexer";

export type BindOutcome = Data.TaggedEnum<{
  readonly Ok: {
    readonly expr: BoundExpression;
  };
  readonly Err: {
    readonly error: ExpressionError;
  };
}>;

export const BindOutcome = Data.taggedEnum<BindOutcome>();

const CONNECTOR_WORDS = new Set<string>(["to", "into", "as"]);

const UNIT_MODIFIER_WORDS = new Set<string>(["sq", "square", "cu", "cubic"]);

const isTargetStartToken = (token: ExprToken): boolean =>
  ExprToken.$match(token, {
    Word: () => true,
    CurrencySymbol: () => true,
    Prime: () => true,
    DoublePrime: () => true,
    Number: () => false,
    Sign: () => false,
    Arrow: () => false,
  });

const isWordToken = (token: ExprToken): Option.Option<string> =>
  ExprToken.$match(token, {
    Word: ({ text }) => Option.some(text),
    Number: () => Option.none(),
    CurrencySymbol: () => Option.none(),
    Sign: () => Option.none(),
    Arrow: () => Option.none(),
    Prime: () => Option.none(),
    DoublePrime: () => Option.none(),
  });

const isNumberToken = (token: ExprToken): boolean =>
  ExprToken.$match(token, {
    Number: () => true,
    Word: () => false,
    CurrencySymbol: () => false,
    Sign: () => false,
    Arrow: () => false,
    Prime: () => false,
    DoublePrime: () => false,
  });

const isArrowToken = (token: ExprToken): boolean =>
  ExprToken.$match(token, {
    Arrow: () => true,
    Number: () => false,
    Word: () => false,
    CurrencySymbol: () => false,
    Sign: () => false,
    Prime: () => false,
    DoublePrime: () => false,
  });

interface SplitTokens {
  readonly source: ReadonlyArray<ExprToken>;
  readonly target: ReadonlyArray<ExprToken>;
}

const splitSourceAndTarget = (tokens: ReadonlyArray<ExprToken>): SplitTokens => {
  for (let i = 0; i < tokens.length; i += 1) {
    const tokenOpt = Arr.get(tokens, i);

    if (Option.isNone(tokenOpt)) {
      continue;
    }

    if (isArrowToken(tokenOpt.value)) {
      return {
        source: tokens.slice(0, i),
        target: tokens.slice(i + 1),
      };
    }

    const wordOpt = isWordToken(tokenOpt.value);

    if (Option.isSome(wordOpt) && CONNECTOR_WORDS.has(wordOpt.value.toLowerCase())) {
      return {
        source: tokens.slice(0, i),
        target: tokens.slice(i + 1),
      };
    }
  }

  for (let i = 1; i < tokens.length - 1; i += 1) {
    const tokenOpt = Arr.get(tokens, i);
    const prevOpt = Arr.get(tokens, i - 1);
    const nextOpt = Arr.get(tokens, i + 1);

    if (Option.isNone(tokenOpt) || Option.isNone(prevOpt) || Option.isNone(nextOpt)) {
      continue;
    }

    const wordOpt = isWordToken(tokenOpt.value);
    const prevWordOpt = isWordToken(prevOpt.value);

    const prevIsModifier =
      Option.isSome(prevWordOpt) && UNIT_MODIFIER_WORDS.has(prevWordOpt.value.toLowerCase());

    if (
      Option.isSome(wordOpt) &&
      wordOpt.value.toLowerCase() === "in" &&
      !isNumberToken(prevOpt.value) &&
      !prevIsModifier &&
      isTargetStartToken(nextOpt.value)
    ) {
      return {
        source: tokens.slice(0, i),
        target: tokens.slice(i + 1),
      };
    }
  }

  return {
    source: tokens,
    target: [],
  };
};

const tokenToTargetFragment = (token: ExprToken): string =>
  ExprToken.$match(token, {
    Word: ({ text }) => text,
    Number: ({ raw }) => raw,
    CurrencySymbol: ({ code }) => code,
    Sign: ({ sign }) => (sign === 1 ? "+" : "-"),
    Arrow: () => "->",
    Prime: () => "'",
    DoublePrime: () => '"',
  });

const formatTargetTokens = (tokens: ReadonlyArray<ExprToken>): string =>
  Str.trim(Arr.map(tokens, tokenToTargetFragment).join(" "))
    .replaceAll(" '", "'")
    .replaceAll(' "', '"');

const bindTarget = (
  targetTokens: ReadonlyArray<ExprToken>,
  preferCurrency: boolean,
): Option.Option<BoundTarget> => {
  if (targetTokens.length === 0) {
    return Option.none();
  }

  const rawToken = formatTargetTokens(targetTokens);

  if (preferCurrency) {
    const currencyOpt = CurrencyCatalog.lookup(rawToken);

    if (Option.isSome(currencyOpt)) {
      return Option.some(BoundTarget.Currency({ currency: currencyOpt.value, rawToken }));
    }
  }

  const compoundOpt = CompoundTargetCatalog.lookup(rawToken);

  if (Option.isSome(compoundOpt)) {
    return Option.some(BoundTarget.Compound({ target: compoundOpt.value, rawToken }));
  }

  const unitOpt = Units.lookup(rawToken);

  if (Option.isSome(unitOpt)) {
    return Option.some(BoundTarget.SingleUnit({ unit: unitOpt.value, rawToken }));
  }

  if (!preferCurrency) {
    const currencyOpt = CurrencyCatalog.lookup(rawToken);

    if (Option.isSome(currencyOpt)) {
      return Option.some(BoundTarget.Currency({ currency: currencyOpt.value, rawToken }));
    }
  }

  return Option.none();
};

const tryBindLeadingCurrency = (
  sourceTokens: ReadonlyArray<ExprToken>,
  targetTokens: ReadonlyArray<ExprToken>,
  rawInput: string,
): Option.Option<BindOutcome> => {
  const firstOpt = Arr.get(sourceTokens, 0);

  if (Option.isNone(firstOpt)) {
    return Option.none();
  }

  let sign: 1 | -1 = 1;
  let index = 0;

  const firstSign = ExprToken.$match(firstOpt.value, {
    Sign: ({ sign: s }) => Option.some(s),
    Number: () => Option.none(),
    Word: () => Option.none(),
    CurrencySymbol: () => Option.none(),
    Arrow: () => Option.none(),
    Prime: () => Option.none(),
    DoublePrime: () => Option.none(),
  });

  if (Option.isSome(firstSign)) {
    sign = firstSign.value;
    index = 1;
  }

  const symTokenOpt = Arr.get(sourceTokens, index);

  if (Option.isNone(symTokenOpt)) {
    return Option.none();
  }

  const currencyCodeOpt = ExprToken.$match(symTokenOpt.value, {
    CurrencySymbol: ({ code }) => Option.some(code),
    Number: () => Option.none(),
    Word: () => Option.none(),
    Sign: () => Option.none(),
    Arrow: () => Option.none(),
    Prime: () => Option.none(),
    DoublePrime: () => Option.none(),
  });

  if (Option.isNone(currencyCodeOpt)) {
    return Option.none();
  }

  const fromCurrencyOpt = CurrencyCatalog.lookup(currencyCodeOpt.value);

  if (Option.isNone(fromCurrencyOpt)) {
    return Option.some(
      BindOutcome.Err({ error: ExpressionError.UnknownUnit({ token: currencyCodeOpt.value }) }),
    );
  }

  index += 1;
  const maybeInnerSign = Arr.get(sourceTokens, index);

  if (Option.isSome(maybeInnerSign)) {
    const innerSignOpt = ExprToken.$match(maybeInnerSign.value, {
      Sign: ({ sign: s }) => Option.some(s),
      Number: () => Option.none(),
      Word: () => Option.none(),
      CurrencySymbol: () => Option.none(),
      Arrow: () => Option.none(),
      Prime: () => Option.none(),
      DoublePrime: () => Option.none(),
    });

    if (Option.isSome(innerSignOpt)) {
      sign = sign * innerSignOpt.value === 1 ? 1 : -1;
      index += 1;
    }
  }

  const numTokenOpt = Arr.get(sourceTokens, index);

  if (Option.isNone(numTokenOpt) || index + 1 !== sourceTokens.length) {
    return Option.some(
      BindOutcome.Err({
        error: ExpressionError.InvalidSyntax({
          raw: rawInput,
          detail: "Expected a single amount after currency symbol (e.g. `$100 -> VND`).",
        }),
      }),
    );
  }

  const numOpt = ExprToken.$match(numTokenOpt.value, {
    Number: ({ value }) => Option.some(value),
    Word: () => Option.none(),
    CurrencySymbol: () => Option.none(),
    Sign: () => Option.none(),
    Arrow: () => Option.none(),
    Prime: () => Option.none(),
    DoublePrime: () => Option.none(),
  });

  if (Option.isNone(numOpt)) {
    return Option.some(
      BindOutcome.Err({
        error: ExpressionError.InvalidSyntax({
          raw: rawInput,
          detail: "Expected a numeric amount after currency symbol.",
        }),
      }),
    );
  }

  if (targetTokens.length === 0) {
    return Option.some(
      BindOutcome.Ok({
        expr: BoundExpression.Currency({
          value: sign * numOpt.value,
          from: fromCurrencyOpt.value,
          target: Option.none(),
        }),
      }),
    );
  }

  const targetRaw = formatTargetTokens(targetTokens);
  const boundTargetOpt = bindTarget(targetTokens, true);

  if (Option.isNone(boundTargetOpt)) {
    return Option.some(
      BindOutcome.Err({ error: ExpressionError.UnknownUnit({ token: targetRaw }) }),
    );
  }

  return Option.some(
    BoundTarget.$match(boundTargetOpt.value, {
      Currency: ({ currency }) =>
        BindOutcome.Ok({
          expr: BoundExpression.Currency({
            value: sign * numOpt.value,
            from: fromCurrencyOpt.value,
            target: Option.some(currency),
          }),
        }),
      SingleUnit: ({ unit }) =>
        BindOutcome.Err({
          error: ExpressionError.IncompatibleDimensions({
            fromLabel: `${fromCurrencyOpt.value.name} (currency)`,
            toLabel: `${unit.name} (${unit.dimension})`,
          }),
        }),
      Compound: ({ target }) =>
        BindOutcome.Err({
          error: ExpressionError.IncompatibleDimensions({
            fromLabel: `${fromCurrencyOpt.value.name} (currency)`,
            toLabel: `${target.name} (${target.dimension})`,
          }),
        }),
    }),
  );
};

const lookupUnitWithContext = (
  token: string,
  activeDimension: Option.Option<AnyUnit["dimension"]>,
): Option.Option<AnyUnit> => {
  const lower = Str.trim(token).toLowerCase();

  if (Option.isSome(activeDimension)) {
    if (activeDimension.value === "time" && lower === "m") {
      return Units.lookup("min");
    }

    if (activeDimension.value === "volume" && lower === "pt") {
      return Units.lookup("pt_us");
    }
  }

  return Units.lookup(token);
};

const isLinearUnit = (unit: AnyUnit): boolean =>
  UnitConversion.$match(unit.conversion, {
    Linear: () => true,
    Affine: () => false,
    Reciprocal: () => false,
  });

const bind = (rawInput: string): BindOutcome => {
  const lexResult = ExpressionLexer.lex(rawInput);

  return LexOutcome.$match(lexResult, {
    Err: ({ error }) => BindOutcome.Err({ error }),
    Ok: ({ tokens }) => {
      const split = splitSourceAndTarget(tokens);

      if (split.source.length === 0) {
        return BindOutcome.Err({
          error: ExpressionError.InvalidSyntax({
            raw: rawInput,
            detail: "Missing quantity before target unit.",
          }),
        });
      }

      const leadingCurrency = tryBindLeadingCurrency(split.source, split.target, rawInput);

      if (Option.isSome(leadingCurrency)) {
        return leadingCurrency.value;
      }

      const footUnitOpt = Units.lookup("ft");
      const inchUnitOpt = Units.lookup("in");

      const terms: Array<BoundUnitTerm> = [];
      let index = 0;
      let leadingSign: 1 | -1 = 1;
      let prevWasPrimeFoot = false;

      while (index < split.source.length) {
        let termSign: 1 | -1 = terms.length === 0 ? 1 : leadingSign;
        const maybeSignOpt = Arr.get(split.source, index);

        if (Option.isSome(maybeSignOpt)) {
          const parsedSign = ExprToken.$match(maybeSignOpt.value, {
            Sign: ({ sign }) => Option.some(sign),
            Number: () => Option.none(),
            Word: () => Option.none(),
            CurrencySymbol: () => Option.none(),
            Arrow: () => Option.none(),
            Prime: () => Option.none(),
            DoublePrime: () => Option.none(),
          });

          if (Option.isSome(parsedSign)) {
            termSign = parsedSign.value;

            if (terms.length === 0) {
              leadingSign = parsedSign.value;
            }

            index += 1;
          }
        }

        const numTokenOpt = Arr.get(split.source, index);

        if (Option.isNone(numTokenOpt)) {
          return BindOutcome.Err({
            error: ExpressionError.InvalidSyntax({
              raw: rawInput,
              detail: "Expected a number in expression.",
            }),
          });
        }

        const numValOpt = ExprToken.$match(numTokenOpt.value, {
          Number: ({ value }) => Option.some(value),
          Word: () => Option.none(),
          CurrencySymbol: () => Option.none(),
          Sign: () => Option.none(),
          Arrow: () => Option.none(),
          Prime: () => Option.none(),
          DoublePrime: () => Option.none(),
        });

        if (Option.isNone(numValOpt)) {
          return BindOutcome.Err({
            error: ExpressionError.InvalidSyntax({
              raw: rawInput,
              detail: "Expected a numeric value before unit.",
            }),
          });
        }

        index += 1;
        const unitTokenOpt = Arr.get(split.source, index);

        if (Option.isNone(unitTokenOpt)) {
          if (prevWasPrimeFoot && Option.isSome(inchUnitOpt)) {
            terms.push({
              sign: termSign,
              value: numValOpt.value,
              unit: inchUnitOpt.value,
              rawUnitToken: '"',
            });
            prevWasPrimeFoot = false;
            continue;
          }

          return BindOutcome.Err({
            error: ExpressionError.InvalidSyntax({
              raw: rawInput,
              detail: "Missing unit after number (e.g. `178 cm -> ft in`).",
            }),
          });
        }

        const primeUnitOpt = ExprToken.$match(unitTokenOpt.value, {
          Prime: () =>
            Option.map(footUnitOpt, (unit) => ({
              unit,
              rawUnitToken: "'",
              wasPrime: true,
            })),
          DoublePrime: () =>
            Option.map(inchUnitOpt, (unit) => ({
              unit,
              rawUnitToken: '"',
              wasPrime: false,
            })),
          Number: () => Option.none(),
          Word: () => Option.none(),
          CurrencySymbol: () => Option.none(),
          Sign: () => Option.none(),
          Arrow: () => Option.none(),
        });

        if (Option.isSome(primeUnitOpt)) {
          terms.push({
            sign: termSign,
            value: numValOpt.value,
            unit: primeUnitOpt.value.unit,
            rawUnitToken: primeUnitOpt.value.rawUnitToken,
          });
          prevWasPrimeFoot = primeUnitOpt.value.wasPrime;
          index += 1;
          continue;
        }

        prevWasPrimeFoot = false;

        const firstWordOpt = isWordToken(unitTokenOpt.value);

        if (Option.isNone(firstWordOpt)) {
          return BindOutcome.Err({
            error: ExpressionError.InvalidSyntax({
              raw: rawInput,
              detail: "Expected a unit name or symbol after number.",
            }),
          });
        }

        const nextTokenOpt = Arr.get(split.source, index + 1);
        const secondWordOpt = Option.flatMap(nextTokenOpt, isWordToken);

        let matchedUnit: Option.Option<AnyUnit> = Option.none();
        let rawUnitToken = firstWordOpt.value;
        let consumed = 1;

        if (Option.isSome(secondWordOpt)) {
          const twoWord = `${firstWordOpt.value} ${secondWordOpt.value}`;
          const twoWordUnit = Units.lookup(twoWord);

          if (Option.isSome(twoWordUnit)) {
            matchedUnit = twoWordUnit;
            rawUnitToken = twoWord;
            consumed = 2;
          }
        }

        if (Option.isNone(matchedUnit)) {
          if (terms.length === 0 && index + 1 === split.source.length) {
            const currencyOpt = CurrencyCatalog.lookup(firstWordOpt.value);

            if (Option.isSome(currencyOpt)) {
              const fromCurrency = currencyOpt.value;
              const signedValue = termSign * numValOpt.value;

              if (split.target.length === 0) {
                return BindOutcome.Ok({
                  expr: BoundExpression.Currency({
                    value: signedValue,
                    from: fromCurrency,
                    target: Option.none(),
                  }),
                });
              }

              const targetRaw = formatTargetTokens(split.target);
              const boundTargetOpt = bindTarget(split.target, true);

              if (Option.isNone(boundTargetOpt)) {
                return BindOutcome.Err({
                  error: ExpressionError.UnknownUnit({ token: targetRaw }),
                });
              }

              return BoundTarget.$match(boundTargetOpt.value, {
                Currency: ({ currency }) =>
                  BindOutcome.Ok({
                    expr: BoundExpression.Currency({
                      value: signedValue,
                      from: fromCurrency,
                      target: Option.some(currency),
                    }),
                  }),
                SingleUnit: ({ unit }) =>
                  BindOutcome.Err({
                    error: ExpressionError.IncompatibleDimensions({
                      fromLabel: `${fromCurrency.name} (currency)`,
                      toLabel: `${unit.name} (${unit.dimension})`,
                    }),
                  }),
                Compound: ({ target }) =>
                  BindOutcome.Err({
                    error: ExpressionError.IncompatibleDimensions({
                      fromLabel: `${fromCurrency.name} (currency)`,
                      toLabel: `${target.name} (${target.dimension})`,
                    }),
                  }),
              });
            }
          }

          const activeDim = Option.map(Arr.get(terms, 0), (t) => t.unit.dimension);

          matchedUnit = lookupUnitWithContext(firstWordOpt.value, activeDim);
        }

        if (Option.isNone(matchedUnit)) {
          return BindOutcome.Err({
            error: ExpressionError.UnknownUnit({ token: rawUnitToken }),
          });
        }

        terms.push({
          sign: termSign,
          value: numValOpt.value,
          unit: matchedUnit.value,
          rawUnitToken,
        });

        index += consumed;

        if (terms.length > ConvertConstants.EXPRESSION_MAX_COMPOUND_TERMS) {
          return BindOutcome.Err({
            error: ExpressionError.TooManyTerms({
              count: terms.length,
              maxTerms: ConvertConstants.EXPRESSION_MAX_COMPOUND_TERMS,
            }),
          });
        }
      }

      const firstTermOpt = Arr.get(terms, 0);

      if (Option.isNone(firstTermOpt)) {
        return BindOutcome.Err({
          error: ExpressionError.InvalidSyntax({
            raw: rawInput,
            detail: "No terms parsed from expression.",
          }),
        });
      }

      const dimension = firstTermOpt.value.unit.dimension;

      for (const term of terms) {
        if (term.unit.dimension !== dimension) {
          return BindOutcome.Err({
            error: ExpressionError.IncompatibleDimensions({
              fromLabel: `${firstTermOpt.value.unit.name} (${dimension})`,
              toLabel: `${term.unit.name} (${term.unit.dimension})`,
            }),
          });
        }

        if (terms.length > 1 && !isLinearUnit(term.unit)) {
          return BindOutcome.Err({
            error: ExpressionError.NonLinearCompound({ unitName: term.unit.name }),
          });
        }
      }

      if (split.target.length === 0) {
        return BindOutcome.Ok({
          expr: BoundExpression.Physical({
            dimension,
            terms,
            target: Option.none(),
          }),
        });
      }

      const targetRaw = formatTargetTokens(split.target);
      const boundTargetOpt = bindTarget(split.target, false);

      if (Option.isNone(boundTargetOpt)) {
        return BindOutcome.Err({
          error: ExpressionError.UnknownUnit({ token: targetRaw }),
        });
      }

      return BoundTarget.$match(boundTargetOpt.value, {
        SingleUnit: ({ unit }) => {
          if (unit.dimension !== dimension) {
            return BindOutcome.Err({
              error: ExpressionError.IncompatibleDimensions({
                fromLabel: `${firstTermOpt.value.unit.name} (${dimension})`,
                toLabel: `${unit.name} (${unit.dimension})`,
              }),
            });
          }

          return BindOutcome.Ok({
            expr: BoundExpression.Physical({
              dimension,
              terms,
              target: boundTargetOpt,
            }),
          });
        },
        Compound: ({ target }) => {
          if (target.dimension !== dimension) {
            return BindOutcome.Err({
              error: ExpressionError.IncompatibleDimensions({
                fromLabel: `${firstTermOpt.value.unit.name} (${dimension})`,
                toLabel: `${target.name} (${target.dimension})`,
              }),
            });
          }

          return BindOutcome.Ok({
            expr: BoundExpression.Physical({
              dimension,
              terms,
              target: boundTargetOpt,
            }),
          });
        },
        Currency: ({ currency }) =>
          BindOutcome.Err({
            error: ExpressionError.IncompatibleDimensions({
              fromLabel: `${firstTermOpt.value.unit.name} (${dimension})`,
              toLabel: `${currency.name} (currency)`,
            }),
          }),
      });
    },
  });
};

export const ExpressionBinder = {
  bind,
} as const;
