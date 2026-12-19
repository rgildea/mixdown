// Runs `plainResult` (review-refs.mts, #801) in the Claude review workflow's post job: reads the review's structured
// result from RESULT and prints it with finding references as plain text. Prints `null` when there is no result (the
// review failed or was cut short), so the post step still says the review did not complete.
import { plainResult, type ReviewResult } from "./review-refs.mts";

const raw = process.env.RESULT ?? "";
let result: ReviewResult | null = null;
try {
  result = JSON.parse(raw || "null") as ReviewResult | null;
} catch {
  result = null;
}
process.stdout.write(JSON.stringify(result && plainResult(result)));
