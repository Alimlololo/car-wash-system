export class ApiError extends Error {
  constructor(public status: number, public code: string, public details?: unknown) { super(code); }
}
export const fail = (code: string, status = 400, details?: unknown): never => { throw new ApiError(status, code, details); };
