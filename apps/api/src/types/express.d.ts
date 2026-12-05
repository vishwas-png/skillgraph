// express.d.ts — adds our own fields to Express's Request type (TypeScript "declaration merging").
// requestId middleware sets `id`; requireAuth sets `userId` on protected routes.
declare global {
  namespace Express {
    interface Request {
      id: string;
      userId?: string;
    }
  }
}

export {};
