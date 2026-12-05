// authService.ts — register and login. No req/res here, so it can be tested without HTTP.
import bcrypt from "bcrypt";
import { AppError, conflict } from "../errors.js";
import { PG, pgErrorCode, type Db } from "../db/pool.js";

export interface PublicUser {
  id: string;
  email: string;
  createdAt: string;
}

interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  created_at: Date;
}

const toPublic = (u: UserRow): PublicUser => ({
  id: u.id,
  email: u.email,
  createdAt: u.created_at.toISOString(),
});

// Same message for "no such email" and "wrong password": different messages would let anyone
// check which emails have accounts (user enumeration).
const invalidCredentials = () =>
  new AppError(401, "INVALID_CREDENTIALS", "Invalid email or password");

// A real bcrypt hash of a random string. Used when the email doesn't exist, so that path takes as
// long as a wrong password (no timing difference to detect registered emails).
let dummyHash: Promise<string> | null = null;
const getDummyHash = (rounds: number) =>
  (dummyHash ??= bcrypt.hash("not-a-real-password-" + Math.random(), rounds));

export async function register(
  db: Db,
  email: string,
  password: string,
  bcryptRounds: number,
): Promise<PublicUser> {
  const hash = await bcrypt.hash(password, bcryptRounds);
  try {
    // No "SELECT first, then INSERT": two parallel requests could both see the email as free.
    // The UNIQUE constraint lets exactly one INSERT win; the other gets 23505.
    const { rows } = await db.query<UserRow>(
      `INSERT INTO users (email, password_hash) VALUES ($1, $2)
       RETURNING id, email, password_hash, created_at`,
      [email, hash],
    );
    return toPublic(rows[0]!);
  } catch (err) {
    if (pgErrorCode(err) === PG.UNIQUE_VIOLATION) {
      throw conflict("EMAIL_TAKEN", "An account with this email already exists");
    }
    throw err;
  }
}

export async function login(
  db: Db,
  email: string,
  password: string,
  bcryptRounds: number,
): Promise<PublicUser> {
  const { rows } = await db.query<UserRow>(
    "SELECT id, email, password_hash, created_at FROM users WHERE email = $1",
    [email],
  );
  const user = rows[0];
  if (!user) {
    await bcrypt.compare(password, await getDummyHash(bcryptRounds));
    throw invalidCredentials();
  }
  if (!(await bcrypt.compare(password, user.password_hash))) throw invalidCredentials();
  return toPublic(user);
}

export async function getUser(db: Db, userId: string): Promise<PublicUser | null> {
  const { rows } = await db.query<UserRow>(
    "SELECT id, email, password_hash, created_at FROM users WHERE id = $1",
    [userId],
  );
  return rows[0] ? toPublic(rows[0]) : null;
}
