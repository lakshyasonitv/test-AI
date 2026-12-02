/** An assertion with nothing to compare, refused by the generator. Typed so the pipeline can report that
 *  one case in plain words (otpLogin.ts) while every other generator error still takes the old path. */
export class VacuousAssertionError extends Error {
  override name = "VacuousAssertionError";
}
