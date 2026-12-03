/** A cell/argument value as it crosses the macro boundary. `null` is VBA Empty. Dates travel as ISO strings. */
export type Value = number | string | boolean | null;

export class VbaError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(`VBA error ${code}: ${message}`);
    this.name = "VbaError";
  }
}
