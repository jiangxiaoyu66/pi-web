// Eight legal editor values can fill the serialized limit; include escapes,
// a non-ASCII BMP character and a surrogate pair to distinguish the metrics.
export const capacityQuestions = Array.from({ length: 8 }, (_, i) => ({ id: `q${i}`, title: `Question ${i + 1}`, type: "editor", required: true }));
export function capacityResult(size) {
  const answers = Object.fromEntries(capacityQuestions.map(q => [q.id, "x"]));
  const value = { answers, notes: {}, skipped: [] };
  answers.q0 = '中😀"\\\n' + "x".repeat(16 * 1024 - 6);
  for (const { id } of capacityQuestions.slice(1)) {
    answers[id] += "x".repeat(Math.min(16 * 1024 - 1, size - JSON.stringify(value).length));
  }
  if (JSON.stringify(value).length !== size) throw new Error("Invalid capacity fixture");
  return value;
}
