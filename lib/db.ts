import "server-only";
import postgres from "postgres";
import { env } from "./env";

const g = globalThis as { posterSql?: postgres.Sql };

/** Direct connection as `poster_app`, a role that can only see the `poster` schema. */
export function db(): postgres.Sql {
  return (g.posterSql ??= postgres(env("DATABASE_URL"), {
    prepare: false, // required by the transaction pooler
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  }));
}
