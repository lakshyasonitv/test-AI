// A poll that answers 404 means the server no longer has this run (the session reaper closed it): polling again cannot bring it back.
export const runIsGone = (e: unknown): boolean => (e as { status?: number } | null)?.status === 404;
