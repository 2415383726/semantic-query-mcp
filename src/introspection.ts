type IntrospectionResult = {
  active?: unknown;
  user?: { username?: unknown };
};

export async function introspectEmployeeId(url: URL, token: string): Promise<string | undefined> {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) {
      await response.body?.cancel();
      return undefined;
    }

    const result = await response.json() as IntrospectionResult | null;
    const username = result?.user?.username;
    if (result?.active === false || typeof username !== "string") return undefined;

    const employeeId = username.trim();
    return /^[^\s\p{Cc}]+$/u.test(employeeId) ? employeeId : undefined;
  } catch {
    return undefined;
  }
}
