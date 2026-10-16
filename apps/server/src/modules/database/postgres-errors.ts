/** The PostgreSQL error behind a failed query (node-postgres, wrapped by Drizzle as `cause`). */
function postgresError(error: unknown): { code?: string; constraint?: string } | undefined {
  const candidate = error as { cause?: { code?: string; constraint?: string }; code?: string };
  return candidate.cause ?? candidate;
}

/** Whether the query failed on this unique constraint (23505). */
export function isUniqueViolation(error: unknown, constraint: string): boolean {
  const failure = postgresError(error);
  return failure?.code === '23505' && failure.constraint === constraint;
}
